from datetime import datetime

import numpy as np
from skyfield.searchlib import find_discrete

SUNLIT = 1
DARK = 2
ABOVE = 4
VIEWABLE = SUNLIT | DARK | ABOVE
TRANSITION_SECONDS = 0.25
SAMPLE_SECONDS = 1


def parse_utc(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def compass(azimuth):
    return ("N", "NE", "E", "SE", "S", "SW", "W", "NW")[int((azimuth + 22.5) // 45) % 8]


def checked_state(vector, time):
    state = vector.at(time)
    messages = np.atleast_1d(state.message)
    if any(messages):
        raise ValueError("Propagation failed: " + "; ".join(str(message) for message in messages if message))
    return state


class PassVisibility:
    def __init__(self, satellite, observer, ts, ephemeris, min_elevation_deg, sun_max_altitude_deg):
        self.satellite = satellite
        self.difference = satellite - observer
        self.ts = ts
        self.ephemeris = ephemeris
        self.solar_observer = ephemeris["earth"] + observer if ephemeris is not None else None
        self.min_elevation = min_elevation_deg
        self.sun_max_altitude = sun_max_altitude_deg
        self.step_days = SAMPLE_SECONDS / 86400

    def conditions(self, time):
        state = checked_state(self.difference, time)
        altitude, azimuth, distance = state.altaz()
        if not np.isfinite(altitude.degrees).all():
            raise ValueError("Non-finite observer-relative position")
        sunlit = dark = solar_altitude = None
        if self.ephemeris is not None:
            sunlit = np.asarray(checked_state(self.satellite, time).is_sunlit(self.ephemeris))
            solar_altitude = self.solar_observer.at(time).observe(self.ephemeris["sun"]).apparent().altaz()[0].degrees
            if not np.isfinite(solar_altitude).all():
                raise ValueError("Non-finite solar altitude")
            dark = np.asarray(solar_altitude <= self.sun_max_altitude)
        return {"elevation": np.asarray(altitude.degrees), "azimuth": np.asarray(azimuth.degrees),
                "range": np.asarray(distance.km), "sunlit": sunlit, "dark": dark,
                "solar_altitude": solar_altitude,
                "above": np.asarray(altitude.degrees >= self.min_elevation)}

    def __call__(self, time):
        values = self.conditions(time)
        return (values["sunlit"].astype(np.int8) * SUNLIT |
                values["dark"].astype(np.int8) * DARK |
                values["above"].astype(np.int8) * ABOVE)

    def interval_details(self, beginning, end, peaks, require_viewable=False):
        duration = float(end - beginning) * 86400
        guard = min(TRANSITION_SECONDS + 0.01, duration / 4) / 86400
        candidates = [beginning, beginning + guard, end - guard, end]
        # A restricted interval's maximum is a culmination or an endpoint.
        for peak in peaks:
            time = self.ts.from_datetime(parse_utc(peak["timestamp"]))
            if beginning.tt <= time.tt <= end.tt:
                candidates.append(time)
        times = self.ts.tt_jd([time.tt for time in candidates])
        values = self.conditions(times)
        eligible = np.ones(len(candidates), dtype=bool)
        if require_viewable:
            eligible = values["sunlit"] & values["dark"] & values["above"]
        if not np.any(eligible):
            return None
        best_index = int(np.argmax(np.where(eligible, values["elevation"], -np.inf)))
        best = times[best_index]
        peak = {"timestamp": best.utc_iso(places=3), "elevation_deg": float(values["elevation"][best_index]),
                "azimuth_deg": float(values["azimuth"][best_index]), "range_km": float(values["range"][best_index])}
        count = min(181, max(3, int(np.ceil(duration / 10)) + 1))
        path_times = self.ts.tt_jd(np.unique(np.r_[np.linspace(beginning.tt, end.tt, count), best.tt]))
        path_values = self.conditions(path_times)
        path = [{"timestamp": time.utc_iso(places=3),
                 "elevation_deg": float(path_values["elevation"][index]),
                 "azimuth_deg": float(path_values["azimuth"][index]),
                 "sunlit": bool(path_values["sunlit"][index]) if self.ephemeris is not None else None,
                 "observer_dark": bool(path_values["dark"][index]) if self.ephemeris is not None else None,
                 "potentially_visible": bool(path_values["sunlit"][index] and path_values["dark"][index] and path_values["above"][index]) if self.ephemeris is not None else None}
                for index, time in enumerate(path_times)]
        start_azimuth, end_azimuth = float(values["azimuth"][0]), float(values["azimuth"][3])
        return {"start_utc": beginning.utc_iso(places=3), "end_utc": end.utc_iso(places=3),
                "duration_seconds": round(duration, 3), "start_azimuth_deg": start_azimuth,
                "end_azimuth_deg": end_azimuth, "start_direction": compass(start_azimuth),
                "end_direction": compass(end_azimuth), "best_moment": peak, "sky_path": path}

    def annotate(self, orbital_pass):
        beginning = self.ts.from_datetime(parse_utc(orbital_pass["rise_utc"]))
        end = self.ts.from_datetime(parse_utc(orbital_pass["set_utc"]))
        details = self.interval_details(beginning, end, orbital_pass["peaks"])
        result = {**orbital_pass, **details, "viewing_windows": [], "rejection_reasons": [],
                  "visibility_status": "not_evaluated"}
        if self.ephemeris is None:
            return result

        changes, codes = find_discrete(beginning, end, self, epsilon=TRANSITION_SECONDS / 86400)
        boundaries = [beginning, *changes, end]
        states = [int(self(beginning)), *map(int, codes)]
        for index, state in enumerate(states):
            left, right = boundaries[index:index + 2]
            if state != VIEWABLE or float(right - left) * 86400 <= 0.001:
                continue
            window = self.interval_details(left, right, orbital_pass["peaks"], require_viewable=True)
            if window is None:
                continue
            previous = states[index - 1] if index else None
            following = states[index + 1] if index + 1 < len(states) else None
            window["start_reasons"] = self.boundary_reasons(previous, entering=True) if previous is not None else [
                "search_window_start" if orbital_pass["clipped_start"] else "above_minimum_elevation"]
            window["end_reasons"] = self.boundary_reasons(following, entering=False) if following is not None else [
                "search_window_end" if orbital_pass["clipped_end"] else "below_minimum_elevation"]
            result["viewing_windows"].append(window)

        windows = result["viewing_windows"]
        visible_seconds = sum(window["duration_seconds"] for window in windows)
        result["visibility_status"] = "full" if windows and details["duration_seconds"] - visible_seconds <= 1 else "partial" if windows else "none"
        if not windows:
            if not any(state & DARK for state in states):
                result["rejection_reasons"].append("observer_daylight")
            if not any(state & SUNLIT for state in states):
                result["rejection_reasons"].append("earth_shadow")
            if not result["rejection_reasons"]:
                result["rejection_reasons"].append("no_overlapping_conditions")
        return result

    @staticmethod
    def boundary_reasons(state, entering):
        reasons = []
        if not state & SUNLIT:
            reasons.append("satellite_sunlit" if entering else "earth_shadow")
        if not state & DARK:
            reasons.append("observer_darkness" if entering else "observer_daylight")
        if not state & ABOVE:
            reasons.append("above_minimum_elevation" if entering else "below_minimum_elevation")
        return reasons
