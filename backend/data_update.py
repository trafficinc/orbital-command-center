import argparse
import hashlib
import json
import os
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

import httpx

from backend.bundle import validate_bundle_records, write_bundle
from backend.providers import PROVIDERS
from backend.sources import load_sources
from backend.updates import bundle_update_lock, claim_refresh

DATA = Path(__file__).parent / "data"


def utcnow():
    return datetime.now(timezone.utc)


def read_json(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Expected a regular data file: {path.name}")
    return json.loads(path.read_text())


def read_manifest(directory):
    manifest = read_json(directory / "manifest.json")
    if not isinstance(manifest, dict) or not isinstance(manifest.get("downloads"), dict) or not isinstance(manifest.get("providers", {}), dict):
        raise ValueError("Manifest needs downloads/provenance mappings")
    return manifest


def select_sources(sources, ids, *, validate_only=False):
    if ids is None:
        return [source for source in sources if source.enabled]
    by_id = {source.id: source for source in sources}
    selected = []
    for source_id in dict.fromkeys(ids):
        if source_id not in by_id:
            raise ValueError(f"Unknown source '{source_id}'; use --list")
        source = by_id[source_id]
        if not source.enabled and not validate_only:
            raise ValueError(f"Source '{source_id}' is disabled; set enabled: true in sources.json first")
        selected.append(source)
    return selected


def validate_sources(directory, ids=None):
    sources = select_sources(load_sources(directory / "sources.json"), ids, validate_only=True)
    manifest = read_manifest(directory)
    reports = []
    for source in sources:
        provenance = manifest.get("providers", {}).get(source.id)
        if provenance and provenance != {"provider": source.provider, "group": source.group}:
            raise ValueError(f"Provider provenance does not match '{source.id}'")
        path = directory / source.bundle_file
        rows, acquired = validate_bundle_records(read_json(path), manifest["downloads"][source.id], source.id)
        checksum = manifest.get("checksums", {}).get(source.bundle_file)
        if checksum and hashlib.sha256(path.read_bytes()).hexdigest() != checksum:
            raise ValueError(f"Checksum mismatch for '{source.id}'")
        reports.append({"id": source.id, "status": "validated", "objects": len(rows), "acquired_at": acquired})
    return {"sources": reports, "network": False, "files_changed": False}


def update_sources(directory, ids=None, cache_path=None):
    if os.getenv("ORBIT_OFFLINE") == "1":
        raise ValueError("ORBIT_OFFLINE=1 blocks downloads; use --validate-only or unset it before updating")
    if os.getenv("TLE_PATH"):
        raise ValueError("Unset TLE_PATH before updating the registered OMM bundles")
    with bundle_update_lock(directory):
        sources = load_sources(directory / "sources.json")
        selected = select_sources(sources, ids)
        selected_ids = {source.id for source in selected}
        manifest = read_manifest(directory)
        records, downloads, reports = {}, {}, []
        for source in sources:
            if not source.enabled:
                continue
            path = directory / source.bundle_file
            provenance = manifest.get("providers", {}).get(source.id)
            matches = not provenance or provenance == {"provider": source.provider, "group": source.group}
            if path.is_symlink():
                raise ValueError(f"Bundle must not be a symlink: {source.bundle_file}")
            if matches and path.is_file() and source.id in manifest.get("downloads", {}):
                records[source.id] = read_json(path)
                downloads[source.id] = manifest["downloads"][source.id]
            elif source.id not in selected_ids:
                raise ValueError(f"Source '{source.id}' needs matching bundled records and acquisition metadata")
        path = Path(cache_path or os.getenv("ORBIT_CACHE_PATH", str(DATA.parent / ".cache" / "catalog.sqlite3")))
        path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(path, timeout=15)) as db:
            with db:
                db.execute("CREATE TABLE IF NOT EXISTS attempts (group_name TEXT PRIMARY KEY, attempted_at TEXT)")
                db.execute("CREATE TABLE IF NOT EXISTS snapshots (group_name TEXT, fetched_at TEXT, payload TEXT, PRIMARY KEY(group_name, fetched_at))")
            for source in selected:
                acquired = downloads.get(source.id, "1970-01-01T00:00:00+00:00")
                with db:
                    cached = db.execute("SELECT fetched_at, payload FROM snapshots WHERE group_name=? ORDER BY fetched_at DESC LIMIT 1", (source.cache_key,)).fetchone()
                    if cached and datetime.fromisoformat(cached[0]) > datetime.fromisoformat(acquired.replace("Z", "+00:00")):
                        acquired = cached[0]
                    claimed, _ = claim_refresh(db, source.cache_key, acquired, utcnow())
                if claimed:
                    rows = PROVIDERS[source.provider].fetch(source)
                    rows, date = validate_bundle_records(rows, utcnow().isoformat(), source.id)
                    with db:
                        db.execute("INSERT OR REPLACE INTO snapshots VALUES (?, ?, ?)", (source.cache_key, date, json.dumps(rows)))
                        db.execute("DELETE FROM snapshots WHERE group_name=? AND fetched_at NOT IN (SELECT fetched_at FROM snapshots WHERE group_name=? ORDER BY fetched_at DESC LIMIT 3)", (source.cache_key, source.cache_key))
                    status = "downloaded"
                elif cached and (source.id not in downloads or datetime.fromisoformat(cached[0]) >= datetime.fromisoformat(downloads[source.id].replace("Z", "+00:00"))):
                    rows, date = validate_bundle_records(json.loads(cached[1]), cached[0], source.id)
                    status = "reused_cache_cooldown"
                elif source.id in records:
                    rows, date = validate_bundle_records(records[source.id], downloads[source.id], source.id)
                    status = "reused_bundle_cooldown"
                else:
                    raise ValueError(f"Source '{source.id}' is on cooldown with no usable data; wait two hours after the last attempt")
                records[source.id], downloads[source.id] = rows, date
                reports.append({"id": source.id, "status": status, "objects": len(rows), "acquired_at": date})
        saved = write_bundle(directory, records, downloads, utcnow(), sources, write_ids=selected_ids)
        return {"sources": reports, "revision": saved["revision"], "restart_required": True}


