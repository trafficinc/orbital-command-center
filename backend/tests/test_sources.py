import json
import shutil
from datetime import datetime, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import main
from backend.catalog import CatalogService, DATA
from backend.providers import PROVIDERS


@pytest.fixture
def data(tmp_path, monkeypatch):
    monkeypatch.setenv("ORBIT_UPDATE_MODE", "auto")
    directory = tmp_path / "data"
    directory.mkdir()
    for name in ["sources.json", "manifest.json", "stations.json", "visual.json", "gps.json"]:
        shutil.copy2(DATA / name, directory / name)
    configure(directory, lambda value: value.update(sources=[
        source for source in value["sources"] if source["id"] in {"stations", "visual", "gps-ops"}
    ]))
    monkeypatch.delenv("TLE_PATH", raising=False)
    monkeypatch.setenv("ORBIT_OFFLINE", "1")
    monkeypatch.setenv("ORBIT_ALLOW_BUNDLE_UPDATE", "1")
    return directory


def configure(data, mutate):
    value = json.loads((data / "sources.json").read_text())
    mutate(value)
    (data / "sources.json").write_text(json.dumps(value))


def open_service(data, cache="cache.sqlite3"):
    return CatalogService(data.parent / cache, data)


@pytest.mark.parametrize("fields", [
    {"id": "../bad"}, {"id": "all"}, {"provider": "unknown"}, {"color": "red"},
    {"color": "#12345g"}, {"bundle_file": "../outside.json"}, {"bundle_file": "/tmp/outside.json"},
    {"bundle_file": "manifest.json"}, {"bundle_file": "Sources.json"}, {"name": " "},
    {"enabled": "false"}, {"group": "stations&FORMAT=xml"}, {"extra": True},
])
def test_invalid_source_fields_rejected(data, fields):
    configure(data, lambda value: value["sources"][0].update(fields))
    with pytest.raises(ValueError, match="Invalid source registry"):
        open_service(data)


@pytest.mark.parametrize("damage", ["duplicate_id", "duplicate_file", "duplicate_group", "all_disabled", "version"])
def test_registry_contract(data, damage):
    def mutate(value):
        if damage == "duplicate_id":
            value["sources"][1]["id"] = value["sources"][0]["id"]
        elif damage == "duplicate_file":
            value["sources"][1]["bundle_file"] = "STATIONS.json"
        elif damage == "duplicate_group":
            value["sources"][1]["group"] = "stations"
        elif damage == "all_disabled":
            for source in value["sources"]:
                source["enabled"] = False
        else:
            value["version"] = 2
    configure(data, mutate)
    with pytest.raises(ValueError):
        open_service(data)


def test_missing_bundle_and_missing_acquisition_date_have_clear_errors(data):
    (data / "gps.json").unlink()
    with pytest.raises(ValueError, match="gps-ops.*needs a regular bundled file"):
        open_service(data)
    configure(data, lambda value: value["sources"][2].update(enabled=False))
    manifest = json.loads((data / "manifest.json").read_text())
    manifest["downloads"].pop("visual")
    (data / "manifest.json").write_text(json.dumps(manifest))
    with pytest.raises(ValueError, match="Missing acquisition date.*visual"):
        open_service(data)


def test_disabled_sources_preserve_files_metadata_cache_and_skip_downloads(data, monkeypatch):
    original = open_service(data)
    with original.connect() as db:
        db.execute("INSERT INTO snapshots VALUES (?, ?, ?)", ("gps-ops", original.downloaded["gps-ops"], json.dumps(original.records["gps-ops"])))
    before = (data / "gps.json").read_bytes()
    date = original.downloaded["gps-ops"]
    configure(data, lambda value: value["sources"][2].update(enabled=False))
    service = open_service(data)
    assert "gps-ops" not in service.records
    assert all(satellite["group"] != "gps-ops" for satellite in service.catalog.list_satellites())
    service.begin_bundle_update()
    service.update_bundle()
    assert service.bundle_error is None
    assert (data / "gps.json").read_bytes() == before
    assert service.bundle_manifest["downloads"]["gps-ops"] == date
    configure(data, lambda value: value["sources"][2].update(enabled=True))
    restored = open_service(data)
    assert restored.origins["gps-ops"] == "cache"
    assert restored.downloaded["gps-ops"] == date
    configure(data, lambda value: value["sources"][2].update(enabled=False))
    service = open_service(data)
    service.offline = False
    requests = []
    def get(url, **kwargs):
        group = kwargs["params"]["GROUP"]
        requests.append(group)
        return httpx.Response(200, json=service.records[group], request=httpx.Request("GET", url))
    future = max(datetime.fromisoformat(value.replace("Z", "+00:00")) for value in service.downloaded.values()).replace(year=2090)
    monkeypatch.setattr("backend.catalog.utcnow", lambda: future)
    monkeypatch.setattr("backend.providers.httpx.get", get)
    service.refresh()
    assert requests == ["stations", "visual"]


def test_missing_disabled_bundle_is_not_required(data):
    configure(data, lambda value: value["sources"][2].update(enabled=False))
    (data / "gps.json").unlink()
    assert "gps-ops" not in open_service(data).records


