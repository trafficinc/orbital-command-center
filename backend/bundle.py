import hashlib
import json
import os
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from backend.orbits import OrbitCatalog
from backend.sources import catalog_revision


def encoded_json(value):
    return (json.dumps(value, indent=2, sort_keys=True, ensure_ascii=True, allow_nan=False) + "\n").encode()


def write_bundle(directory: Path, records, downloads, updated_at, sources):
    normalized, dates, counts, payloads = {}, {}, {}, {}
    for source in sources:
        if not source.enabled:
            continue
        group, filename = source.id, source.bundle_file
        rows = records.get(group)
        if not isinstance(rows, list) or not rows or len(rows) > 20000:
            raise ValueError(f"Invalid bundled catalog: {group}")
        rows = sorted(rows, key=lambda row: int(row["NORAD_CAT_ID"]))
        ids = [int(row["NORAD_CAT_ID"]) for row in rows]
        if len(set(ids)) != len(ids) or any(value <= 0 for value in ids):
            raise ValueError(f"Invalid satellite identifiers: {group}")
        date = datetime.fromisoformat(downloads[group].replace("Z", "+00:00"))
        if date.tzinfo is None or date.utcoffset() is None:
            raise ValueError("Acquisition timestamps must include a timezone")
        dates[group] = date.astimezone(timezone.utc).isoformat()
        catalog = OrbitCatalog.from_omm({group: rows}, "validation", "bundled_omm")
        for satellite in catalog.satellites.values():
            state = satellite.at(satellite.epoch + np.array([-60, 0, 60]) / 86400)
            if any(state.message) or not np.isfinite(np.r_[state.position.km, state.velocity.km_per_s]).all():
                raise ValueError(f"Bundled propagation failed: {satellite.model.satnum}")
        normalized[group], counts[group] = rows, len(rows)
        payloads[filename] = encoded_json(rows)
    manifest = json.loads((directory / "manifest.json").read_text())
    all_dates = {**manifest.get("downloads", {}), **dates}
    providers = {**manifest.get("providers", {}), **{source.id: {"provider": source.provider, "group": source.group} for source in sources if source.enabled}}
    provider_names = {value["provider"] for value in providers.values()}
    provider_name = next(iter(provider_names)) if len(provider_names) == 1 else "Mixed"
    manifest.update({"provider": "CelesTrak" if provider_name == "celestrak" else provider_name,
                     "groups": list(all_dates), "downloads": all_dates,
                     "downloaded_at": max(datetime.fromisoformat(value.replace("Z", "+00:00")) for value in all_dates.values()).isoformat(),
                     "updated_at": updated_at.isoformat(),
                     "providers": providers,
                     "counts": {**manifest.get("counts", {}), **counts}, "revision": catalog_revision(normalized, sources),
                     "checksums": {**manifest.get("checksums", {}), **{name: hashlib.sha256(payload).hexdigest() for name, payload in payloads.items()}}})
    payloads["manifest.json"] = encoded_json(manifest)

    # Stage every file and backup first; publish the manifest last, restoring on failure.
    staging = Path(tempfile.mkdtemp(prefix=".bundle-", dir=directory))
    replaced, retain_backups = [], False
    try:
        for name, payload in payloads.items():
            target = directory / name
            if target.is_symlink():
                raise ValueError("Bundled data files must not be symlinks")
            shutil.copy2(target, staging / f"{name}.bak")
            staged = staging / name
            with staged.open("wb") as file:
                file.write(payload)
                file.flush()
                os.fsync(file.fileno())
            shutil.copymode(target, staged)
        try:
            for name in payloads:
                os.replace(staging / name, directory / name)
                replaced.append(name)
        except OSError:
            for name in reversed(replaced):
                try:
                    os.replace(staging / f"{name}.bak", directory / name)
                except OSError as error:
                    retain_backups = True
                    raise RuntimeError(f"Bundle rollback failed; backups retained in {staging.name}") from error
            raise
    finally:
        if not retain_backups:
            shutil.rmtree(staging)
    return manifest
