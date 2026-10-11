from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from skyfield.api import EarthSatellite
from skyfield.framelib import itrs

from backend.main import app
from backend.orbits import OrbitCatalog
from backend.sampling import adaptive_samples


@pytest.fixture
def catalog():
    return OrbitCatalog(Path(__file__).parents[1] / "data" / "demo.tle")


START = datetime(2014, 1, 23, tzinfo=timezone.utc)


@pytest.mark.parametrize("mean_motion,eccentricity", [(15.5, "0003572"), (2.0, "0100000"), (2.0, "7000000")])
@pytest.mark.parametrize("budget", [0.1, 1.0])
def test_adaptive_interpolation_against_dense_sgp4(catalog, mean_motion, eccentricity, budget):
    # Synthetic LEO, MEO, and eccentric perigee fixtures exercise different curvature.
    line1 = "1 25544U 98067A   14020.93268519  .00009878  00000-0  18200-3 0  5082"
    line2 = f"2 25544  51.6498 109.4756 {eccentricity}  55.9686   0.0000 {mean_motion:11.8f}868473"
    satellite = EarthSatellite(line1, line2, "test", catalog.ts)
    beginning = satellite.epoch.utc_datetime()
    samples = adaptive_samples(satellite, catalog.ts, beginning, 600, budget, {})
    offsets = np.array(samples["offsets_seconds"])
    assert offsets[0] == 0 and offsets[-1] == 600
    assert (np.diff(offsets) > 0).all()
    assert len(offsets) <= 1025
    dense = np.arange(0, 600.1, 0.5)
    exact = satellite.at(catalog.ts.from_datetimes([
        beginning + timedelta(seconds=float(value)) for value in dense
    ])).frame_xyz(itrs).km.T
    nodes = np.array(samples["ecef_km"])
    interpolated = np.array([np.interp(dense, offsets, nodes[:, axis]) for axis in range(3)]).T
    assert np.linalg.norm(exact - interpolated, axis=1).max() <= budget
    assert samples["sampled_max_error_km"] <= budget * 0.8


def test_exact_reading_matches_forecast_observer_geometry(catalog):
    forecast = catalog.passes("25544", 40.7128, -74.006, START,
                              visibility_mode="potentially_visible", observer_elevation_m=300)
    windows = [window for item in forecast["passes"] for window in item["viewing_windows"]]
    assert windows
    for window in windows:
        best = window["best_moment"]
        timestamp = datetime.fromisoformat(best["timestamp"].replace("Z", "+00:00"))
        result = catalog.position("25544", timestamp, 40.7128, -74.006, 300)
        assert result["revision"] == forecast["revision"]
        assert result["measurement"] == "sgp4"
        assert result["speed_frame"] == "GCRS"
        assert result["sunlit"] is True
        for key in ["elevation_deg", "azimuth_deg", "range_km"]:
            assert result["observer"][key] == pytest.approx(best[key], abs=0.01)


def test_exact_timestamp_and_api_validation(catalog, monkeypatch):
    monkeypatch.setattr("backend.main.catalog", lambda: catalog)
    client = TestClient(app)
    timestamp = "2014-01-23T12:00:00.123Z"
    result = client.get(f"/api/satellites/25544/position?timestamp={timestamp}&lat=40&lon=-74&observer_elevation_m=300")
    assert result.status_code == 200
    body = result.json()
    assert body["timestamp"] == timestamp
    assert body["observer"]["elevation_m"] == 300
    for query in ["lat=40", "lon=10", "lat=91&lon=0", "lat=0&lon=0&observer_elevation_m=9001"]:
        assert client.get(f"/api/satellites/25544/position?timestamp={timestamp}&{query}").status_code == 422
    for fields in [{"horizon_seconds": 601}, {"horizon_seconds": 29}, {"satellite_ids": ["25544"], "selected_satellite_id": "x"}]:
        assert client.post("/api/positions", json={"timestamp": timestamp, "adaptive": True, **fields}).status_code == 422


def test_buffer_contract_errors_and_missing_solar_data(catalog):
    catalog.ephemeris = None
    result = catalog.snapshots(START, adaptive=True, horizon_seconds=480,
                               satellite_ids=["25544", "missing"], selected_satellite_id="25544")
    assert result["adaptive"] and result["frame"] == "ITRS" and result["units"] == "km"
    assert result["selected_satellite_id"] == "25544"
    assert result["objects"][0]["error_budget_km"] == 0.1
    assert result["errors"][0]["satellite_id"] == "missing"
    assert result["sun_samples"] is None
    exact = catalog.position("25544", START, 40, -74)
    assert exact["sunlit"] is None
    assert exact["observer"]["sun_altitude_deg"] is None
    assert np.isfinite(exact["observer"]["range_km"])
    assert not catalog.snapshots(START).get("adaptive", False)
    with pytest.raises(ValueError, match="1000"):
        catalog.buffered_snapshots(START, satellite_ids=list(map(str, range(1001))))


def test_unattainable_budget_is_reported_not_silently_relaxed(catalog, monkeypatch):
    monkeypatch.setattr("backend.sampling.MAX_SAMPLES", 3)
    with pytest.raises(ValueError, match="sampling limits"):
        adaptive_samples(catalog.get("25544"), catalog.ts, START, 120, 0.000001, {})
