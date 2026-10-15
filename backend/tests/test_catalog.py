from datetime import datetime, timedelta, timezone

import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

from backend.catalog import CatalogService, DATA
from backend.sources import load_sources
from backend import main

GROUPS = {source.id: source.name for source in load_sources(DATA / "sources.json") if source.enabled}


@pytest.fixture
def service(tmp_path, monkeypatch):
    monkeypatch.setenv("ORBIT_UPDATE_MODE", "auto")
    monkeypatch.delenv("TLE_PATH", raising=False)
    monkeypatch.delenv("ORBIT_OFFLINE", raising=False)
    return CatalogService(tmp_path / "catalog.sqlite3")


def test_batch_matches_single_position_and_returns_per_object_errors(service):
    catalog = service.catalog
    timestamp = catalog.recommended_time()
    result = catalog.snapshots(timestamp, satellite_ids=["25544", "missing"])
    single = catalog.position("25544", timestamp)
    assert result["frame"] == "ITRS"
    assert len(result["objects"]) == 1
    assert result["errors"][0]["satellite_id"] == "missing"
    assert np.allclose(result["objects"][0]["ecef_km"][0], single["ecef_km"])
    later = catalog.position("25544", timestamp + timedelta(seconds=30))
    assert np.allclose(result["objects"][0]["ecef_km"][1], later["ecef_km"])
    assert np.linalg.norm(result["sun_ecef"]) == pytest.approx(1)


def test_track_has_declared_window_and_same_coordinates(service):
    catalog = service.catalog
    timestamp = catalog.recommended_time()
    result = catalog.track("25544", timestamp, minutes=120, samples=181)
    assert len(result["ecef_km"]) == 181
    assert datetime.fromisoformat(result["timestamps"][0]) == timestamp - timedelta(minutes=40)
    assert datetime.fromisoformat(result["timestamps"][-1]) == timestamp + timedelta(minutes=80)
    assert np.allclose(result["ecef_km"][60], catalog.position("25544", timestamp)["ecef_km"])


def test_refresh_persists_and_obeys_two_hour_cooldown(service, monkeypatch):
    time = max(datetime.fromisoformat(value.replace("Z", "+00:00")) for value in service.downloaded.values()) + timedelta(hours=3)
    monkeypatch.setattr("backend.catalog.utcnow", lambda: time)
    requests = []

    def get(url, **kwargs):
        group = kwargs["params"]["GROUP"]
        requests.append(group)
        records = service.records[group]
        return httpx.Response(200, json=records, request=httpx.Request("GET", url))

    monkeypatch.setattr("backend.catalog.httpx.get", get)
    service.refresh()
    service.refresh()
    assert requests == list(GROUPS)
    assert all(origin == "cache" for origin in service.origins.values())
    restored = CatalogService(service.path)
    assert restored.catalog.revision == service.catalog.revision
    assert restored.catalog.list_satellites() == service.catalog.list_satellites()
    assert restored.status()["mode"] == "cached"
    restored.refresh()
    assert requests == list(GROUPS)


def test_upstream_failure_retains_snapshot_and_limits_retries(service, monkeypatch):
    time = max(datetime.fromisoformat(value.replace("Z", "+00:00")) for value in service.downloaded.values()) + timedelta(hours=3)
    monkeypatch.setattr("backend.catalog.utcnow", lambda: time)
    requests = []

    def get(url, **kwargs):
        requests.append(url)
        raise httpx.ConnectError("offline")

    monkeypatch.setattr("backend.catalog.httpx.get", get)
    revision = service.catalog.revision
    service.refresh()
    service.refresh()
    assert len(requests) == len(GROUPS)
    assert service.catalog.revision == revision
    assert service.status()["last_error"]
    assert not service.status()["updating"]


def test_api_search_snapshot_limits_and_geometric_forecast(service, monkeypatch):
    monkeypatch.setattr(main, "service", lambda: service)
    client = TestClient(main.app)
    timestamp = service.catalog.recommended_time().isoformat()
    result = client.get("/api/catalog?query=25544").json()
    assert [sat["satellite_id"] for sat in result["satellites"]] == ["25544"]
    body = {"timestamp": timestamp, "satellite_ids": ["25544", "unknown"]}
    batch = client.post("/api/positions", json=body)
    assert batch.status_code == 200
    assert batch.json()["errors"][0]["satellite_id"] == "unknown"
    assert client.post("/api/positions", json={**body, "step_seconds": 121}).status_code == 422
    assert client.get(f"/api/satellites/25544/track?timestamp={timestamp.replace('+', '%2B')}&samples=10000").status_code == 422
    forecast = client.post("/api/passes", json={"satellite_id": "25544", "lat": 40.7128,
        "lon": -74.006, "start": timestamp, "hours": 24, "min_elevation_deg": 10})
    assert forecast.status_code == 200
    assert forecast.json()["visibility"] == "geometric_only"
    assert forecast.json()["passes"]
