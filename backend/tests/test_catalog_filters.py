import base64
import json
import shutil
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from backend import main
from backend.catalog import CatalogService, DATA
from backend.catalog_index import CatalogChanged, CatalogIndex
from backend.classifications import Classification, merge_classifications
from backend.models import CatalogQuery, DisplayQuery


@pytest.fixture
def service(tmp_path, monkeypatch):
    monkeypatch.setenv("ORBIT_UPDATE_MODE", "auto")
    monkeypatch.setenv("ORBIT_OFFLINE", "1")
    monkeypatch.delenv("TLE_PATH", raising=False)
    data = tmp_path / "data"
    data.mkdir()
    for name in ["sources.json", "manifest.json", "stations.json", "visual.json", "gps.json", "classifications.json"]:
        shutil.copy2(DATA / name, data / name)
    registry_path = data / "sources.json"
    registry = json.loads(registry_path.read_text())
    registry["sources"] = [source for source in registry["sources"]
                           if source["id"] in {"stations", "visual", "gps-ops"}]
    registry_path.write_text(json.dumps(registry))
    return CatalogService(tmp_path / "cache.sqlite3", data)


def test_classification_unknown_multi_purpose_and_source_memberships(service):
    payloads = service.search(CatalogQuery(object_types=["payload"]))
    assert {row["satellite_id"] for row in payloads["satellites"]} == {"25544", "20580"}
    station = service.satellite("25544")["satellite"]
    assert set(station["purposes"]) == {"science", "crewed_station"}
    assert "stations" in station["source_ids"] and "visual" in station["source_ids"]
    result = service.search(CatalogQuery(sources=["visual"], query="25544"))
    assert result["matching"] == 1, "Filter all memberships, not just canonical group"
    unknown = service.search(CatalogQuery(object_types=["unknown"]))
    assert unknown["matching"] == len(service.catalog.satellites) - 2
    assert all(not row["classification_sources"] for row in unknown["satellites"])
    assert service.search(CatalogQuery(purposes=["unknown"]))["matching"] == unknown["matching"]


def test_and_between_categories_or_within_categories(service):
    assert service.search(CatalogQuery(purposes=["science", "navigation"]))["matching"] == 2
    assert service.search(CatalogQuery(object_types=["unknown"], purposes=["science"]))["matching"] == 0
    assert service.search(CatalogQuery(purposes=["crewed_station"], sources=["visual", "stations"]))["matching"] == 1
    assert service.search(CatalogQuery(purposes=["science", "unknown"]))["matching"] == len(service.catalog.satellites)
    assert service.search(CatalogQuery(ids=[]))["matching"] == 0
    assert service.search(CatalogQuery(ids=["25544", "missing"]))["matching"] == 1
    assert service.search(CatalogQuery(query="%"))["matching"] == 0, "Search treats SQL wildcard characters literally"


def test_ranges_and_absolute_age(service):
    timestamp = service.catalog.recommended_time()
    q = CatalogQuery(as_of=timestamp, max_age_days=0)
    assert service.search(q)["matching"] == 0
    q = CatalogQuery(as_of=timestamp, max_age_days=7, inclination_min=0, inclination_max=180, period_min=0, period_max=100000)
    expected = sum(abs(float(service.catalog.timestamp(timestamp) - satellite.epoch)) <= 7 for satellite in service.catalog.satellites.values())
    assert service.search(q)["matching"] == expected
    far_future = timestamp + timedelta(days=365)
    assert service.search(CatalogQuery(as_of=far_future, max_age_days=7))["matching"] == 0
    far_past = timestamp - timedelta(days=365)
    assert service.search(CatalogQuery(as_of=far_past, max_age_days=7))["matching"] == 0
    with pytest.raises(ValueError, match="Minimum"):
        CatalogQuery(inclination_min=90, inclination_max=10)


def test_revision_bound_pagination_and_stable_sort(service):
    first = service.search(CatalogQuery(limit=7, sort="norad"))
    all_ids, cursor = [], None
    while True:
        result = service.search(CatalogQuery(limit=7, sort="norad", cursor=cursor))
        all_ids.extend(row["satellite_id"] for row in result["satellites"])
        cursor = result["next_cursor"]
        if not cursor:
            break
    assert len(all_ids) == len(set(all_ids)) == first["total"]
    assert list(map(int, all_ids)) == sorted(map(int, all_ids))
    with pytest.raises(CatalogChanged):
        service.search(CatalogQuery(limit=7, sort="name", cursor=first["next_cursor"]))
    with pytest.raises(CatalogChanged):
        service.search(CatalogQuery(catalog_revision="stale"))
    with pytest.raises(ValueError):
        service.search(CatalogQuery(cursor="!not-json!"))
    malformed = base64.urlsafe_b64encode(json.dumps({"offset": 3}).encode()).decode()
    with pytest.raises(ValueError):
        service.search(CatalogQuery(cursor=malformed))


