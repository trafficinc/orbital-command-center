import asyncio
import json
import shutil
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from backend import main
from backend.catalog import CatalogService, DATA
from backend.orbits import OrbitCatalog
from backend.propagation import PropagationBusy, PropagationCancelled, SnapshotWork, check_cancelled


@pytest.fixture
def data(tmp_path, monkeypatch):
    monkeypatch.setenv("ORBIT_OFFLINE", "1")
    monkeypatch.setenv("ORBIT_UPDATE_MODE", "manual")
    monkeypatch.delenv("TLE_PATH", raising=False)
    directory = tmp_path / "data"
    directory.mkdir()
    for name in ("sources.json", "manifest.json", "stations.json", "visual.json", "gps.json", "classifications.json"):
        shutil.copy2(DATA / name, directory / name)
    registry = json.loads((directory / "sources.json").read_text())
    registry["sources"] = [source for source in registry["sources"] if source["id"] in {"stations", "visual", "gps-ops"}]
    (directory / "sources.json").write_text(json.dumps(registry))
    return directory


def test_startup_reuses_validated_models_and_preserves_metadata(data, monkeypatch):
    calls = []
    original = OrbitCatalog.from_omm

    def parse(records, *args, **kwargs):
        partial = original(records, *args, **kwargs)
        calls.append(partial)
        return partial

    monkeypatch.setattr(OrbitCatalog, "from_omm", parse)
    service = CatalogService(data.parent / "cache.sqlite3", data)
    assert len(calls) == 3, "Each bundled group is parsed once, including overlapping records"
    assert service.catalog.get("25544") is calls[0].get("25544")
    assert service.catalog.groups["25544"] == "stations"
    reading = service.catalog.position("25544", service.catalog.recommended_time())
    assert reading["source_id"] == "stations" and reading["source"] == "bundled_omm"
    assert reading["fetched_at"] == service.downloaded["stations"]
    service.stop()


def test_startup_still_validates_later_overlapping_records(data):
    records = json.loads((data / "visual.json").read_text())
    next(row for row in records if row["NORAD_CAT_ID"] == 25544)["EPOCH"] = "bad epoch"
    (data / "visual.json").write_text(json.dumps(records))
    with pytest.raises(ValueError, match="Invalid bundled OMM"):
        CatalogService(data.parent / "cache.sqlite3", data)


async def connected():
    return False


def test_bulk_worker_bounds_running_and_queued_work():
    async def scenario():
        work = SnapshotWork()
        release, started = threading.Event(), threading.Event()
        running = peak = 0

        def operation(cancelled):
            nonlocal running, peak
            running += 1
            peak = max(peak, running)
            started.set()
            try:
                while not release.wait(0.001):
                    check_cancelled(cancelled)
                return "sampled"
            finally:
                running -= 1

        jobs = [asyncio.create_task(work.run(operation, connected)) for _ in range(4)]
        try:
            assert await asyncio.to_thread(started.wait, 2)
            with pytest.raises(PropagationBusy):
                await work.run(operation, connected)
            release.set()
            assert await asyncio.gather(*jobs) == ["sampled"] * 4
            assert peak == 1
        finally:
            release.set()
            await asyncio.gather(*jobs, return_exceptions=True)
            work.close()
    asyncio.run(scenario())


@pytest.mark.parametrize("disconnect", [True, False])
def test_obsolete_work_stops_and_releases_capacity(disconnect):
    async def scenario():
        work = SnapshotWork()
        started, stopped, gone = threading.Event(), threading.Event(), threading.Event()

        async def disconnected():
            return gone.is_set()

        def operation(cancelled):
            started.set()
            try:
                while not cancelled.wait(0.001):
                    pass
                check_cancelled(cancelled)
            finally:
                stopped.set()

        job = asyncio.create_task(work.run(operation, disconnected))
        try:
            assert await asyncio.to_thread(started.wait, 2)
            if disconnect:
                gone.set()
                with pytest.raises(PropagationCancelled):
                    await job
            else:
                job.cancel()
                with pytest.raises(asyncio.CancelledError):
                    await job
            assert await asyncio.to_thread(stopped.wait, 2)
            assert await work.run(lambda _: "new request", connected) == "new request"
        finally:
            work.close()
    asyncio.run(scenario())


