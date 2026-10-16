from datetime import datetime, timedelta, timezone
from pathlib import Path
from functools import lru_cache

import numpy as np
from sgp4.io import verify_checksum
from skyfield.api import EarthSatellite, load, load_file, wgs84
from skyfield.framelib import itrs
from skyfield.errors import EphemerisRangeError
from backend.visibility import PassVisibility, SAMPLE_SECONDS, TRANSITION_SECONDS
from backend.sampling import adaptive_samples, CATALOG_ERROR_KM, SELECTED_ERROR_KM
from backend.propagation import check_cancelled


@lru_cache
def solar_ephemeris():
    path = Path(__file__).parent / "data" / "de421.bsp"
    return load_file(str(path)) if path.exists() else None


class OrbitCatalog:
    """Local TLE adapter. Live OMM ingestion can use the same EarthSatellite API."""

    def __init__(self, path: Path):
        self.ts = load.timescale(builtin=True)
        self.satellites = {}
        self.groups = {}
        self.source = "local_tle"
        self.source_metadata = {}
        self.revision = str(path.stat().st_mtime_ns)
        self.ephemeris = solar_ephemeris()
        lines = [line.strip() for line in path.read_text().splitlines() if line.strip()]
        index = 0
        while index < len(lines):
            name = None
            if not lines[index].startswith("1 "):
                name = lines[index].removeprefix("0 ")
                index += 1
            if index + 1 >= len(lines):
                raise ValueError("Incomplete TLE record")
            first, second = lines[index:index + 2]
            if not first.startswith("1 ") or not second.startswith("2 "):
                raise ValueError("Expected TLE lines 1 and 2")
            if first[2:7] != second[2:7]:
                raise ValueError("TLE satellite identifiers do not match")
            if len(first) != 69 or len(second) != 69:
                raise ValueError("Expected fixed-width 69-character TLE lines")
            verify_checksum(first, second)
            satellite = EarthSatellite(first, second, name, self.ts)
            self.satellites[str(satellite.model.satnum)] = satellite
            self.groups[str(satellite.model.satnum)] = "custom"
            index += 2
        if not self.satellites:
            raise ValueError("Empty catalog")

    @classmethod
    def from_omm(cls, grouped_records: dict, revision: str, source: str, source_metadata=None):
        catalog = cls.__new__(cls)
        catalog.ts = load.timescale(builtin=True)
        catalog.satellites = {}
        catalog.groups = {}
        catalog.source = source
        catalog.source_metadata = source_metadata or {}
        catalog.revision = revision
        catalog.ephemeris = solar_ephemeris()
        for group, records in grouped_records.items():
            for fields in records:
                sat = EarthSatellite.from_omm(catalog.ts, fields)
                key = str(sat.model.satnum)
                if key not in catalog.satellites:
                    catalog.satellites[key] = sat
                    catalog.groups[key] = group
        if not catalog.satellites:
            raise ValueError("Empty OMM catalog")
        return catalog

    @classmethod
    def from_catalogs(cls, grouped_catalogs, revision, source, source_metadata):
        """Assemble validated groups without reconstructing their SGP4 models."""
        catalog = cls.__new__(cls)
        first = next(iter(grouped_catalogs.values()))
        catalog.ts, catalog.ephemeris = first.ts, first.ephemeris
        catalog.revision, catalog.source = revision, source
        catalog.source_metadata = source_metadata
        catalog.satellites, catalog.groups = {}, {}
        for group, partial in grouped_catalogs.items():
            for key, satellite in partial.satellites.items():
                if key not in catalog.satellites:
                    catalog.satellites[key] = satellite
                    catalog.groups[key] = group
        return catalog

    def get(self, satellite_id: str):
        if satellite_id not in self.satellites:
            raise ValueError(f"Unknown NORAD ID: {satellite_id}")
        return self.satellites[satellite_id]

    def timestamp(self, value: datetime):
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("Timestamp must include a timezone")
        return self.ts.from_datetime(value.astimezone(timezone.utc))

    def metadata(self, satellite, timestamp):
        age = float(timestamp - satellite.epoch)
        return {
            "satellite_id": str(satellite.model.satnum),
            "name": satellite.name,
            "element_epoch": satellite.epoch.utc_iso(),
            "element_age_days": age,
            "stale": abs(age) > 7,
            "source": self.source,
            **self.source_metadata.get(self.groups.get(str(satellite.model.satnum)), {}),
        }

    def list_satellites(self):
        return [{"satellite_id": key, "name": sat.name,
                 "group": self.groups.get(key, "custom"),
                 "element_epoch": sat.epoch.utc_iso(),
                 "inclination_deg": float(np.rad2deg(sat.model.inclo)),
                 "period_minutes": float(2 * np.pi / sat.model.no_kozai)}
                for key, sat in self.satellites.items()]

    def recommended_time(self):
        sat = self.satellites.get("25544", next(iter(self.satellites.values())))
        return sat.epoch.utc_datetime() + timedelta(hours=1)

    def snapshots(self, timestamp: datetime, step_seconds=30, satellite_ids=None,
                  adaptive=False, horizon_seconds=180, selected_satellite_id=None, cancelled=None):
        if adaptive:
            return self.buffered_snapshots(timestamp, horizon_seconds, satellite_ids, selected_satellite_id, cancelled)
        self.timestamp(timestamp)
        end = timestamp + timedelta(seconds=step_seconds)
        times = self.ts.from_datetimes([timestamp, end])
        objects, errors = [], []
        for key in satellite_ids if satellite_ids is not None else self.satellites:
            check_cancelled(cancelled)
            try:
                satellite = self.get(key)
                state = satellite.at(times)
                if any(state.message):
                    raise ValueError("; ".join(message for message in state.message if message))
                xyz = state.frame_xyz(itrs).km.T
                if not np.isfinite(xyz).all():
                    raise ValueError("Non-finite propagated position")
                lat, lon = wgs84.latlon_of(state)
                objects.append({
                    "satellite_id": key, "ecef_km": xyz.tolist(),
                    "latitude_deg": lat.degrees.tolist(),
                    "longitude_deg": lon.degrees.tolist(),
                    "altitude_km": wgs84.height_of(state).km.tolist(),
                    "speed_km_s": np.linalg.norm(state.velocity.km_per_s, axis=0).tolist(),
                })
            except ValueError as error:
                errors.append({"satellite_id": key, "error": str(error)})
        sun = None
        if self.ephemeris is not None:
            sun = (self.ephemeris["sun"] - self.ephemeris["earth"]).at(times[0]).frame_xyz(itrs).km
            sun = (sun / np.linalg.norm(sun)).tolist()
        return {"revision": self.revision, "frame": "ITRS", "units": "km",
                "start_utc": timestamp.isoformat(), "end_utc": end.isoformat(),
                "objects": objects, "errors": errors, "sun_ecef": sun}

    def buffered_snapshots(self, timestamp, horizon_seconds=180, satellite_ids=None, selected_satellite_id=None, cancelled=None):
        self.timestamp(timestamp)
        if not 30 <= horizon_seconds <= 600:
            raise ValueError("Invalid snapshot buffer horizon")
        ids = list(self.satellites) if satellite_ids is None else list(dict.fromkeys(satellite_ids))
        if len(ids) > 1000:
            raise ValueError("Adaptive buffers support at most 1000 objects per request")
        if selected_satellite_id is not None and selected_satellite_id not in ids:
            raise ValueError("Selected satellite must be included in the snapshot request")
        objects, errors, time_cache = [], [], {}
        for key in ids:
            check_cancelled(cancelled)
            try:
                satellite = self.get(key)
                budget = SELECTED_ERROR_KM if key == selected_satellite_id else CATALOG_ERROR_KM
                samples = adaptive_samples(satellite, self.ts, timestamp, horizon_seconds, budget, time_cache)
                objects.append({"satellite_id": key, **samples})
            except ValueError as error:
                errors.append({"satellite_id": key, "error": str(error)})
        offsets = np.linspace(0, horizon_seconds, int(np.ceil(horizon_seconds / 30)) + 1)
        sun_samples = None
        if self.ephemeris is not None:
            times = self.ts.from_datetimes([timestamp + timedelta(seconds=float(value)) for value in offsets])
            try:
                sun = (self.ephemeris["sun"] - self.ephemeris["earth"]).at(times).frame_xyz(itrs).km.T
                sun /= np.linalg.norm(sun, axis=1)[:, None]
                sun_samples = {"offsets_seconds": offsets.tolist(), "directions_ecef": sun.tolist()}
            except EphemerisRangeError:
                pass
        return {"revision": self.revision, "frame": "ITRS", "units": "km", "adaptive": True,
                "start_utc": timestamp.astimezone(timezone.utc).isoformat(),
                "end_utc": (timestamp + timedelta(seconds=horizon_seconds)).astimezone(timezone.utc).isoformat(),
                "horizon_seconds": horizon_seconds, "selected_satellite_id": selected_satellite_id,
                "error_verification": "quarter_midpoint_threequarter", "objects": objects, "errors": errors,
                "sun_ecef": sun_samples["directions_ecef"][0] if sun_samples else None, "sun_samples": sun_samples}

    def track(self, satellite_id: str, timestamp: datetime, minutes=120, samples=181):
        satellite = self.get(satellite_id)
        self.timestamp(timestamp)
        start = timestamp - timedelta(minutes=minutes / 3)
        dates = [start + timedelta(minutes=minutes * i / (samples - 1)) for i in range(samples)]
        times = self.ts.from_datetimes(dates)
        state = satellite.at(times)
        if any(state.message):
            raise ValueError("Propagation failed for this track window")
        xyz = state.frame_xyz(itrs).km.T
        if not np.isfinite(xyz).all():
            raise ValueError("Non-finite propagated track")
        return {**self.metadata(satellite, self.timestamp(timestamp)),
                "revision": self.revision, "frame": "ITRS", "units": "km",
                "timestamps": [date.isoformat() for date in dates], "ecef_km": xyz.tolist(),
                "sunlit": state.is_sunlit(self.ephemeris).tolist() if self.ephemeris is not None else None}

    def position(self, satellite_id: str, timestamp: datetime, lat=None, lon=None, observer_elevation_m=0):
        if (lat is None) != (lon is None):
            raise ValueError("Observer latitude and longitude must be supplied together")
        if lat is not None and (not -90 <= lat <= 90 or not -180 <= lon <= 180):
            raise ValueError("Invalid observer coordinates")
        if not -500 <= observer_elevation_m <= 9000:
            raise ValueError("Invalid observer elevation")
        satellite = self.get(satellite_id)
        time = self.timestamp(timestamp)
        state = satellite.at(time)
        if state.message:
            raise ValueError(f"Propagation failed: {state.message}")
        latitude, longitude = wgs84.latlon_of(state)
        altitude = wgs84.height_of(state)
        xyz = state.frame_xyz(itrs).km
        speed = float(np.linalg.norm(state.velocity.km_per_s))
        if not np.isfinite(np.r_[xyz, latitude.degrees, longitude.degrees, altitude.km, speed]).all():
            raise ValueError("Non-finite propagated position")
        sunlit = None
        if self.ephemeris is not None:
            try:
                sunlit = bool(state.is_sunlit(self.ephemeris))
            except EphemerisRangeError:
                pass
        result = {
            **self.metadata(satellite, time),
            "revision": self.revision, "timestamp": time.utc_iso(places=3), "measurement": "sgp4",
            "latitude_deg": float(latitude.degrees),
            "longitude_deg": float(longitude.degrees),
            "altitude_km": float(altitude.km),
            "frame": "ITRS",
            "units": {"position": "km", "angle": "deg", "speed": "km/s"},
            "ecef_km": xyz.tolist(), "speed_km_s": speed, "speed_frame": "GCRS",
            "sunlit": sunlit, "observer": None,
        }
        if lat is not None:
            observer = wgs84.latlon(lat, lon, elevation_m=observer_elevation_m)
            evaluator = PassVisibility(satellite, observer, self.ts, self.ephemeris, 0, -6)
            try:
                values = evaluator.conditions(time)
            except EphemerisRangeError:
                values = PassVisibility(satellite, observer, self.ts, None, 0, -6).conditions(time)
            result["observer"] = {"latitude_deg": lat, "longitude_deg": lon, "elevation_m": observer_elevation_m,
                                  "elevation_deg": float(values["elevation"]), "azimuth_deg": float(values["azimuth"]),
                                  "range_km": float(values["range"]),
                                  "sun_altitude_deg": float(values["solar_altitude"]) if values["solar_altitude"] is not None else None}
        return result

    def passes(self, satellite_id: str, lat: float, lon: float,
               start: datetime, hours: int = 24, min_elevation_deg: float = 10,
               visibility_mode="geometric", sun_max_altitude_deg=-6, observer_elevation_m=0):
        if not -90 <= lat <= 90 or not -180 <= lon <= 180:
            raise ValueError("Invalid observer coordinates")
        if not 1 <= hours <= 72 or not 0 <= min_elevation_deg <= 90:
            raise ValueError("Invalid search window or minimum elevation")
        if visibility_mode not in {"geometric", "potentially_visible"}:
            raise ValueError("Invalid visibility mode")
        if not -18 <= sun_max_altitude_deg <= 0 or not -500 <= observer_elevation_m <= 9000:
            raise ValueError("Invalid darkness threshold or observer elevation")
        if visibility_mode == "potentially_visible" and self.ephemeris is None:
            raise ValueError("Solar ephemeris is unavailable; geometric forecasts remain available")
        satellite = self.get(satellite_id)
        beginning = self.timestamp(start)
        end = self.timestamp(start + timedelta(hours=hours))
        observer = wgs84.latlon(lat, lon, elevation_m=observer_elevation_m)
        difference = satellite - observer
        initial = difference.at(beginning)
        if initial.message:
            raise ValueError(f"Propagation failed: {initial.message}")
        above = initial.altaz()[0].degrees >= min_elevation_deg
        current = {"rise_utc": beginning.utc_iso(places=3), "clipped_start": True,
                   "peaks": []} if above else None
        times, events = satellite.find_events(
            observer, beginning, end, altitude_degrees=min_elevation_deg)
        passes = []
        for time, event in zip(times, events):
            state = difference.at(time)
            if state.message:
                raise ValueError(f"Propagation failed: {state.message}")
            if event == 0:
                current = {"rise_utc": time.utc_iso(places=3), "clipped_start": False,
                           "peaks": []}
            elif event == 1 and current is not None:
                current["peaks"].append({"timestamp": time.utc_iso(places=3),
                                         "elevation_deg": float(state.altaz()[0].degrees)})
            elif event == 2 and current is not None:
                passes.append({**current, "set_utc": time.utc_iso(places=3), "clipped_end": False})
                current = None
        if current is not None:
            passes.append({**current, "set_utc": end.utc_iso(places=3), "clipped_end": True})
        evaluator = PassVisibility(satellite, observer, self.ts, self.ephemeris, min_elevation_deg, sun_max_altitude_deg)
        try:
            enriched = [evaluator.annotate(orbital_pass) for orbital_pass in passes]
        except EphemerisRangeError as error:
            if visibility_mode == "potentially_visible":
                raise ValueError("Solar ephemeris does not cover the requested dates; geometric forecasts remain available") from error
            evaluator = PassVisibility(satellite, observer, self.ts, None, min_elevation_deg, sun_max_altitude_deg)
            enriched = [evaluator.annotate(orbital_pass) for orbital_pass in passes]
        excluded = [orbital_pass for orbital_pass in enriched if orbital_pass["visibility_status"] == "none"]
        exclusion_summary = {}
        for orbital_pass in excluded:
            for reason in orbital_pass["rejection_reasons"]:
                exclusion_summary[reason] = exclusion_summary.get(reason, 0) + 1
        if visibility_mode == "potentially_visible":
            enriched = [orbital_pass for orbital_pass in enriched if orbital_pass["viewing_windows"]]
        maximum_age = max(abs(float(beginning - satellite.epoch)), abs(float(end - satellite.epoch)))
        return {
            **self.metadata(satellite, beginning),
            "stale": maximum_age > 7, "maximum_element_age_days": maximum_age,
            "revision": self.revision,
            "observer": {"latitude_deg": lat, "longitude_deg": lon, "elevation_m": observer_elevation_m},
            "start_utc": beginning.utc_iso(), "end_utc": end.utc_iso(),
            "minimum_elevation_deg": min_elevation_deg,
            "visibility": "geometric_only" if visibility_mode == "geometric" else "sunlight_and_darkness",
            "visibility_mode": visibility_mode, "visibility_evaluated": evaluator.ephemeris is not None,
            "sun_max_altitude_deg": sun_max_altitude_deg,
            "ephemeris": "DE421" if evaluator.ephemeris is not None else None,
            "transition_resolution_seconds": TRANSITION_SECONDS, "sample_step_seconds": SAMPLE_SECONDS,
            "brightness_evaluated": False, "weather_evaluated": False,
            "geometric_pass_count": len(passes), "excluded_pass_count": len(excluded),
            "exclusion_summary": exclusion_summary,
            "viewing_window_count": sum(len(orbital_pass["viewing_windows"]) for orbital_pass in enriched),
            "passes": enriched,
        }

