import hashlib
import json
import shutil
import sqlite3
from datetime import datetime, timezone

import httpx
import pytest

from backend import bundle, data_update
from backend.catalog import CatalogService, DATA
from backend.updates import bundle_update_lock


@pytest.fixture
def setup(tmp_path, monkeypatch):
    directory = tmp_path / "data"
    directory.mkdir()
    for path in DATA.glob("*.json"):
        shutil.copy2(path, directory / path.name)
    registry_path = directory / "sources.json"
    registry = json.loads(registry_path.read_text())
    for source in registry["sources"]:
        source["enabled"] = source["id"] in {"stations", "visual", "gps-ops"}
    registry_path.write_text(json.dumps(registry))
    for key in ["ORBIT_OFFLINE", "ORBIT_UPDATE_MODE", "TLE_PATH"]:
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("ORBIT_CACHE_PATH", str(tmp_path / "cache.sqlite3"))
    monkeypatch.setattr(data_update, "utcnow", lambda: datetime(2030, 1, 1, tzinfo=timezone.utc))
    calls = []
    original = {source.id: json.loads((directory / source.bundle_file).read_text()) for source in data_update.load_sources(directory / "sources.json")}

    class Provider:
        def fetch(self, source):
            calls.append(source.id)
            return [dict(row, OBJECT_NAME=row["OBJECT_NAME"] + " updated") for row in original.get(source.id, original["stations"])]

    monkeypatch.setitem(data_update.PROVIDERS, "celestrak", Provider())
    return directory, calls


def contents(directory):
    return {path.name: path.read_bytes() for path in directory.glob("*.json")}


def test_one_source_update_leaves_other_files_and_dates_unchanged(setup):
    directory, calls = setup
    before = contents(directory)
    result = data_update.update_sources(directory, ["stations"])
    assert calls == ["stations"] and result["restart_required"]
    assert (directory / "stations.json").read_bytes() != before["stations.json"]
    for name in set(before) - {"stations.json", "manifest.json"}:
        assert (directory / name).read_bytes() == before[name]
    manifest = json.loads((directory / "manifest.json").read_text())
    old_manifest = json.loads(before["manifest.json"])
    assert manifest["downloads"]["visual"] == old_manifest["downloads"]["visual"]
    for name, checksum in manifest["checksums"].items():
        assert hashlib.sha256((directory / name).read_bytes()).hexdigest() == checksum
    service = CatalogService(directory.parent / "cache.sqlite3", directory)
    assert service.catalog.revision == manifest["revision"] and service.update_mode == "manual"
    assert all(origin == "bundled" for origin in service.origins.values())
    assert not (directory / ".bundle-update.lock").exists()


def test_all_updates_only_enabled_sources_and_reuses_cooldown(setup):
    directory, calls = setup
    first = data_update.update_sources(directory)
    assert calls == ["stations", "visual", "gps-ops"]
    assert all(row["status"] == "downloaded" for row in first["sources"])
    dates = json.loads((directory / "manifest.json").read_text())["downloads"]
    second = data_update.update_sources(directory)
    assert len(calls) == 3 and all("cooldown" in row["status"] for row in second["sources"])
    assert json.loads((directory / "manifest.json").read_text())["downloads"] == dates


def test_list_and_validate_disabled_starters_are_read_only(setup, capsys):
    directory, calls = setup
    before = contents(directory)
    assert data_update.main(["--data-dir", str(directory), "--list"]) == 0
    listed = json.loads(capsys.readouterr().out)["sources"]
    assert {row["id"] for row in listed if not row["enabled"]} >= {"weather", "galileo", "science"}
    assert all(row["bundled"] for row in listed)
    assert data_update.main(["--data-dir", str(directory), "--source", "weather", "--validate-only"]) == 0
    assert not json.loads(capsys.readouterr().out)["files_changed"]
    assert not calls and contents(directory) == before
    assert not (directory.parent / "cache.sqlite3").exists()


@pytest.mark.parametrize("source", ["weather", "not-a-source"])
def test_disabled_and_unknown_updates_are_rejected(setup, source):
    directory, calls = setup
    before = contents(directory)
    with pytest.raises(ValueError, match="disabled|Unknown source"):
        data_update.update_sources(directory, [source])
    assert not calls and contents(directory) == before


@pytest.mark.parametrize("variable", ["ORBIT_OFFLINE", "TLE_PATH"])
def test_offline_or_custom_mode_cannot_download(setup, monkeypatch, variable):
    directory, calls = setup
    monkeypatch.setenv(variable, "1")
    with pytest.raises(ValueError):
        data_update.update_sources(directory, ["stations"])
    data_update.validate_sources(directory)
    assert not calls


def test_partial_failure_preserves_bundle_and_reserves_failed_cooldown(setup, monkeypatch):
    directory, calls = setup
    before = contents(directory)
    provider = data_update.PROVIDERS["celestrak"]
    fetch = provider.fetch

    def fail(source):
        if source.id == "visual":
            calls.append(source.id)
            raise httpx.ConnectError("fixture network failure")
        return fetch(source)

    monkeypatch.setattr(provider, "fetch", fail)
    with pytest.raises(httpx.ConnectError):
        data_update.update_sources(directory, ["stations", "visual"])
    assert contents(directory) == before
    assert not (directory / ".bundle-update.lock").exists()
    result = data_update.update_sources(directory, ["stations", "visual"])
    assert calls == ["stations", "visual"]
    assert all("cooldown" in row["status"] for row in result["sources"])


