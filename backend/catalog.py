import json
import os
import secrets
import sqlite3
import threading
from collections import OrderedDict
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx

from backend.orbits import OrbitCatalog
from backend.bundle import write_bundle
from backend.sources import catalog_revision, load_sources
from backend.providers import PROVIDERS, validate_omm_payload
from backend.classifications import Classification, ClassificationBundle, load_classifications, merge_classifications
from backend.catalog_index import CatalogIndex
from backend.updates import REFRESH_SECONDS, bundle_update_lock, claim_refresh
from backend.propagation import SnapshotWork, check_cancelled

DATA = Path(__file__).parent / "data"


def utcnow():
    return datetime.now(timezone.utc)


class CatalogService:
    def __init__(self, cache_path=None, data_path=None):
        self.data_path = Path(data_path or DATA)
        self.source_registry = load_sources(self.data_path / "sources.json")
        self.sources = {source.id: source for source in self.source_registry if source.enabled}
        self.path = Path(cache_path or os.getenv("ORBIT_CACHE_PATH", str(DATA.parent / ".cache" / "catalog.sqlite3")))
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.refresh_lock = threading.Lock()
        self.bundle_lock = threading.Lock()
        self.bundle_enabled = os.getenv("ORBIT_ALLOW_BUNDLE_UPDATE") == "1"
        self.bundle_token = secrets.token_urlsafe(32)
        self.bundle_updating = False
        self.bundle_error = None
        self.stop_event = threading.Event()
        self.thread = None
        self.offline = os.getenv("ORBIT_OFFLINE") == "1"
        self.update_mode = os.getenv("ORBIT_UPDATE_MODE", "manual")
        if self.update_mode not in {"manual", "auto"}:
            raise ValueError("ORBIT_UPDATE_MODE must be manual or auto")
        self.updating = False
        self.last_error = None
        self.custom = os.getenv("TLE_PATH")
        self.records = {}
        self.downloaded = {}
        self.origins = {}
        self.attempts = {}
        self.position_cache = OrderedDict()
        self.position_cache_bytes = 0
        self.snapshot_work = SnapshotWork()
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS snapshots (group_name TEXT, fetched_at TEXT, payload TEXT, PRIMARY KEY(group_name, fetched_at))")
            db.execute("CREATE TABLE IF NOT EXISTS attempts (group_name TEXT PRIMARY KEY, attempted_at TEXT)")
            db.execute("CREATE TABLE IF NOT EXISTS classification_assertions (dataset TEXT, satellite_id TEXT, payload TEXT, PRIMARY KEY(dataset, satellite_id))")
        self.index = CatalogIndex(self.connect)
        self.curated_classifications = load_classifications(self.data_path / "classifications.json")
        manifest = json.loads((self.data_path / "manifest.json").read_text())
        self.bundle_manifest = manifest
        prepared = {}
        for group, source in self.sources.items():
            bundle_path = self.data_path / source.bundle_file
            if not bundle_path.is_file() or bundle_path.is_symlink():
                raise ValueError(f"Enabled source '{group}' needs a regular bundled file: {bundle_path}. Supply initial OMM data before starting.")
            try:
                bundle_records = validate_omm_payload(json.loads(bundle_path.read_text()))
                prepared[group] = OrbitCatalog.from_omm({group: bundle_records}, "validation", "bundled_omm")
            except (ValueError, KeyError, TypeError, OverflowError) as error:
                raise ValueError(f"Invalid bundled OMM data for enabled source '{group}': {error}") from error
            provenance = manifest.get("providers", {}).get(group)
            if provenance and (provenance["provider"] != source.provider or provenance["group"] != source.group):
                raise ValueError(f"Bundled provenance does not match source '{group}'; supply matching initial data and manifest metadata")
            acquired = manifest.get("downloads", {}).get(group)
            if not acquired:
                raise ValueError(f"Missing acquisition date in manifest.json for enabled source '{group}'")
            date = datetime.fromisoformat(acquired.replace("Z", "+00:00"))
            if date.tzinfo is None:
                raise ValueError(f"Acquisition date for '{group}' must include a timezone")
            with self.connect() as db:
                row = db.execute("SELECT fetched_at, payload FROM snapshots WHERE group_name=? ORDER BY fetched_at DESC LIMIT 1", (source.cache_key,)).fetchone()
                attempt = db.execute("SELECT attempted_at FROM attempts WHERE group_name=?", (source.cache_key,)).fetchone()
            use_cache = row is not None and self.update_mode == "auto"
            self.records[group] = json.loads(row[1]) if use_cache else bundle_records
            if use_cache:
                prepared[group] = OrbitCatalog.from_omm(
                    {group: validate_omm_payload(self.records[group])}, "validation", f"{source.provider}_omm")
            self.downloaded[group] = row[0] if use_cache else acquired
            self.origins[group] = "cache" if use_cache else "bundled"
            self.attempts[group] = attempt[0] if attempt else self.downloaded[group]
        self.rebuild(prepared)

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=15)
        try:
            with db:
                yield db
        finally:
            db.close()

    def rebuild(self, prepared=None):
        if self.custom:
            self.catalog = OrbitCatalog(Path(self.custom))
        else:
            revision = catalog_revision(self.records, self.source_registry)
            metadata = {group: {"provider": source.provider, "source_id": group, "fetched_at": self.downloaded[group],
                            "source": "bundled_omm" if self.origins[group] == "bundled" else f"{source.provider}_omm"}
                    for group, source in self.sources.items()}
            self.catalog = (OrbitCatalog.from_catalogs(prepared, revision, "omm", metadata) if prepared is not None
                            else OrbitCatalog.from_omm(self.records, revision, "omm", metadata))
        assertions = list(self.curated_classifications)
        if not self.custom:
            with self.connect() as db:
                for source in self.sources.values():
                    assertions.extend(Classification.model_validate_json(row[0]) for row in db.execute(
                        "SELECT payload FROM classification_assertions WHERE dataset=? ORDER BY satellite_id", (source.cache_key,)))
        classifications, classification_revision = merge_classifications(assertions)
        memberships = {key: [] for key in self.catalog.satellites}
        if self.custom:
            memberships = {key: ["custom"] for key in memberships}
        else:
            for group, records in self.records.items():
                for record in records:
                    key = str(int(record["NORAD_CAT_ID"]))
                    if group not in memberships[key]:
                        memberships[key].append(group)
        self.index.replace(self.catalog.list_satellites(), memberships, classifications, self.catalog.revision, classification_revision)
        self.position_cache.clear()
        self.position_cache_bytes = 0

    def search(self, request, display=False):
        with self.lock:
            result = self.index.search(request, self.catalog.revision, request.budget if display else request.limit,
                                       None if display else request.cursor, request.catalog_revision)
            if display:
                result.update(displayed=len(result["satellites"]), truncated=result["matching"] > len(result["satellites"]))
                result.pop("next_cursor")
            return result

    def satellite(self, satellite_id):
        with self.lock:
            return {"revision": self.catalog.revision, "catalog_revision": self.index.revision,
                    "satellite": self.index.get(satellite_id)}

    def positions(self, args, cancelled=None):
        check_cancelled(cancelled)
        with self.lock:
            current = self.catalog
            key = (current.revision, json.dumps(args, sort_keys=True, default=str))
            if key in self.position_cache:
                self.position_cache.move_to_end(key)
                return self.position_cache[key][0]
        result = current.snapshots(**args, cancelled=cancelled)
        check_cancelled(cancelled)
        size = len(json.dumps(result))
        with self.lock:
            check_cancelled(cancelled)
            if current is self.catalog and size <= 32 * 1024 * 1024 and key not in self.position_cache:
                self.position_cache[key] = (result, size)
                self.position_cache_bytes += size
                while len(self.position_cache) > 16 or self.position_cache_bytes > 32 * 1024 * 1024:
                    self.position_cache_bytes -= self.position_cache.popitem(last=False)[1][1]
        return result

    def status(self):
        with self.lock:
            groups = [{**source.model_dump(), "fetched_at": self.downloaded[group],
                       "origin": self.origins[group]} for group, source in self.sources.items()]
            if self.custom:
                groups = [{"id": "custom", "name": "Local TLE file", "color": "#a8c5ed", "origin": "local",
                           "fetched_at": datetime.fromtimestamp(Path(self.custom).stat().st_mtime, timezone.utc).isoformat()}]
            return {
                "mode": "custom" if self.custom else "snapshot" if all(v == "bundled" for v in self.origins.values()) else "cached",
                "offline": self.offline, "updating": self.updating,
                "update_mode": self.update_mode,
                "last_error": self.last_error, "revision": self.catalog.revision,
                "catalog_revision": self.index.revision,
                "count": len(self.catalog.satellites),
                "recommended_time": self.catalog.recommended_time().isoformat(),
                "server_time": utcnow().isoformat(),
                "groups": groups,
                "sources": [source.model_dump() for source in self.source_registry],
                "next_refresh_utc": None if self.custom or self.offline or self.update_mode == "manual" else min(
                    datetime.fromisoformat(value.replace("Z", "+00:00")) + timedelta(seconds=REFRESH_SECONDS)
                    for value in self.attempts.values()).isoformat(),
                "assistant_enabled": bool(os.getenv("OPENAI_MODEL") and os.getenv("OPENAI_API_KEY")),
                "bundle": {"enabled": self.bundle_enabled and not bool(self.custom),
                           "token": self.bundle_token if self.bundle_enabled and not self.custom else None,
                           "updating": self.bundle_updating, "last_error": self.bundle_error,
                           "updated_at": self.bundle_manifest.get("updated_at"),
                           "downloaded_at": self.bundle_manifest["downloaded_at"],
                           "downloads": self.bundle_manifest.get("downloads", {}),
                           "revision": self.bundle_manifest.get("revision")},
            }

    def begin_bundle_update(self):
        if not self.bundle_enabled or self.custom:
            raise PermissionError("Bundled updates are disabled or a custom TLE catalog is active")
        if not self.bundle_lock.acquire(blocking=False):
            raise RuntimeError("A bundled update is already running")
        with self.lock:
            self.bundle_updating = True
            self.bundle_error = None

    def update_bundle(self):
        try:
            with bundle_update_lock(self.data_path):
                if json.loads((self.data_path / "manifest.json").read_text()) != self.bundle_manifest:
                    raise RuntimeError("Bundled data changed on disk. Restart the backend before saving again.")
                self.refresh(bundle_update=True)
        except (OSError, ValueError, KeyError, TypeError, RuntimeError) as error:
            with self.lock:
                self.bundle_error = ("Bundle files could not be written. Check repository permissions."
                                     if isinstance(error, OSError) else str(error))
        finally:
            with self.lock:
                self.bundle_updating = False
            self.bundle_lock.release()

    def refresh(self, *, bundle_update=False):
        if self.custom or ((self.offline or self.update_mode == "manual") and not bundle_update):
            return
        if not self.refresh_lock.acquire(blocking=False):
            if bundle_update:
                raise RuntimeError("Catalog refresh is already running. Retry when it finishes.")
            return
        try:
            with self.lock:
                self.updating = True
            errors = []
            attempted = False
            for group in (() if self.offline or self.update_mode == "manual" else self.sources):
                source = self.sources[group]
                now = utcnow()
                with self.connect() as db:
                    claimed, attempt = claim_refresh(db, source.cache_key, self.attempts[group], now)
                self.attempts[group] = attempt
                if not claimed:
                    continue
                attempted = True
                try:
                    records = validate_omm_payload(PROVIDERS[source.provider].fetch(source))
                    OrbitCatalog.from_omm({group: records}, "validation", f"{source.provider}_omm")
                    classify = getattr(PROVIDERS[source.provider], "classifications", None)
                    assertions = ClassificationBundle(version=1, records=classify(source)).records if classify else None
                    if assertions is not None and len({row.satellite_id for row in assertions}) != len(assertions):
                        raise ValueError("A provider may supply one classification assertion per satellite")
                    with self.connect() as db:
                        if assertions is not None:
                            db.execute("DELETE FROM classification_assertions WHERE dataset=?", (source.cache_key,))
                            db.executemany("INSERT INTO classification_assertions VALUES (?, ?, ?)",
                                           [(source.cache_key, row.satellite_id, row.model_dump_json()) for row in assertions])
                        db.execute("INSERT OR REPLACE INTO snapshots VALUES (?, ?, ?)", (source.cache_key, attempt, json.dumps(records)))
                        db.execute("DELETE FROM snapshots WHERE group_name=? AND fetched_at NOT IN (SELECT fetched_at FROM snapshots WHERE group_name=? ORDER BY fetched_at DESC LIMIT 3)", (source.cache_key, source.cache_key))
                    with self.lock:
                        self.records[group] = records
                        self.downloaded[group] = attempt
                        self.origins[group] = "cache"
                        self.rebuild()
                except (httpx.HTTPError, ValueError, KeyError, TypeError) as error:
                    errors.append(f"{source.name}: {type(error).__name__}")
            with self.lock:
                if attempted:
                    self.last_error = "; ".join(errors) if errors else None
                if bundle_update:
                    if not self.offline and self.last_error:
                        raise RuntimeError("Upstream refresh failed. Bundled files were not changed.")
                    self.bundle_manifest = write_bundle(self.data_path, self.records, self.downloaded, utcnow(), self.source_registry)
        finally:
            with self.lock:
                self.updating = False
            self.refresh_lock.release()

    def start(self):
        if self.offline or self.custom or self.update_mode == "manual":
            return
        def run():
            while not self.stop_event.is_set():
                self.refresh()
                self.stop_event.wait(60)
        self.thread = threading.Thread(target=run, daemon=True, name="catalog-ingestion")
        self.thread.start()

    def stop(self):
        self.stop_event.set()
        self.snapshot_work.close()
        if self.thread:
            self.thread.join(timeout=1)
