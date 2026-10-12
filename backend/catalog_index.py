import base64
import hashlib
import json
from datetime import datetime, timezone


class CatalogChanged(ValueError):
    pass


class CatalogIndex:
    def __init__(self, connect):
        self.connect = connect
        self.revision = ""
        with connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS catalog_objects (
                    satellite_id TEXT PRIMARY KEY, norad INTEGER, name TEXT COLLATE NOCASE,
                    inclination REAL, period REAL, epoch REAL, object_type TEXT, payload TEXT);
                CREATE INDEX IF NOT EXISTS catalog_name ON catalog_objects(name, norad);
                CREATE INDEX IF NOT EXISTS catalog_type ON catalog_objects(object_type);
                CREATE INDEX IF NOT EXISTS catalog_epoch ON catalog_objects(epoch);
                CREATE INDEX IF NOT EXISTS catalog_inclination ON catalog_objects(inclination);
                CREATE INDEX IF NOT EXISTS catalog_period ON catalog_objects(period);
                CREATE TABLE IF NOT EXISTS catalog_memberships (satellite_id TEXT, source_id TEXT, PRIMARY KEY(satellite_id, source_id));
                CREATE INDEX IF NOT EXISTS catalog_source ON catalog_memberships(source_id, satellite_id);
                CREATE TABLE IF NOT EXISTS catalog_purposes (satellite_id TEXT, purpose TEXT, PRIMARY KEY(satellite_id, purpose));
                CREATE INDEX IF NOT EXISTS catalog_purpose ON catalog_purposes(purpose, satellite_id);
            """)

    def replace(self, objects, memberships, classifications, orbital_revision, classification_revision):
        defaults = {"object_type": "unknown", "purposes": [], "classification_conflict": False, "classification_sources": []}
        with self.connect() as db:
            for table in ["catalog_objects", "catalog_memberships", "catalog_purposes"]:
                db.execute(f"DELETE FROM {table}")
            for item in objects:
                item = {**item, "source_ids": memberships[item["satellite_id"]], **classifications.get(item["satellite_id"], defaults)}
                db.execute("INSERT INTO catalog_objects VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                           (item["satellite_id"], int(item["satellite_id"]), item["name"], item["inclination_deg"],
                            item["period_minutes"], datetime.fromisoformat(item["element_epoch"].replace("Z", "+00:00")).timestamp(),
                            item["object_type"], json.dumps(item)))
                db.executemany("INSERT INTO catalog_memberships VALUES (?, ?)", [(item["satellite_id"], group) for group in item["source_ids"]])
                db.executemany("INSERT INTO catalog_purposes VALUES (?, ?)", [(item["satellite_id"], purpose) for purpose in item["purposes"]])
        self.revision = hashlib.sha256(f"{orbital_revision}:{classification_revision}".encode()).hexdigest()[:16]

    def get(self, satellite_id):
        with self.connect() as db:
            row = db.execute("SELECT payload FROM catalog_objects WHERE satellite_id=?", (satellite_id,)).fetchone()
        if not row:
            raise ValueError("Unknown satellite ID")
        return json.loads(row[0])

    def search(self, filters, orbital_revision, limit, cursor=None, expected_revision=None):
        if expected_revision and expected_revision != self.revision:
            raise CatalogChanged("Catalog metadata changed. Restart the query.")
        token = None
        if cursor:
            try:
                token = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
                datetime.fromisoformat(token["as_of"])
                if not isinstance(token, dict) or type(token["offset"]) is not int or not 0 <= token["offset"] <= 5000000:
                    raise ValueError()
            except (ValueError, KeyError, TypeError) as error:
                raise ValueError("Invalid catalog cursor") from error
        as_of = filters.as_of or (datetime.fromisoformat(token["as_of"]) if token else datetime.now(timezone.utc))
        if as_of.tzinfo is None:
            raise ValueError("Cursor timestamp requires timezone")
        criteria = filters.model_dump(mode="json", include=set(filters.__class__.model_fields) - {"limit", "cursor", "budget", "catalog_revision"})
        criteria["as_of"] = as_of.isoformat()
        fingerprint = hashlib.sha256(json.dumps(criteria, sort_keys=True).encode()).hexdigest()[:16]
        if token and (token.get("revision") != self.revision or token.get("query") != fingerprint):
            raise CatalogChanged("Catalog or filters changed. Restart pagination.")
        clauses, parameters = [], []
        def values_clause(column, values):
            parameters.extend(values)
            return f"{column} IN ({','.join('?' for _ in values)})"
        if filters.query:
            text = filters.query.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            clauses.append("(o.name LIKE ? ESCAPE '\\' OR o.satellite_id LIKE ? ESCAPE '\\')")
            parameters.extend([f"%{text}%", f"%{text}%"])
        if filters.sources:
            clauses.append("EXISTS (SELECT 1 FROM catalog_memberships m WHERE m.satellite_id=o.satellite_id AND " + values_clause("m.source_id", filters.sources) + ")")
        if filters.object_types:
            clauses.append(values_clause("o.object_type", filters.object_types))
        if filters.purposes:
            known = [value for value in filters.purposes if value != "unknown"]
            options = []
            if known:
                options.append("EXISTS (SELECT 1 FROM catalog_purposes p WHERE p.satellite_id=o.satellite_id AND " + values_clause("p.purpose", known) + ")")
            if "unknown" in filters.purposes:
                options.append("NOT EXISTS (SELECT 1 FROM catalog_purposes p WHERE p.satellite_id=o.satellite_id)")
            clauses.append("(" + " OR ".join(options) + ")")
        if filters.ids is not None:
            clauses.append(values_clause("o.satellite_id", filters.ids) if filters.ids else "0")
        for column, lower, upper in [("inclination", filters.inclination_min, filters.inclination_max), ("period", filters.period_min, filters.period_max)]:
            if lower is not None:
                clauses.append(f"o.{column}>=?"); parameters.append(lower)
            if upper is not None:
                clauses.append(f"o.{column}<=?"); parameters.append(upper)
        if filters.max_age_days is not None:
            clauses.append("o.epoch BETWEEN ? AND ?")
            parameters.extend([as_of.timestamp() - filters.max_age_days * 86400, as_of.timestamp() + filters.max_age_days * 86400])
        where = " WHERE " + " AND ".join(clauses) if clauses else ""
        order = {"name": "name", "norad": "norad", "inclination": "inclination", "period": "period", "epoch": "epoch"}[filters.sort]
        direction = "ASC" if filters.direction == "asc" else "DESC"
        offset = token["offset"] if token else 0
        with self.connect() as db:
            total = db.execute("SELECT COUNT(*) FROM catalog_objects").fetchone()[0]
            matching = db.execute("SELECT COUNT(*) FROM catalog_objects o" + where, parameters).fetchone()[0]
            rows = db.execute("SELECT o.payload FROM catalog_objects o" + where + f" ORDER BY o.{order} {direction}, o.norad ASC LIMIT ? OFFSET ?", [*parameters, limit, offset]).fetchall()
        next_cursor = None
        if offset + len(rows) < matching:
            next_cursor = base64.urlsafe_b64encode(json.dumps({"offset": offset + len(rows), "revision": self.revision,
                "query": fingerprint, "as_of": as_of.isoformat()}).encode()).decode().rstrip("=")
        return {"revision": orbital_revision, "catalog_revision": self.revision, "as_of": as_of.isoformat(),
                "total": total, "matching": matching, "offset": offset, "next_cursor": next_cursor,
                "satellites": [json.loads(row[0]) for row in rows]}
