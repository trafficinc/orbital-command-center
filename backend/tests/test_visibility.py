from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from skyfield.api import wgs84

from backend import main
from backend.orbits import OrbitCatalog
from backend.visibility import PassVisibility, parse_utc


@pytest.fixture(scope="module")
def catalog():
    return OrbitCatalog(Path(__file__).parents[1] / "data" / "demo.tle")


@pytest.fixture(scope="module")
def geometric_forecast(catalog):
    return catalog.passes("25544", 40.7128, -74.006, datetime(2014, 1, 23, tzinfo=timezone.utc))


def evaluator_for(catalog, orbital_pass, monkeypatch, sunlit, dark):
    evaluator = PassVisibility(catalog.get("25544"), wgs84.latlon(40.7128, -74.006),
                               catalog.ts, catalog.ephemeris, 10, -6)
    beginning = catalog.timestamp(parse_utc(orbital_pass["rise_utc"]))
    original = evaluator.conditions

    def conditions(time):
        values = original(time)
        seconds = np.asarray(time.tt - beginning.tt) * 86400
        values["sunlit"] = np.asarray(sunlit(seconds), dtype=bool)
        values["dark"] = np.asarray(dark(seconds), dtype=bool)
        values["above"] = np.ones_like(seconds, dtype=bool)
        return values

    monkeypatch.setattr(evaluator, "conditions", conditions)
    return evaluator


def all_true(seconds):
    return np.ones_like(seconds, dtype=bool)


def all_false(seconds):
    return np.zeros_like(seconds, dtype=bool)


@pytest.mark.parametrize("sunlit,dark,reasons", [
    (all_true, all_false, ["observer_daylight"]),
    (all_false, all_true, ["earth_shadow"]),
    (all_false, all_false, ["observer_daylight", "earth_shadow"]),
])
def test_rejected_pass_reasons(catalog, geometric_forecast, monkeypatch, sunlit, dark, reasons):
    orbital_pass = geometric_forecast["passes"][0]
    result = evaluator_for(catalog, orbital_pass, monkeypatch, sunlit, dark).annotate(orbital_pass)
    assert result["visibility_status"] == "none"
    assert not result["viewing_windows"]
    assert result["rejection_reasons"] == reasons


def test_fully_viewable_pass_preserves_window_and_peak(catalog, geometric_forecast, monkeypatch):
    orbital_pass = geometric_forecast["passes"][0]
    result = evaluator_for(catalog, orbital_pass, monkeypatch, all_true, all_true).annotate(orbital_pass)
    assert result["visibility_status"] == "full"
    window = result["viewing_windows"][0]
    assert window["start_utc"] == orbital_pass["rise_utc"]
    assert window["end_utc"] == orbital_pass["set_utc"]
    assert window["best_moment"]["elevation_deg"] == pytest.approx(orbital_pass["best_moment"]["elevation_deg"])


def test_shadow_entry_before_culmination_restricts_best_moment(catalog, geometric_forecast, monkeypatch):
    orbital_pass = geometric_forecast["passes"][0]
    start = parse_utc(orbital_pass["rise_utc"])
    cutoff = (parse_utc(orbital_pass["best_moment"]["timestamp"]) - start).total_seconds() - 30
    evaluator = evaluator_for(catalog, orbital_pass, monkeypatch, lambda seconds: seconds < cutoff, all_true)
    result = evaluator.annotate(orbital_pass)
    window = result["viewing_windows"][0]
    assert result["visibility_status"] == "partial"
    assert (parse_utc(window["end_utc"]) - start).total_seconds() == pytest.approx(cutoff, abs=0.25)
    best = parse_utc(window["best_moment"]["timestamp"])
    assert (best - start).total_seconds() < cutoff
    assert cutoff - (best - start).total_seconds() < 0.6
    assert window["best_moment"]["elevation_deg"] < orbital_pass["best_moment"]["elevation_deg"]
    assert window["end_reasons"] == ["earth_shadow"]