def main(argv=None):
    parser = argparse.ArgumentParser(description="Manually update or validate local satellite JSON bundles. Stop the backend first.")
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument("--source", action="append", help="Enabled source ID; repeat for several sources")
    selection.add_argument("--all", action="store_true", help="Select all enabled sources")
    selection.add_argument("--list", action="store_true", help="List all registered sources, including disabled choices")
    parser.add_argument("--validate-only", action="store_true", help="Validate local records without downloads or writes")
    parser.add_argument("--data-dir", type=Path, default=DATA, help="Directory containing sources.json and manifest.json")
    args = parser.parse_args(argv)
    if not (args.source or args.all or args.list or args.validate_only):
        parser.error("choose --source ID, --all, --list, or --validate-only")
    if args.list and args.validate_only:
        parser.error("--list and --validate-only cannot be combined")
    try:
        if args.list:
            manifest = read_manifest(args.data_dir)
            result = {"sources": [{**source.model_dump(), "bundled": (args.data_dir / source.bundle_file).is_file(),
                                   "acquired_at": manifest.get("downloads", {}).get(source.id)} for source in load_sources(args.data_dir / "sources.json")]}
        elif args.validate_only:
            result = validate_sources(args.data_dir, args.source)
        else:
            result = update_sources(args.data_dir, args.source)
        print(json.dumps(result, indent=2))
        return 0
    except (OSError, httpx.HTTPError, ValueError, KeyError, TypeError, RuntimeError, OverflowError, sqlite3.Error) as error:
        print(f"Data update failed: {error}. Review the error and any reported retained backups before retrying.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
