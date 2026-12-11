from datetime import time
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, field_validator

TrainNumber = Annotated[str, StringConstraints(pattern=r"^[0-9]{5}$")]
StationCode = Annotated[str, StringConstraints(pattern=r"^[A-Z0-9]{1,8}$")]
Weekday = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


class ScheduleTime(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    time: time
    day_offset: Annotated[int, Field(ge=0, strict=True)]

    @field_validator("time")
    @classmethod
    def require_local_time(cls, value: time) -> time:
        if value.tzinfo is not None:
            raise ValueError("Use a local IST clock time without a UTC offset")
        return value


class ScheduleStop(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    station_code: StationCode
    arrival: ScheduleTime | None = None
    departure: ScheduleTime | None = None
    station_name: str | None = Field(default=None, exclude_if=lambda value: value is None)
    sequence: int | None = Field(default=None, ge=1, exclude_if=lambda value: value is None)
    halt_minutes: int | None = Field(default=None, ge=0, exclude_if=lambda value: value is None)
    cumulative_distance_km: float | None = Field(
        default=None, ge=0, allow_inf_nan=False, exclude_if=lambda value: value is None
    )


class Schedule(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    train_number: TrainNumber
    timezone: Literal["Asia/Kolkata"] = "Asia/Kolkata"
    running_days: tuple[Weekday, ...] | None = None
    stops: Annotated[tuple[ScheduleStop, ...], Field(min_length=2)]
    train_name: str | None = Field(default=None, exclude_if=lambda value: value is None)
    origin_code: StationCode | None = Field(default=None, exclude_if=lambda value: value is None)
    destination_code: StationCode | None = Field(default=None, exclude_if=lambda value: value is None)


class ScheduleObservation(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schedule: Schedule
    source: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    license: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    observed_at: AwareDatetime | None = None


class StoredSchedule(BaseModel):
    model_config = ConfigDict(frozen=True)

    observation: ScheduleObservation
    version: str
    fetched_at: AwareDatetime
