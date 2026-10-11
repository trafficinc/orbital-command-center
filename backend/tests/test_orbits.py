from datetime import datetime, timezone
from pathlib import Path
import subprocess
import sys
import os

import numpy as np
import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.orbits import OrbitCatalog


@pytest.fixture
def catalog():
    return OrbitCatalog(Path(__file__).parents[1] / "data" / "demo.tle")


def test_position_matches_published_skyfield_example(catalog):
    # Skyfield documents this fixture's GCRS position at this instant.
    time = datetime(2014, 1, 23, 11, 18, 7, tzinfo=timezone.utc)
    state = catalog.get("25544").at(catalog.timestamp(time))
    assert np.allclose(state.position.km, [-3918.87650458, -1887.64838745, 5209.08801512], atol=0.01)
    result = catalog.position("25544", time)
    assert result["frame"] == "ITRS"
    assert 350 < result["altitude_km"] < 500
    assert not result["stale"]
    assert np.linalg.norm(result["ecef_km"]) == pytest.approx(np.linalg.norm(state.position.km))


def test_pass_boundaries_and_in_progress_pass(catalog):
    start = datetime(2014, 1, 23, tzinfo=timezone.utc)
    result = catalog.passes("25544", 40.7128, -74.0060, start)
    assert result["passes"]
    for item in result["passes"]:
        assert item["rise_utc"] < item["set_utc"]
        assert all(peak["elevation_deg"] >= 10 for peak in item["peaks"])
    peak = result["passes"][0]["peaks"][0]["timestamp"]
    clipped = catalog.passes("25544", 40.7128, -74.0060,
                             datetime.fromisoformat(peak.replace("Z", "+00:00")), hours=1)
    assert clipped["passes"][0]["clipped_start"]


def test_invalid_and_stale_requests(catalog):
    with pytest.raises(ValueError, match="timezone"):
        catalog.position("25544", datetime(2014, 1, 23))
    with pytest.raises(ValueError, match="Unknown"):
        catalog.position("unknown", datetime.now(timezone.utc))
    assert catalog.position("25544", datetime(2014, 2, 1, tzinfo=timezone.utc))["stale"]
    client = TestClient(app)
    assert client.get("/api/satellites/25544/position?timestamp=2014-01-23T00:00:00").status_code == 422
    assert client.post("/api/passes", json={"satellite_id": "25544", "lat": 91,
        "lon": 0, "start": "2014-01-23T00:00:00Z", "hours": 24,
        "min_elevation_deg": 10}).status_code == 422


def test_core_runs_without_assistant_sdk():
    script = """
import sys
sys.modules['openai'] = None
from fastapi.testclient import TestClient
from backend.main import app
client = TestClient(app)
assert client.get('/api/satellites').status_code == 200
assert client.get('/api/satellites/25544/position?timestamp=2014-01-23T12:00:00Z').status_code == 200
assert 'backend.agent' not in sys.modules
"""
    subprocess.run([sys.executable, "-c", script], check=True,
                   cwd=Path(__file__).parents[2],
                   env={**os.environ, "TLE_PATH": str(Path(__file__).parents[1] / "data" / "demo.tle"), "ORBIT_OFFLINE": "1"})


def test_chat_is_optional(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    client = TestClient(app)
    assert client.post("/api/chat", json={"message": "Where is ISS?"}).status_code == 503
    assert client.get("/api/satellites").status_code == 200
