import hashlib
import json
import os
import secrets
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx

from backend.orbits import OrbitCatalog
from backend.bundle import BUNDLE_FILES, write_bundle

GROUPS = {"stations": "Space stations", "visual": "Bright objects", "gps-ops": "GPS constellation"}
DATA = Path(__file__).parent / "data"
REFRESH_SECONDS = 7200


def utcnow():
    return datetime.now(timezone.utc)


class CatalogService:
    def __init__(self, cache_path=None, data_path=None):
        self.data_path = Path(data_path or DATA)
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
        self.updating = False
        self.last_error = None
        self.custom = os.getenv("TLE_PATH")
        self.records = {}
        self.downloaded = {}
        self.origins = {}
        self.attempts = {}
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS snapshots (group_name TEXT, fetched_at TEXT, payload TEXT, PRIMARY KEY(group_name, fetched_at))")
            db.execute("CREATE TABLE IF NOT EXISTS attempts (group_name TEXT PRIMARY KEY, attempted_at TEXT)")
        manifest = json.loads((self.data_path / "manifest.json").read_text())
        self.bundle_manifest = manifest
        for group in GROUPS:
            with self.connect() as db:
                row = db.execute("SELECT fetched_at, payload FROM snapshots WHERE group_name=? ORDER BY fetched_at DESC LIMIT 1", (group,)).fetchone()
                attempt = db.execute("SELECT attempted_at FROM attempts WHERE group_name=?", (group,)).fetchone()
            self.records[group] = json.loads(row[1]) if row else json.loads((self.data_path / BUNDLE_FILES[group]).read_text())
            self.downloaded[group] = row[0] if row else manifest.get("downloads", {}).get(group, manifest["downloaded_at"])
            self.origins[group] = "cache" if row else "bundled"
            self.attempts[group] = attempt[0] if attempt else self.downloaded[group]
        self.rebuild()

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=15)
        try:
            with db:
                yield db
        finally:
            db.close()

    def rebuild(self):
        if self.custom:
            self.catalog = OrbitCatalog(Path(self.custom))
            return
        revision = hashlib.sha256(json.dumps(self.records, sort_keys=True).encode()).hexdigest()[:16]
        source = "bundled_omm" if all(value == "bundled" for value in self.origins.values()) else "celestrak_omm"
        self.catalog = OrbitCatalog.from_omm(self.records, revision, source)

    def status(self):
        with self.lock:
            groups = [{"id": group, "name": label, "fetched_at": self.downloaded[group],
                       "origin": self.origins[group]} for group, label in GROUPS.items()]
            if self.custom:
                groups = [{"id": "custom", "name": "Local TLE file", "origin": "local",
                           "fetched_at": datetime.fromtimestamp(Path(self.custom).stat().st_mtime, timezone.utc).isoformat()}]
            return {
                "mode": "custom" if self.custom else "snapshot" if all(v == "bundled" for v in self.origins.values()) else "cached",
                "offline": self.offline, "updating": self.updating,
                "last_error": self.last_error, "revision": self.catalog.revision,
                "count": len(self.catalog.satellites),
                "recommended_time": self.catalog.recommended_time().isoformat(),
                "server_time": utcnow().isoformat(),
                "groups": groups,
                "next_refresh_utc": None if self.custom or self.offline else min(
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
        if self.custom or (self.offline and not bundle_update):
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
            for group in (() if self.offline else GROUPS):
                now = utcnow()
                previous = datetime.fromisoformat(self.attempts[group].replace("Z", "+00:00"))
                if (now - previous).total_seconds() < REFRESH_SECONDS:
                    continue
                attempted = True
                attempt = now.isoformat()
                with self.connect() as db:
                    db.execute("INSERT OR REPLACE INTO attempts VALUES (?, ?)", (group, attempt))
                self.attempts[group] = attempt
                try:
                    response = httpx.get("https://celestrak.org/NORAD/elements/gp.php",
                                         params={"GROUP": group, "FORMAT": "json"},
                                         headers={"User-Agent": "OrbitalCommandCenter/0.1 (cached GP client)"},
                                         timeout=12, follow_redirects=True)
                    response.raise_for_status()
                    if len(response.content) > 10_000_000:
                        raise ValueError("Upstream catalog exceeds size limit")
                    records = response.json()
                    if not isinstance(records, list) or not records or len(records) > 20000:
                        raise ValueError("Invalid upstream catalog")
                    OrbitCatalog.from_omm({group: records}, "validation", "celestrak_omm")
                    with self.connect() as db:
                        db.execute("INSERT OR REPLACE INTO snapshots VALUES (?, ?, ?)", (group, attempt, json.dumps(records)))
                        db.execute("DELETE FROM snapshots WHERE group_name=? AND fetched_at NOT IN (SELECT fetched_at FROM snapshots WHERE group_name=? ORDER BY fetched_at DESC LIMIT 3)", (group, group))
                    with self.lock:
                        self.records[group] = records
                        self.downloaded[group] = attempt
                        self.origins[group] = "cache"
                        self.rebuild()
                except (httpx.HTTPError, ValueError, KeyError, TypeError) as error:
                    errors.append(f"{GROUPS[group]}: {type(error).__name__}")
            with self.lock:
                if attempted:
                    self.last_error = "; ".join(errors) if errors else None
                if bundle_update:
                    if not self.offline and self.last_error:
                        raise RuntimeError("Upstream refresh failed. Bundled files were not changed.")
                    self.bundle_manifest = write_bundle(self.data_path, self.records, self.downloaded, utcnow())
        finally:
            with self.lock:
                self.updating = False
            self.refresh_lock.release()

    def start(self):
        if self.offline or self.custom:
            return
        def run():
            while not self.stop_event.is_set():
                self.refresh()
                self.stop_event.wait(60)
        self.thread = threading.Thread(target=run, daemon=True, name="catalog-ingestion")
        self.thread.start()

    def stop(self):
        self.stop_event.set()
        if self.thread:
            self.thread.join(timeout=1)
