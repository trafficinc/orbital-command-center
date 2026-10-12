import hashlib
import json
from datetime import date
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, model_validator

ObjectType = Literal["payload", "rocket_body", "debris", "unknown"]
Purpose = Literal["communications", "navigation", "weather", "earth_observation", "science", "crewed_station"]


class Evidence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=160)
    url: HttpUrl


class Classification(BaseModel):
    model_config = ConfigDict(extra="forbid")
    satellite_id: str = Field(pattern=r"^[0-9]{1,9}$")
    object_type: ObjectType = "unknown"
    purposes: list[Purpose] = Field(default_factory=list, max_length=6)
    source: Evidence
    classified_at: date

    @model_validator(mode="after")
    def unique_purposes(self):
        self.purposes = sorted(set(self.purposes))
        return self


class ClassificationBundle(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: Literal[1]
    records: list[Classification] = Field(max_length=100000)


def load_classifications(path: Path):
    if not path.exists():
        return []
    return ClassificationBundle.model_validate_json(path.read_text()).records


def merge_classifications(records):
    grouped = {}
    for record in records:
        grouped.setdefault(record.satellite_id, []).append(record.model_dump(mode="json"))
    results = {}
    for satellite_id, evidence in grouped.items():
        types = {row["object_type"] for row in evidence} - {"unknown"}
        purposes = sorted({purpose for row in evidence for purpose in row["purposes"]})
        results[satellite_id] = {"object_type": next(iter(types)) if len(types) == 1 else "unknown",
                                 "purposes": purposes, "classification_conflict": len(types) > 1,
                                 "classification_sources": evidence}
    digest = hashlib.sha256(json.dumps(grouped, sort_keys=True).encode()).hexdigest()[:16]
    return results, digest
