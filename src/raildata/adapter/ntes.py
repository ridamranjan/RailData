"""Map decoded NTES timetable payloads to the schedule capability."""

import re
from collections.abc import Callable
from datetime import time
from typing import Annotated

from pydantic import BaseModel, Field, TypeAdapter, ValidationError, field_validator

from raildata.domain.contracts import ScheduleUnavailable
from raildata.domain.schedule import (
    Schedule,
    ScheduleObservation,
    ScheduleStop,
    ScheduleTime,
    StationCode,
    TrainNumber,
    Weekday,
)

_TRAIN_NUMBER = TypeAdapter(TrainNumber)
_WEEKDAYS: tuple[Weekday, ...] = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
_DAY_NAMES = dict(zip(
    ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"),
    _WEEKDAYS,
))
_DAY_NAMES.update({day: day for day in _WEEKDAYS})


class NtesScheduleTimeout(ScheduleUnavailable):
    pass


class NtesScheduleTransportError(ScheduleUnavailable):
    pass


class NtesSchedulePayloadError(ScheduleUnavailable):
    pass


class NtesInvalidTrainNumber(ValueError):
    pass


class _StopPayload(BaseModel):
    code: StationCode = Field(alias="StationCode")
    name: str | None = Field(default=None, alias="StationName")
    sequence: Annotated[int, Field(ge=1)] | None = Field(default=None, alias="Sr")
    day: Annotated[int, Field(ge=1)] = Field(alias="Day")
    arrival: str | None = Field(default=None, alias="STA")
    departure: str | None = Field(default=None, alias="STD")
    halt: Annotated[int, Field(ge=0)] | None = Field(default=None, alias="Halt")
    distance: Annotated[float, Field(ge=0, allow_inf_nan=False)] | None = Field(
        default=None, alias="Distance"
    )

    @field_validator("name", "sequence", "halt", "distance", mode="before")
    @classmethod
    def optional_value(cls, value: object) -> object:
        if isinstance(value, str):
            value = value.strip()
            return value if value and value != "-" else None
        if isinstance(value, bool):
            raise ValueError("Expected a stop field, not a boolean")
        return value

    @field_validator("day", mode="before")
    @classmethod
    def require_journey_day(cls, value: object) -> object:
        if isinstance(value, bool):
            raise ValueError("Invalid journey day")
        return value


class _SchedulePayload(BaseModel):
    number: TrainNumber = Field(alias="TrainNumber")
    name: str | None = Field(default=None, alias="TrainName")
    running_days: str | None = Field(default=None, alias="DaysOfRun")
    origin: StationCode | None = Field(default=None, alias="Source")
    destination: StationCode | None = Field(default=None, alias="Destination")
    stops: Annotated[list[_StopPayload], Field(min_length=2)] = Field(alias="stations")


def _clock(value: str | None, missing: str | None = None) -> time | None:
    token = (value or "").strip()
    if token in ("", "-") or (missing is not None and token.casefold() == missing):
        return None
    if not re.fullmatch(r"[0-9]{2}:[0-9]{2}(?::[0-9]{2})?", token):
        raise ValueError("Invalid NTES clock time")
    return time.fromisoformat(token)


def _running_days(value: str | None) -> tuple[Weekday, ...] | None:
    if not value or not value.strip():
        return None
    if value.strip().casefold() == "daily":
        return _WEEKDAYS
    tokens = re.split(r"[,/\s]+", value.strip().casefold())
    if any(token not in _DAY_NAMES for token in tokens):
        return None
    selected = {_DAY_NAMES[token] for token in tokens}
    return tuple(day for day in _WEEKDAYS if day in selected)


def _normalize(payload: _SchedulePayload) -> Schedule:
    stops = payload.stops
    sequences = [stop.sequence for stop in stops if stop.sequence is not None]
    if sequences:
        if len(sequences) != len(stops) or len(set(sequences)) != len(stops):
            raise ValueError("Incomplete or duplicate stop sequence")
        stops = sorted(stops, key=lambda stop: stop.sequence or 0)
    if payload.origin is not None and payload.origin != stops[0].code:
        raise ValueError("Origin differs from the first stop")
    if payload.destination is not None and payload.destination != stops[-1].code:
        raise ValueError("Destination differs from the last stop")

    normalized = []
    for index, stop in enumerate(stops):
        arrival = _clock(stop.arrival, "source" if index == 0 else None)
        departure = _clock(stop.departure, "destination" if index == len(stops) - 1 else None)
        departure_day = stop.day - 1
        arrival_day = departure_day
        # NTES reports the departure day for a halt that crosses midnight.
        if arrival is not None and departure is not None and arrival > departure:
            arrival_day -= 1
        normalized.append(ScheduleStop(
            station_code=stop.code,
            station_name=stop.name,
            sequence=stop.sequence,
            arrival=ScheduleTime(time=arrival, day_offset=arrival_day) if arrival is not None else None,
            departure=ScheduleTime(time=departure, day_offset=departure_day) if departure is not None else None,
            halt_minutes=stop.halt,
            cumulative_distance_km=stop.distance,
        ))
    return Schedule(
        train_number=payload.number,
        train_name=(payload.name or "").strip() or None,
        origin_code=payload.origin,
        destination_code=payload.destination,
        running_days=_running_days(payload.running_days),
        stops=tuple(normalized),
    )


class NtesScheduleSource:
    def __init__(self, fetch_payload: Callable[[str], object], *, license_notice: str):
        self._fetch_payload = fetch_payload
        self._license_notice = license_notice

    def fetch_schedule(self, train_number: str) -> ScheduleObservation:
        try:
            _TRAIN_NUMBER.validate_python(train_number)
        except ValidationError as exc:
            raise NtesInvalidTrainNumber("Expected a five-digit train number") from exc
        try:
            raw = self._fetch_payload(train_number)
        except TimeoutError as exc:
            raise NtesScheduleTimeout("NTES schedule request timed out") from exc
        except OSError as exc:
            raise NtesScheduleTransportError("NTES schedule transport failed") from exc
        try:
            payload = _SchedulePayload.model_validate(raw)
            if payload.number != train_number:
                raise ValueError("NTES returned a different train number")
            return ScheduleObservation(
                schedule=_normalize(payload),
                source="Indian Railways NTES",
                license=self._license_notice,
            )
        except ValueError as exc:
            raise NtesSchedulePayloadError("NTES returned an invalid schedule") from exc