@pytest.mark.parametrize("damage", ["duplicates", "bad_eccentricity", "nan", "not_an_array"])
def test_invalid_download_never_replaces_files(setup, monkeypatch, damage):
    directory, _ = setup
    before = contents(directory)
    rows = json.loads((directory / "stations.json").read_text())
    if damage == "duplicates":
        rows.append(rows[0])
    elif damage == "bad_eccentricity":
        rows[0]["ECCENTRICITY"] = 1.5
    elif damage == "nan":
        rows[0]["MEAN_MOTION"] = float("nan")
    else:
        rows = {"error": "provider returned an object"}
    monkeypatch.setattr(data_update.PROVIDERS["celestrak"], "fetch", lambda source: rows)
    with pytest.raises((ValueError, TypeError)):
        data_update.update_sources(directory, ["stations"])
    assert contents(directory) == before


def add_missing_source(directory):
    registry = json.loads((directory / "sources.json").read_text())
    registry["sources"].append({"id": "new", "name": "New test source", "provider": "celestrak", "group": "new",
                                "color": "#abcdef", "bundle_file": "new.json", "enabled": True})
    (directory / "sources.json").write_text(json.dumps(registry))


def test_new_enabled_source_can_bootstrap_without_starting_server(setup):
    directory, calls = setup
    add_missing_source(directory)
    data_update.update_sources(directory, ["new"])
    assert calls == ["new"] and (directory / "new.json").is_file()
    assert json.loads((directory / "manifest.json").read_text())["providers"]["new"]["group"] == "new"


def test_bootstrap_write_failure_removes_new_file_and_restores_manifest(setup, monkeypatch):
    directory, _ = setup
    add_missing_source(directory)
    before = contents(directory)
    replace = bundle.os.replace
    count = 0

    def fail_second(source, target):
        nonlocal count
        count += 1
        if count == 2:
            raise PermissionError("fixture unwritable manifest")
        return replace(source, target)

    monkeypatch.setattr(bundle.os, "replace", fail_second)
    with pytest.raises(PermissionError):
        data_update.update_sources(directory, ["new"])
    assert contents(directory) == before and not (directory / "new.json").exists()
    assert not list(directory.glob(".bundle-*"))


def test_manual_default_ignores_cache_and_never_starts_ingestion(setup, monkeypatch):
    directory, calls = setup
    data_update.update_sources(directory, ["stations"])
    calls.clear()
    cache = directory.parent / "cache.sqlite3"
    with sqlite3.connect(cache) as db:
        rows = json.loads((directory / "stations.json").read_text())
        rows[0]["OBJECT_NAME"] = "Cached-only test name"
        db.execute("UPDATE snapshots SET payload=? WHERE group_name='stations'", (json.dumps(rows),))
    service = CatalogService(cache, directory)
    assert service.records["stations"][0]["OBJECT_NAME"] != "Cached-only test name"
    assert service.status()["update_mode"] == "manual" and service.status()["next_refresh_utc"] is None
    service.start(); service.refresh()
    assert service.thread is None and not calls
    service.bundle_enabled = True
    service.begin_bundle_update(); service.update_bundle()
    assert service.bundle_error is None and not calls
    service.stop()


def test_automatic_refresh_honors_cli_reservation(setup, monkeypatch):
    directory, calls = setup
    monkeypatch.setenv("ORBIT_UPDATE_MODE", "auto")
    service = CatalogService(directory.parent / "cache.sqlite3", directory)
    data_update.update_sources(directory, ["stations"])
    monkeypatch.setattr("backend.catalog.utcnow", data_update.utcnow)
    for group in ["visual", "gps-ops"]:
        service.attempts[group] = data_update.utcnow().isoformat()
    service.refresh()
    assert calls == ["stations"]


def test_file_lock_prevents_two_jobs_and_stale_server_cannot_overwrite_cli(setup):
    directory, calls = setup
    with bundle_update_lock(directory):
        with pytest.raises(RuntimeError, match="already running"):
            data_update.update_sources(directory, ["stations"])
    assert not calls
    service = CatalogService(directory.parent / "cache.sqlite3", directory)
    service.bundle_enabled = True
    data_update.update_sources(directory, ["stations"])
    before = contents(directory)
    service.begin_bundle_update(); service.update_bundle()
    assert "changed on disk" in service.bundle_error and contents(directory) == before


def test_invalid_update_mode_and_manifest_fail_clearly(setup, monkeypatch, capsys):
    directory, _ = setup
    monkeypatch.setenv("ORBIT_UPDATE_MODE", "typo")
    with pytest.raises(ValueError, match="manual or auto"):
        CatalogService(directory.parent / "cache.sqlite3", directory)
    (directory / "manifest.json").write_text("[]")
    assert data_update.main(["--data-dir", str(directory), "--validate-only"]) == 1
    assert "Manifest needs" in capsys.readouterr().err


def test_validation_rejects_changed_bytes_with_stale_checksum(setup):
    directory, calls = setup
    path = directory / "weather.json"
    path.write_text(path.read_text() + "\n")
    with pytest.raises(ValueError, match="Checksum mismatch"):
        data_update.validate_sources(directory, ["weather"])
    assert not calls
