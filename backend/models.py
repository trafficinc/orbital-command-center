from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator
from typing import Literal
from backend.classifications import ObjectType, Purpose


class PositionArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    satellite_id: str
    timestamp: AwareDatetime


class PassArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    satellite_id: str
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    start: AwareDatetime
    hours: int = Field(ge=1, le=72)
    min_elevation_deg: float = Field(ge=0, le=90)


class SnapshotArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    timestamp: AwareDatetime
    step_seconds: int = Field(default=30, ge=1, le=120)
    satellite_ids: list[str] | None = Field(default=None, max_length=1000)
    adaptive: bool = False
    horizon_seconds: int = Field(default=180, ge=30, le=600)
    selected_satellite_id: str | None = None


class PositionQuery(PositionArgs):
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    observer_elevation_m: float = Field(default=0, ge=-500, le=9000)

    @model_validator(mode="after")
    def observer_coordinates_are_paired(self):
        if (self.lat is None) != (self.lon is None):
            raise ValueError("Observer latitude and longitude must be supplied together")
        return self


class PassRequest(PassArgs):
    visibility_mode: Literal["geometric", "potentially_visible"] = "geometric"
    sun_max_altitude_deg: float = Field(default=-6, ge=-18, le=0)
    observer_elevation_m: float = Field(default=0, ge=-500, le=9000)


class CatalogFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: str = Field(default="", max_length=100)
    sources: list[str] = Field(default_factory=list, max_length=100)
    object_types: list[ObjectType] = Field(default_factory=list, max_length=4)
    purposes: list[Purpose | Literal["unknown"]] = Field(default_factory=list, max_length=7)
    ids: list[str] | None = Field(default=None, max_length=10000)
    inclination_min: float | None = Field(default=None, ge=0, le=180)
    inclination_max: float | None = Field(default=None, ge=0, le=180)
    period_min: float | None = Field(default=None, ge=0, le=100000)
    period_max: float | None = Field(default=None, ge=0, le=100000)
    max_age_days: float | None = Field(default=None, ge=0, le=36500)
    as_of: AwareDatetime | None = None
    sort: Literal["name", "norad", "inclination", "period", "epoch"] = "name"
    direction: Literal["asc", "desc"] = "asc"

    @model_validator(mode="after")
    def ordered_ranges(self):
        for beginning, end in [(self.inclination_min, self.inclination_max), (self.period_min, self.period_max)]:
            if beginning is not None and end is not None and beginning > end:
                raise ValueError("Minimum must not exceed maximum")
        return self


class CatalogQuery(CatalogFilters):
    limit: int = Field(default=200, ge=1, le=500)
    cursor: str | None = Field(default=None, max_length=2048)
    catalog_revision: str | None = Field(default=None, max_length=64)


class DisplayQuery(CatalogFilters):
    budget: int = Field(default=2000, ge=100, le=10000)
    catalog_revision: str | None = Field(default=None, max_length=64)