def test_cancelled_sampling_never_publishes_partial_cache(data, monkeypatch):
    service = CatalogService(data.parent / "cache.sqlite3", data)
    cancelled = threading.Event()
    original = service.catalog.snapshots

    def snapshots(**args):
        result = original(**args)
        cancelled.set()
        return result

    monkeypatch.setattr(service.catalog, "snapshots", snapshots)
    with pytest.raises(PropagationCancelled):
        service.positions({"timestamp": service.catalog.recommended_time(), "satellite_ids": ["25544"]}, cancelled)
    assert not service.position_cache and service.position_cache_bytes == 0
    service.stop()


def test_queued_cancellation_and_worker_errors_do_not_leak_slots():
    async def scenario():
        work = SnapshotWork()
        release, started = threading.Event(), threading.Event()
        calls = []

        def blocked(cancelled):
            started.set()
            while not release.wait(0.001):
                check_cancelled(cancelled)
            return "first"

        first = asyncio.create_task(work.run(blocked, connected))
        try:
            assert await asyncio.to_thread(started.wait, 2)
            queued = asyncio.create_task(work.run(lambda _: calls.append("obsolete"), connected))
            await asyncio.sleep(0)
            queued.cancel()
            with pytest.raises(asyncio.CancelledError):
                await queued
            release.set()
            assert await first == "first"
            assert not calls
            for _ in range(6):
                with pytest.raises(ValueError, match="worker error"):
                    await work.run(lambda _: (_ for _ in ()).throw(ValueError("worker error")), connected)
            assert await work.run(lambda _: "recovered", connected) == "recovered"
        finally:
            release.set()
            await asyncio.gather(first, return_exceptions=True)
            work.close()
        with pytest.raises(PropagationBusy, match="stopping"):
            await work.run(lambda _: None, connected)
    asyncio.run(scenario())


@pytest.mark.parametrize("adaptive", [True, False])
def test_sampling_checks_cancellation_between_objects(adaptive, monkeypatch):
    catalog = OrbitCatalog(DATA / "demo.tle")
    cancelled = threading.Event()
    original = catalog.get
    calls = []

    def get(key):
        calls.append(key)
        cancelled.set()
        return original(key)

    monkeypatch.setattr(catalog, "get", get)
    with pytest.raises(PropagationCancelled):
        catalog.snapshots(catalog.recommended_time(), satellite_ids=["25544", "missing"], adaptive=adaptive, cancelled=cancelled)
    assert calls == ["25544"]


def test_inspector_search_and_forecast_do_not_wait_for_bulk_queue(data, monkeypatch):
    service = CatalogService(data.parent / "cache.sqlite3", data)
    monkeypatch.setattr(main, "service", lambda: service)
    release, started = threading.Event(), threading.Event()

    def blocked(args, cancelled=None):
        started.set()
        assert release.wait(5)
        return {"objects": []}

    monkeypatch.setattr(service, "positions", blocked)
    with TestClient(main.app) as client, ThreadPoolExecutor(max_workers=1) as executor:
        timestamp = service.catalog.recommended_time().isoformat()
        job = executor.submit(client.post, "/api/positions", json={"timestamp": timestamp, "satellite_ids": ["25544"]})
        try:
            assert started.wait(2)
            assert client.get("/api/satellites/25544/position", params={"timestamp": timestamp}).status_code == 200
            assert client.post("/api/catalog/search", json={"limit": 10}).status_code == 200
            assert client.post("/api/passes", json={"satellite_id": "25544", "lat": 40, "lon": -74,
                               "start": timestamp, "hours": 1, "min_elevation_deg": 10}).status_code == 200
            assert not job.done()
        finally:
            release.set()
        assert job.result().status_code == 200


def test_overloaded_api_returns_retryable_status(data, monkeypatch):
    service = CatalogService(data.parent / "cache.sqlite3", data)
    monkeypatch.setattr(main, "service", lambda: service)

    async def busy(*_):
        raise PropagationBusy("Sampling busy")

    monkeypatch.setattr(service.snapshot_work, "run", busy)
    with TestClient(main.app) as client:
        result = client.post("/api/positions", json={"timestamp": service.catalog.recommended_time().isoformat()})
        assert result.status_code == 503 and result.headers["retry-after"] == "1"
        assert result.json()["detail"] == "Sampling busy"
