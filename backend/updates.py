import json
import os
from contextlib import contextmanager
from datetime import datetime

REFRESH_SECONDS = 7200


@contextmanager
def bundle_update_lock(directory):
    path = directory / ".bundle-update.lock"
    try:
        descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError as error:
        raise RuntimeError("A bundle update is already running. Check .bundle-update.lock before retrying; remove a stale lock only after its process has stopped.") from error
    try:
        with os.fdopen(descriptor, "w") as handle:
            json.dump({"pid": os.getpid()}, handle)
        yield
    finally:
        path.unlink(missing_ok=True)


def claim_refresh(db, key, acquired, now):
    # The reservation is shared by CLI updates and automatic refresh processes.
    db.execute("BEGIN IMMEDIATE")
    row = db.execute("SELECT attempted_at FROM attempts WHERE group_name=?", (key,)).fetchone()
    dates = [datetime.fromisoformat(acquired.replace("Z", "+00:00"))]
    if row:
        dates.append(datetime.fromisoformat(row[0].replace("Z", "+00:00")))
    previous = max(dates)
    if (now - previous).total_seconds() < REFRESH_SECONDS:
        return False, previous.isoformat()
    attempt = now.isoformat()
    db.execute("INSERT OR REPLACE INTO attempts VALUES (?, ?)", (key, attempt))
    return True, attempt
