"""Prepare the bundled offline map. Network access happens only with --download."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import urllib.request

from PIL import Image

# Trusted, bounded NASA source rasters exceed Pillow's default pixel threshold.
Image.MAX_IMAGE_PIXELS = 500_000_000
ROOT = Path(__file__).resolve().parents[1]
NASA = "https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography/june/"
TERRAIN = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/5/{x}/{y}.png"
REGIONS = {"north-america": [-180, 15, -50, 85], "europe": [-25, 34, 45, 72]}


def mercator(lon, lat):
    lat = max(-85.05112878, min(85.05112878, lat))
    return (lon + 180) / 360 * 8192, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 8192


def intersects(a, b):
    return a[0] < b[2] and a[2] > b[0] and a[1] < b[3] and a[3] > b[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, default=ROOT / "artifacts/map-sources")
    parser.add_argument("--download", action="store_true", help="Explicitly download missing NASA/terrain sources")
    parser.add_argument("--terrain", action="store_true", help="Include sampled Mapzen elevation grids")
    parser.add_argument("--regions", nargs="+", choices=REGIONS, default=list(REGIONS))
    args = parser.parse_args()
    args.source_dir.mkdir(parents=True, exist_ok=True)
    output = ROOT / "frontend/public/assets/maps"
    output.mkdir(parents=True, exist_ok=True)

    def source(filename, url):
        path = args.source_dir / filename
        if not path.exists():
            if not args.download:
                raise RuntimeError(f"Missing {path}; supply the file or use --download")
            with urllib.request.urlopen(url, timeout=60) as response:
                data = response.read(150_000_001)
            if len(data) > 150_000_000:
                raise ValueError("Source exceeds 150 MB limit")
            temporary = path.with_suffix(path.suffix + ".tmp")
            temporary.write_bytes(data)
            temporary.replace(path)
        return path

    global_name = "world.topo.200406.3x21600x10800.jpg"
    tiles = []
    sources = {}

    def pack(path, bounds, columns, rows, prefix, regions=None):
        with Image.open(path) as original:
            image = original.convert("RGB")
        sources[path.name] = {"sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "url": NASA + path.name}
        width, height = image.size
        if width != 21600 or height != (10800 if prefix == "global" else 21600):
            raise ValueError(f"Unexpected source dimensions: {path}")
        if prefix == "global":
            for size, name in [(2048, "earth-day.jpg"), (4096, "earth-day-4k.jpg"), (8192, "earth-day-8k.jpg")]:
                image.resize((size, size // 2), Image.Resampling.LANCZOS).save(output.parent / name, quality=92)
        for y in range(rows):
            for x in range(columns):
                west = bounds[0] + x / columns * (bounds[2] - bounds[0])
                east = bounds[0] + (x + 1) / columns * (bounds[2] - bounds[0])
                north = bounds[3] - y / rows * (bounds[3] - bounds[1])
                south = bounds[3] - (y + 1) / rows * (bounds[3] - bounds[1])
                box = [west, south, east, north]
                if regions and not any(intersects(box, REGIONS[region]) for region in regions):
                    continue
                name = f"{prefix}-{x}-{y}"
                image.crop((x * width // columns, y * height // rows,
                            (x + 1) * width // columns, (y + 1) * height // rows)).save(output / f"{name}.jpg", quality=90)
                tiles.append({"id": name, "bounds": box, "image": f"{name}.jpg", "width": 1350,
                              "level": 0 if prefix == "global" else 1})
        image.close()

    pack(source(global_name, NASA + global_name), [-180, -90, 180, 90], 16, 8, "global")
    for part, west in [("A1", -180), ("B1", -90), ("C1", 0)]:
        bounds = [west, 0, west + 90, 90]
        if not any(intersects(bounds, REGIONS[region]) for region in args.regions):
            continue
        filename = f"world.topo.200406.3x21600x21600.{part}.jpg"
        pack(source(filename, NASA + filename), bounds, 16, 16, part.lower(), args.regions)

    if args.terrain:
        needed = set()
        for tile in tiles:
            if not tile["level"]:
                continue
            west, south, east, north = tile["bounds"]
            for j in range(33):
                for i in range(33):
                    px, py = mercator(west + (east - west) * i / 32, north - (north - south) * j / 32)
                    needed.add((min(31, int(px) // 256), min(31, int(py) // 256)))
        def get_terrain(key):
            x, y = key
            path = source(f"terrain-5-{x}-{y}.png", TERRAIN.format(x=x, y=y))
            with Image.open(path) as original:
                image = original.convert("RGB")
            if image.size != (256, 256):
                raise ValueError(f"Invalid terrain source {path}")
            return key, image
        with ThreadPoolExecutor(max_workers=4) as executor:
            terrain = dict(executor.map(get_terrain, sorted(needed)))
        for tile in tiles:
            if not tile["level"]:
                continue
            west, south, east, north = tile["bounds"]
            heights = []
            for j in range(33):
                for i in range(33):
                    px, py = mercator(west + (east - west) * i / 32, north - (north - south) * j / 32)
                    x, y = min(31, int(px) // 256), min(31, int(py) // 256)
                    r, g, b = terrain[x, y].getpixel((min(255, int(px) - x * 256), min(255, int(py) - y * 256)))
                    heights.append(round(r * 256 + g + b / 256 - 32768))
            filename = f'{tile["id"]}-terrain.json'
            (output / filename).write_text(json.dumps({"size": 33, "heights_m": heights}, separators=(",", ":")) + "\n")
            tile["terrain"] = filename
        for image in terrain.values():
            image.close()

    manifest = {"version": 1, "projection": "EPSG:4326", "imagery_date": "2004-06", "prepared_at": datetime.now(timezone.utc).isoformat(),
                "regions": args.regions, "imagery_source": "NASA Earth Observatory / Blue Marble Next Generation",
                "imagery_url": "https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography/",
                "terrain_source": "Mapzen Terrain Tiles (USGS, NOAA, ArcticDEM, national and European datasets)" if args.terrain else None,
                "terrain_url": "https://registry.opendata.aws/terrain-tiles/" if args.terrain else None,
                "terrain_units": "m", "terrain_use": "display only; source vertical datums vary; not WGS84 observer height",
                "terrain_zoom": 5 if args.terrain else None, "sources": sources, "tiles": tiles}
    temporary = output / "manifest.json.tmp"
    temporary.write_text(json.dumps(manifest, separators=(",", ":")) + "\n")
    temporary.replace(output / "manifest.json")
    print(f"Prepared {len(tiles)} offline tiles in {output}; terrain={args.terrain}")


if __name__ == "__main__":
    main()