def test_classification_revision_does_not_change_orbits_or_disappear_on_rebuild(service):
    orbital_revision, query_revision = service.catalog.revision, service.index.revision
    first = service.search(CatalogQuery(limit=1))
    extra = Classification(satellite_id="25544", object_type="debris", purposes=[],
        source={"name": "Conflicting test assertion", "url": "https://example.org/evidence"}, classified_at="2026-10-12")
    service.curated_classifications.append(extra)
    service.rebuild()
    assert service.catalog.revision == orbital_revision
    assert service.index.revision != query_revision
    result = service.satellite("25544")["satellite"]
    assert result["classification_conflict"] and result["object_type"] == "unknown"
    assert "science" in result["purposes"]
    with pytest.raises(CatalogChanged):
        service.search(CatalogQuery(cursor=first["next_cursor"]))
    service.rebuild()
    assert service.satellite("25544")["satellite"]["classification_conflict"]


def test_display_budget_is_independent_of_page_and_selection(service):
    page = service.search(CatalogQuery(limit=1, object_types=["unknown"]))
    display = service.search(DisplayQuery(budget=100, object_types=["unknown"]), True)
    assert len(page["satellites"]) == 1
    assert display["matching"] == page["matching"]
    assert display["displayed"] == 100 and display["truncated"]
    assert "next_cursor" not in display
    assert service.satellite("25544")["satellite"]["object_type"] == "payload", "Selected object remains inspectable outside filters"


def test_api_bounds_and_query_revision(service, monkeypatch):
    monkeypatch.setattr(main, "service", lambda: service)
    client = TestClient(main.app)
    result = client.post("/api/catalog/search", json={"purposes": ["science"], "limit": 1})
    assert result.status_code == 200 and result.json()["matching"] == 2
    assert client.post("/api/catalog/search", json={"catalog_revision": "old"}).status_code == 409
    for request in [{"object_types": ["made_up"]}, {"purposes": ["made_up"]}, {"limit": 501}, {"period_min": -1}, {"as_of": "2026-10-12T00:00:00"}]:
        assert client.post("/api/catalog/search", json=request).status_code == 422
    assert client.post("/api/catalog/display", json={"budget": 10001}).status_code == 422
    assert client.get("/api/catalog/25544").json()["satellite"]["classification_sources"]


def test_reusable_bounded_position_cache(service, monkeypatch):
    catalog = service.catalog
    calls = []
    original = catalog.snapshots
    def snapshots(**args):
        calls.append(args)
        return original(**args)
    monkeypatch.setattr(catalog, "snapshots", snapshots)
    args = {"timestamp": catalog.recommended_time(), "satellite_ids": ["25544"], "adaptive": True, "selected_satellite_id": "25544"}
    assert service.positions(args) == service.positions(args)
    assert len(calls) == 1
    for index in range(20):
        service.positions({**args, "timestamp": args["timestamp"] + timedelta(seconds=index)})
    assert len(service.position_cache) <= 16
    assert service.position_cache_bytes <= 32 * 1024 * 1024


def test_large_index_pages_and_budget_without_loading_whole_catalog(service):
    rows = [{"satellite_id": str(100000 + index), "name": f"Fixture {index:05d}", "group": "fixture", "element_epoch": "2026-10-12T00:00:00Z",
             "inclination_deg": 50.0, "period_minutes": 95.0} for index in range(10000)]
    index = CatalogIndex(service.connect)
    index.replace(rows, {row["satellite_id"]: ["fixture"] for row in rows}, {}, "large", "unknown")
    page = index.search(CatalogQuery(limit=200), "large", 200)
    assert page["matching"] == 10000 and len(page["satellites"]) == 200
    subset = index.search(CatalogQuery(query="Fixture 099", object_types=["unknown"]), "large", 200)
    assert subset["matching"] == 100
    display = index.search(DisplayQuery(budget=1000), "large", 1000)
    assert len(display["satellites"]) == 1000


def test_provider_classifications_persist_separately_from_element_refresh(service, monkeypatch):
    from backend.providers import PROVIDERS
    provider = PROVIDERS["celestrak"]
    future = max(datetime.fromisoformat(value.replace("Z", "+00:00")) for value in service.downloaded.values()) + timedelta(hours=3)
    monkeypatch.setattr("backend.catalog.utcnow", lambda: future)
    monkeypatch.setattr(provider, "fetch", lambda source: service.records[source.id])
    assertion = {"satellite_id": "25544", "object_type": "rocket_body", "purposes": [],
                 "source": {"name": "Synthetic conflict", "url": "https://example.org/classification"}, "classified_at": "2026-10-12"}
    monkeypatch.setattr(provider, "classifications", lambda source: [assertion] if source.id == "stations" else [], raising=False)
    service.offline = False
    service.refresh()
    assert service.last_error is None
    assert service.satellite("25544")["satellite"]["classification_conflict"]
    restored = CatalogService(service.path, service.data_path)
    assert restored.satellite("25544")["satellite"]["classification_conflict"]
    monkeypatch.delattr(provider, "classifications")
    monkeypatch.setattr("backend.catalog.utcnow", lambda: future + timedelta(hours=3))
    service.refresh()
    assert service.satellite("25544")["satellite"]["classification_conflict"], "Orbital refresh must not erase classifications"