def test_add_source_with_initial_bundle_and_overlapping_ids(data, monkeypatch):
    extra = {"id": "extra", "name": "Extra objects", "color": "#f080a0", "provider": "celestrak",
             "group": "extra-group", "bundle_file": "extra.json", "enabled": True}
    configure(data, lambda value: value["sources"].append(extra))
    rows = json.loads((data / "stations.json").read_text())
    (data / "extra.json").write_text(json.dumps(rows))
    manifest = json.loads((data / "manifest.json").read_text())
    manifest["downloads"]["extra"] = manifest["downloads"]["stations"]
    (data / "manifest.json").write_text(json.dumps(manifest))
    service = open_service(data)
    assert "extra" in service.records
    assert service.catalog.groups["25544"] == "stations", "First enabled source owns an overlapping NORAD ID"
    assert len(service.catalog.satellites) == len({str(row["NORAD_CAT_ID"]) for records in service.records.values() for row in records})
    monkeypatch.setattr(main, "service", lambda: service)
    client = TestClient(main.app)
    assert client.get("/api/sources").json()["sources"][-1] == extra
    assert client.get("/api/status").json()["groups"][-1]["color"] == extra["color"]
    service.begin_bundle_update()
    service.update_bundle()
    assert service.bundle_error is None
    assert "extra.json" in service.bundle_manifest["checksums"]
    configure(data, lambda value: value["sources"][0].update(enabled=False))
    restored = open_service(data)
    assert restored.catalog.groups["25544"] in {"visual", "extra"}


def test_metadata_and_revision_follow_source_configuration(data):
    original = open_service(data)
    configure(data, lambda value: value["sources"][0].update(name="Station fleet", color="#abcdef"))
    restored = open_service(data)
    assert restored.catalog.revision != original.catalog.revision
    assert restored.status()["groups"][0]["name"] == "Station fleet"
    reading = restored.catalog.position("25544", restored.catalog.recommended_time())
    assert reading["provider"] == "celestrak" and reading["source_id"] == "stations"
    assert reading["fetched_at"] == restored.downloaded["stations"]


def test_changed_provider_group_does_not_reuse_old_cache(data):
    original = open_service(data)
    with original.connect() as db:
        db.execute("INSERT INTO snapshots VALUES (?, ?, ?)", ("stations", "2090-01-01T00:00:00Z", json.dumps(original.records["stations"])))
    configure(data, lambda value: value["sources"][0].update(group="different-stations"))
    manifest = json.loads((data / "manifest.json").read_text())
    manifest.setdefault("providers", {})["stations"] = {"provider": "celestrak", "group": "different-stations"}
    (data / "manifest.json").write_text(json.dumps(manifest))
    restored = open_service(data)
    assert restored.origins["stations"] == "bundled"
    assert restored.downloaded["stations"] == original.downloaded["stations"]
    assert restored.sources["stations"].cache_key == "different-stations"


def test_adapter_extension_does_not_change_orbital_engine(data, monkeypatch):
    rows = json.loads((data / "stations.json").read_text())
    class Provider:
        def fetch(self, source):
            assert source.group == "station-feed"
            return rows
    monkeypatch.setitem(PROVIDERS, "fixture", Provider())
    configure(data, lambda value: value["sources"][0].update(provider="fixture", group="station-feed"))
    manifest = json.loads((data / "manifest.json").read_text())
    manifest.setdefault("providers", {})["stations"] = {"provider": "fixture", "group": "station-feed"}
    (data / "manifest.json").write_text(json.dumps(manifest))
    service = open_service(data)
    service.offline = False
    future = datetime(2090, 1, 1, tzinfo=timezone.utc)
    monkeypatch.setattr("backend.catalog.utcnow", lambda: future)
    service.attempts = {group: future.isoformat() for group in service.sources}
    service.attempts["stations"] = "2026-01-01T00:00:00Z"
    service.refresh()
    assert service.last_error is None
    result = service.catalog.position("25544", service.catalog.recommended_time())
    assert result["source"] == "fixture_omm"
    assert result["provider"] == "fixture"


def test_large_catalog_accepts_bounded_batches_and_rejects_oversized_requests(data, monkeypatch):
    rows = json.loads((data / "stations.json").read_text())
    template = next(row for row in rows if row["NORAD_CAT_ID"] == 25544)
    artificial = [dict(template, NORAD_CAT_ID=200000 + index, OBJECT_NAME=f"Fixture {index}") for index in range(1001)]
    (data / "large.json").write_text(json.dumps(artificial))
    configure(data, lambda value: value["sources"].append({"id": "large", "name": "Large fixture", "color": "#66aa88",
        "provider": "celestrak", "group": "large-group", "bundle_file": "large.json", "enabled": True}))
    manifest = json.loads((data / "manifest.json").read_text())
    manifest["downloads"]["large"] = manifest["downloads"]["stations"]
    (data / "manifest.json").write_text(json.dumps(manifest))
    service = open_service(data)
    assert len(service.catalog.satellites) > 1000
    monkeypatch.setattr(main, "service", lambda: service)
    client = TestClient(main.app)
    ids = list(service.catalog.satellites)
    timestamp = service.catalog.recommended_time().isoformat()
    request = {"timestamp": timestamp, "adaptive": True, "horizon_seconds": 30}
    assert client.post("/api/positions", json={**request, "satellite_ids": ids}).status_code == 422
    results = []
    for index in range(0, len(ids), 1000):
        subset = ids[index:index + 1000]
        selected = "25544" if "25544" in subset else None
        response = client.post("/api/positions", json={**request, "satellite_ids": subset, "selected_satellite_id": selected})
        assert response.status_code == 200
        results.append(response.json())
    assert all(result["revision"] == service.catalog.revision and not result["errors"] for result in results)
    assert sum(len(result["objects"]) for result in results) == len(ids)


def test_malformed_bundle_fails_with_source_context(data):
    (data / "gps.json").write_text('{"not": "OMM"}')
    with pytest.raises(ValueError, match="Invalid bundled OMM.*gps-ops"):
        open_service(data)
