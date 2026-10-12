import hashlib
import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator

from backend.providers import PROVIDERS


class Source(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,63}$")
    name: str = Field(min_length=1, max_length=80)
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    provider: str
    group: str = Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$")
    bundle_file: str = Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_-]*\.json$", max_length=100)
    enabled: StrictBool = True

    @field_validator("name")
    @classmethod
    def valid_name(cls, value):
        if not value.strip():
            raise ValueError("Source names must not be blank")
        return value.strip()

    @field_validator("id")
    @classmethod
    def valid_id(cls, value):
        if value in {"all", "custom"}:
            raise ValueError("Reserved source ID")
        return value

    @field_validator("provider")
    @classmethod
    def valid_provider(cls, value):
        if value not in PROVIDERS:
            raise ValueError(f"Unsupported provider: {value}")
        return value

    @field_validator("bundle_file")
    @classmethod
    def valid_file(cls, value):
        if value.casefold() in {"sources.json", "manifest.json", "classifications.json"}:
            raise ValueError("Reserved bundle filename")
        return value

    @property
    def cache_key(self):
        # Keep existing CelesTrak caches usable; changed provider groups get new keys.
        if self.provider == "celestrak":
            return self.group
        return f"{self.provider}:{self.group}"


class SourceRegistry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: Literal[1]
    sources: list[Source] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def unique_sources(self):
        if len({source.id for source in self.sources}) != len(self.sources):
            raise ValueError("Duplicate source ID")
        if len({source.bundle_file.casefold() for source in self.sources}) != len(self.sources):
            raise ValueError("Duplicate bundle filename")
        if not any(source.enabled for source in self.sources):
            raise ValueError("Enable at least one data source")
        active = [(source.provider, source.group) for source in self.sources if source.enabled]
        if len(set(active)) != len(active):
            raise ValueError("Duplicate enabled provider/group; use one source per upstream dataset")
        return self


def load_sources(path: Path):
    try:
        return SourceRegistry.model_validate_json(path.read_text()).sources
    except (OSError, ValueError) as error:
        raise ValueError(f"Invalid source registry {path}: {error}") from error


def catalog_revision(records, sources):
    payload = {"records": records, "sources": [source.model_dump() for source in sources if source.enabled]}
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()[:16]