def test_twilight_transition_and_multiple_windows(catalog, geometric_forecast, monkeypatch):
    orbital_pass = geometric_forecast["passes"][0]
    duration = orbital_pass["duration_seconds"]
    start = parse_utc(orbital_pass["rise_utc"])
    evaluator = evaluator_for(catalog, orbital_pass, monkeypatch,
        lambda seconds: (seconds < duration * 0.4) | (seconds >= duration * 0.7),
        lambda seconds: seconds >= duration * 0.2)
    windows = evaluator.annotate(orbital_pass)["viewing_windows"]
    assert len(windows) == 2
    assert (parse_utc(windows[0]["start_utc"]) - start).total_seconds() == pytest.approx(duration * 0.2, abs=0.25)
    assert windows[0]["start_reasons"] == ["observer_darkness"]
    assert windows[0]["end_reasons"] == ["earth_shadow"]
    assert windows[1]["start_reasons"] == ["satellite_sunlit"]
    assert parse_utc(windows[0]["end_utc"]) < parse_utc(windows[1]["start_utc"])


def test_no_overlap_is_not_mistaken_for_visibility(catalog, geometric_forecast, monkeypatch):
    orbital_pass = geometric_forecast["passes"][0]
    half = orbital_pass["duration_seconds"] / 2
    evaluator = evaluator_for(catalog, orbital_pass, monkeypatch,
                               lambda seconds: seconds < half, lambda seconds: seconds >= half)
    result = evaluator.annotate(orbital_pass)
    assert not result["viewing_windows"]
    assert result["rejection_reasons"] == ["no_overlapping_conditions"]


def test_search_window_clipping_is_preserved(catalog, geometric_forecast, monkeypatch):
    orbital_pass = {**geometric_forecast["passes"][0], "clipped_start": True, "clipped_end": True}
    window = evaluator_for(catalog, orbital_pass, monkeypatch, all_true, all_true).annotate(orbital_pass)["viewing_windows"][0]
    assert window["start_reasons"] == ["search_window_start"]
    assert window["end_reasons"] == ["search_window_end"]


def test_refinement_is_consistent_when_search_steps_are_halved(catalog, geometric_forecast, monkeypatch):
    orbital_pass = geometric_forecast["passes"][0]
    duration = orbital_pass["duration_seconds"]
    evaluator = evaluator_for(catalog, orbital_pass, monkeypatch,
                               lambda seconds: seconds < duration * 0.7, lambda seconds: seconds > duration * 0.2)
    first = evaluator.annotate(orbital_pass)["viewing_windows"][0]
    evaluator.step_days /= 2
    second = evaluator.annotate(orbital_pass)["viewing_windows"][0]
    for boundary in ["start_utc", "end_utc"]:
        assert abs((parse_utc(first[boundary]) - parse_utc(second[boundary])).total_seconds()) < 0.25


def test_short_viewing_window_is_not_lost_between_samples(catalog, geometric_forecast, monkeypatch):
    orbital_pass = geometric_forecast["passes"][0]
    evaluator = evaluator_for(catalog, orbital_pass, monkeypatch,
        lambda seconds: (seconds >= 11.11) & (seconds < 13.11), all_true)
    windows = evaluator.annotate(orbital_pass)["viewing_windows"]
    assert len(windows) == 1
    start = parse_utc(orbital_pass["rise_utc"])
    assert (parse_utc(windows[0]["start_utc"]) - start).total_seconds() == pytest.approx(11.11, abs=0.25)
    assert (parse_utc(windows[0]["end_utc"]) - start).total_seconds() == pytest.approx(13.11, abs=0.25)


def test_sunlight_matches_published_skyfield_fixture(catalog):
    time = catalog.ts.utc(2014, 1, 20, 0, [0, 20, 40, 60, 80, 100])
    assert catalog.get("25544").at(time).is_sunlit(catalog.ephemeris).tolist() == [True, True, False, False, True, True]


