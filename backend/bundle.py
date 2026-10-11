import hashlib
import json
import os
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from backend.orbits import OrbitCatalog


BUNDLE_FILES = {"stations": "stations.json", "visual": "visual.json", "gps-ops": "gps.json"}


def encoded_json(value):
    return (json.dumps(value, indent=2, sort_keys=True, ensure_ascii=True, allow_nan=False) + "\n").encode()


def write_bundle(directory: Path, records, downloads, updated_at):
    normalized, dates, counts, payloads = {}, {}, {}, {}
    for group, filename in BUNDLE_FILES.items():
        rows = records.get(group)
        if not isinstance(rows, list) or not rows or len(rows) > 20000:
            raise ValueError(f"Invalid bundled catalog: {group}")
        rows = sorted(rows, key=lambda row: int(row["NORAD_CAT_ID"]))
        ids = [int(row["NORAD_CAT_ID"]) for row in rows]
        if len(set(ids)) != len(ids) or any(value <= 0 for value in ids):
            raise ValueError(f"Invalid satellite identifiers: {group}")
        date = datetime.fromisoformat(downloads[group].replace("Z", "+00:00"))
        if date.tzinfo is None or date.utcoffset() is None:
            raise ValueError("Acquisition timestamps must include a timezone")
        dates[group] = date.astimezone(timezone.utc).isoformat()
        catalog = OrbitCatalog.from_omm({group: rows}, "validation", "bundled_omm")
        for satellite in catalog.satellites.values():
            state = satellite.at(satellite.epoch + np.array([-60, 0, 60]) / 86400)
            if any(state.message) or not np.isfinite(np.r_[state.position.km, state.velocity.km_per_s]).all():
                raise ValueError(f"Bundled propagation failed: {satellite.model.satnum}")
        normalized[group], counts[group] = rows, len(rows)
        payloads[filename] = encoded_json(rows)
    manifest = json.loads((directory / "manifest.json").read_text())
    manifest.update({"provider": "CelesTrak", "groups": list(BUNDLE_FILES), "downloads": dates,
                     "downloaded_at": max(dates.values()), "updated_at": updated_at.isoformat(),
                     "counts": counts, "revision": hashlib.sha256(json.dumps(normalized, sort_keys=True).encode()).hexdigest()[:16],
                     "checksums": {name: hashlib.sha256(payload).hexdigest() for name, payload in payloads.items()}})
    payloads["manifest.json"] = encoded_json(manifest)

    # Stage every file and backup first; publish the manifest last, restoring on failure.
    staging = Path(tempfile.mkdtemp(prefix=".bundle-", dir=directory))
    replaced, retain_backups = [], False
    try:
        for name, payload in payloads.items():
            target = directory / name
            if target.is_symlink():
                raise ValueError("Bundled data files must not be symlinks")
            shutil.copy2(target, staging / f"{name}.bak")
            staged = staging / name
            with staged.open("wb") as file:
                file.write(payload)
                file.flush()
                os.fsync(file.fileno())
            shutil.copymode(target, staged)
        try:
            for name in payloads:
                os.replace(staging / name, directory / name)
                replaced.append(name)
        except OSError:
            for name in reversed(replaced):
                try:
                    os.replace(staging / f"{name}.bak", directory / name)
                except OSError as error:
                    retain_backups = True
                    raise RuntimeError(f"Bundle rollback failed; backups retained in {staging.name}") from error
            raise
    finally:
        if not retain_backups:
            shutil.rmtree(staging)
    return manifest
