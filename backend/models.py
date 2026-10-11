from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator
from typing import Literal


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