def test_polar_day_and_night(catalog):
    time = catalog.ts.utc(2014, 1, 23, np.arange(0, 24, 2))
    north = PassVisibility(catalog.get("25544"), wgs84.latlon(89, 0), catalog.ts, catalog.ephemeris, 10, -6)
    south = PassVisibility(catalog.get("25544"), wgs84.latlon(-89, 0), catalog.ts, catalog.ephemeris, 10, -6)
    assert north.conditions(time)["dark"].all()
    assert not south.conditions(time)["dark"].any()


def test_real_windows_meet_conditions_and_do_not_overclaim(catalog, geometric_forecast):
    start = datetime(2014, 1, 23, tzinfo=timezone.utc)
    forecast = catalog.passes("25544", 40.7128, -74.006, start, visibility_mode="potentially_visible")
    assert forecast["geometric_pass_count"] == len(geometric_forecast["passes"])
    assert forecast["viewing_window_count"] > 0
    assert not forecast["brightness_evaluated"] and not forecast["weather_evaluated"]
    assert forecast["excluded_pass_count"] > 0
    evaluator = PassVisibility(catalog.get("25544"), wgs84.latlon(40.7128, -74.006), catalog.ts, catalog.ephemeris, 10, -6)
    for orbital_pass in forecast["passes"]:
        for window in orbital_pass["viewing_windows"]:
            beginning, end = parse_utc(window["start_utc"]), parse_utc(window["end_utc"])
            middle = catalog.timestamp(beginning + (end - beginning) / 2)
            assert int(evaluator(middle)) == 7
            best = catalog.timestamp(parse_utc(window["best_moment"]["timestamp"]))
            assert int(evaluator(best)) == 7
            assert beginning <= parse_utc(window["best_moment"]["timestamp"]) <= end


def test_missing_ephemeris_keeps_geometric_forecasts_available(catalog, monkeypatch):
    monkeypatch.setattr(catalog, "ephemeris", None)
    args = ("25544", 40.7128, -74.006, datetime(2014, 1, 23, tzinfo=timezone.utc))
    result = catalog.passes(*args)
    assert result["passes"] and not result["visibility_evaluated"]
    assert all(item["visibility_status"] == "not_evaluated" for item in result["passes"])
    with pytest.raises(ValueError, match="Solar ephemeris"):
        catalog.passes(*args, visibility_mode="potentially_visible")


def test_visibility_api_defaults_validation_stale_and_observer_elevation(catalog, monkeypatch):
    monkeypatch.setattr(main, "catalog", lambda: catalog)
    client = TestClient(main.app)
    body = {"satellite_id": "25544", "lat": 40.7128, "lon": -74.006,
            "start": "2014-01-23T00:00:00Z", "hours": 24, "min_elevation_deg": 10}
    assert client.post("/api/passes", json=body).json()["visibility_mode"] == "geometric"
    result = client.post("/api/passes", json={**body, "visibility_mode": "potentially_visible", "observer_elevation_m": 300})
    assert result.status_code == 200
    assert result.json()["observer"]["elevation_m"] == 300
    for invalid in [{"sun_max_altitude_deg": 1}, {"observer_elevation_m": 10000}, {"visibility_mode": "visible"}, {"start": "2014-01-23T00:00:00"}]:
        assert client.post("/api/passes", json={**body, **invalid}).status_code == 422
    stale = client.post("/api/passes", json={**body, "start": "2014-02-01T00:00:00Z"})
    assert stale.status_code == 200 and stale.json()["stale"]


def test_forecast_marks_elements_stale_when_window_crosses_age_limit(catalog):
    beginning = catalog.get("25544").epoch.utc_datetime() + timedelta(days=6.5)
    assert not catalog.metadata(catalog.get("25544"), catalog.timestamp(beginning))["stale"]
    result = catalog.passes("25544", 40.7128, -74.006, beginning)
    assert result["stale"] and result["maximum_element_age_days"] > 7
