import hashlib
import json
import shutil
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import main
from backend.catalog import CatalogService, DATA
from backend.sources import load_sources

BUNDLE_FILES = {source.id: source.bundle_file for source in load_sources(DATA / "sources.json") if source.enabled}
GROUPS = list(BUNDLE_FILES)


@pytest.fixture
def service(tmp_path, monkeypatch):
    monkeypatch.setenv("ORBIT_UPDATE_MODE", "auto")
    monkeypatch.setenv("ORBIT_ALLOW_BUNDLE_UPDATE", "1")
    monkeypatch.delenv("TLE_PATH", raising=False)
    monkeypatch.delenv("ORBIT_OFFLINE", raising=False)
    directory = tmp_path / "data"
    directory.mkdir()
    for name in [*BUNDLE_FILES.values(), "manifest.json", "sources.json"]:
        shutil.copy2(Path("backend/data") / name, directory / name)
    monkeypatch.setattr("backend.catalog.utcnow", lambda: datetime(2030, 1, 1, tzinfo=timezone.utc))
    return CatalogService(tmp_path / "cache.sqlite3", directory)


def contents(service):
    return {name: (service.data_path / name).read_bytes() for name in [*BUNDLE_FILES.values(), "manifest.json"]}


def cached(service):
    service.attempts = {group: "2030-01-01T00:00:00+00:00" for group in GROUPS}


def update(service):
    service.begin_bundle_update()
    service.update_bundle()


def test_offline_bundle_works_from_empty_cache_and_preserves_acquisition_dates(service, monkeypatch):
    service.offline = True
    acquisition_dates = service.downloaded.copy()
    monkeypatch.setattr("backend.catalog.httpx.get", lambda *args, **kwargs: pytest.fail("Offline save must not download"))
    update(service)
    assert service.bundle_error is None
    manifest = json.loads((service.data_path / "manifest.json").read_text())
    assert {group: datetime.fromisoformat(manifest["downloads"][group]) for group in GROUPS} == {
        group: datetime.fromisoformat(value.replace("Z", "+00:00")) for group, value in acquisition_dates.items()}
    assert manifest["updated_at"] == "2030-01-01T00:00:00+00:00"
    for group, name in BUNDLE_FILES.items():
        payload = (service.data_path / name).read_bytes()
        assert hashlib.sha256(payload).hexdigest() == manifest["checksums"][name]
        assert manifest["counts"][group] == len(json.loads(payload))
    restored = CatalogService(service.path.parent / "empty.sqlite3", service.data_path)
    assert restored.status()["mode"] == "snapshot"
    assert restored.catalog.revision == manifest["revision"]
    assert len(restored.catalog.satellites) == len(service.catalog.satellites)
    timestamp = restored.catalog.recommended_time()
    assert restored.catalog.position("25544", timestamp)["measurement"] == "sgp4"
    original = contents(service)
    update(service)
    assert contents(service) == original, "Same inputs must produce deterministic JSON"


def test_downloads_use_existing_refresh_and_cooldown(service, monkeypatch):
    requests = []
    optional_dates = {group: date for group, date in service.bundle_manifest["downloads"].items() if group not in GROUPS}

    def get(url, **kwargs):
        group = kwargs["params"]["GROUP"]
        requests.append(group)
        rows = [dict(row, OBJECT_NAME=row["OBJECT_NAME"] + " refreshed") for row in service.records[group]]
        return httpx.Response(200, json=rows, request=httpx.Request("GET", url))

    monkeypatch.setattr("backend.catalog.httpx.get", get)
    update(service)
    assert service.bundle_error is None
    assert requests == list(GROUPS)
    assert all(service.bundle_manifest["downloads"][group] == "2030-01-01T00:00:00+00:00" for group in GROUPS)
    assert {group: service.bundle_manifest["downloads"][group] for group in optional_dates} == optional_dates
    assert all(row["OBJECT_NAME"].endswith(" refreshed") for row in json.loads((service.data_path / "stations.json").read_text()))
    update(service)
    assert requests == list(GROUPS), "Saving a bundle must not bypass provider cooldown"


@pytest.mark.parametrize("failure", ["network", "malformed"])
def test_partial_download_failure_does_not_change_shipped_data(service, monkeypatch, failure):
    before = contents(service)

    def get(url, **kwargs):
        group = kwargs["params"]["GROUP"]
        if group == "visual":
            if failure == "network":
                raise httpx.ConnectError("offline")
            return httpx.Response(200, json=[{"bad": True}], request=httpx.Request("GET", url))
        return httpx.Response(200, json=service.records[group], request=httpx.Request("GET", url))

    monkeypatch.setattr("backend.catalog.httpx.get", get)
    update(service)
    assert "Upstream refresh failed" in service.bundle_error
    assert contents(service) == before
    assert not service.bundle_updating


@pytest.mark.parametrize("damage", ["missing_group", "missing_epoch", "duplicate", "nan", "naive_date", "bad_propagation"])
def test_invalid_cached_catalog_is_rejected_before_writing(service, damage):
    cached(service)
    before = contents(service)
    if damage == "missing_group":
        service.records["visual"] = []
    elif damage == "missing_epoch":
        service.records["visual"][0].pop("EPOCH")
    elif damage == "duplicate":
        service.records["visual"].append(service.records["visual"][0])
    elif damage == "nan":
        service.records["visual"][0]["MEAN_MOTION"] = float("nan")
    elif damage == "naive_date":
        service.downloaded["visual"] = "2026-10-11T12:00:00"
    else:
        service.records["visual"][0]["ECCENTRICITY"] = 1.5
    update(service)
    assert service.bundle_error
    assert contents(service) == before


def test_replacement_failure_rolls_back_already_written_files(service, monkeypatch):
    import backend.bundle as bundle
    cached(service)
    before = contents(service)
    original_replace = bundle.os.replace
    calls = 0

    def replace(source, target):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise PermissionError("read only")
        return original_replace(source, target)

    monkeypatch.setattr(bundle.os, "replace", replace)
    update(service)
    assert "permissions" in service.bundle_error
    assert contents(service) == before
    assert not list(service.data_path.glob(".bundle-*"))


def test_unwritable_repository_is_reported_without_changes(service, monkeypatch):
    cached(service)
    before = contents(service)
    def fail(*args, **kwargs):
        raise PermissionError("read only")
    monkeypatch.setattr("backend.bundle.tempfile.mkdtemp", fail)
    update(service)
    assert "permissions" in service.bundle_error
    assert contents(service) == before


def test_concurrent_admission_and_refresh_conflict(service):
    service.begin_bundle_update()
    with pytest.raises(RuntimeError, match="already running"):
        service.begin_bundle_update()
    service.refresh_lock.acquire()
    before = contents(service)
    service.update_bundle()
    service.refresh_lock.release()
    assert "refresh is already running" in service.bundle_error
    assert not service.bundle_updating
    assert contents(service) == before
    cached(service)
    update(service)
    assert service.bundle_error is None, "A failed job must release its lock"


def test_api_security_and_local_success(service, monkeypatch):
    cached(service)
    monkeypatch.setattr(main, "service", lambda: service)
    client = TestClient(main.app, base_url="http://127.0.0.1:8000", client=("127.0.0.1", 50000))
    token = client.get("/api/status").json()["bundle"]["token"]
    headers = {"X-Bundle-Token": token, "Origin": "http://127.0.0.1:8000"}
    before = contents(service)
    assert client.post("/api/catalog/bundle").status_code == 403
    for extra in [{"X-Bundle-Token": "wrong"}, {"Origin": "https://evil.example"}, {"Origin": "http://[bad"},
                  {"Host": "evil.example"}, {"Sec-Fetch-Site": "cross-site"}]:
        assert client.post("/api/catalog/bundle", headers={**headers, **extra}).status_code == 403
    remote = TestClient(main.app, base_url="http://127.0.0.1:8000", client=("192.0.2.1", 50000))
    assert remote.post("/api/catalog/bundle", headers=headers).status_code == 403
    assert contents(service) == before
    service.begin_bundle_update()
    assert client.post("/api/catalog/bundle", headers=headers).status_code == 409
    service.update_bundle()
    result = client.post("/api/catalog/bundle", headers=headers)
    assert result.status_code == 202
    assert result.json()["bundle"]["updating"]
    assert not client.get("/api/status").json()["bundle"]["updating"]


def test_opt_in_and_custom_catalog_required(service, monkeypatch):
    service.bundle_enabled = False
    with pytest.raises(PermissionError):
        service.begin_bundle_update()
    assert not service.status()["bundle"]["enabled"]
    assert service.status()["bundle"]["token"] is None
    service.bundle_enabled = True
    service.custom = str(Path("backend/data/demo.tle"))
    assert not service.status()["bundle"]["enabled"]
    with pytest.raises(PermissionError):
        service.begin_bundle_update()
