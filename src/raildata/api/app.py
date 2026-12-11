import os
from collections.abc import Callable
from contextlib import AbstractContextManager, asynccontextmanager, nullcontext
from datetime import timedelta
from hashlib import sha256
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime, BaseModel

from raildata.adapter import RailwayDataAdapter
from raildata.adapter.local_timetable import LocalTimetable
from raildata.adapter.ntes import NtesScheduleSource
from raildata.adapter.ntes_http import NtesHttpTransport
from raildata.core.schedules import ScheduleService
from raildata.domain.contracts import ScheduleNotFound, ScheduleSource, ScheduleUnavailable
from raildata.domain.schedule import Schedule, TrainNumber
from raildata.storage.schedules import SQLiteSchedules


class Source(BaseModel):
    name: str
    license: str


class ScheduleData(Schedule):
    version: str


class ScheduleResponse(BaseModel):
    success: Literal[True] = True
    data: ScheduleData
    sources: list[Source]
    fetched_at: AwareDatetime
    observed_at: AwareDatetime | None
    freshness: Literal["unknown", "stale"]
    cached: bool
    fallback_used: bool
    warnings: list[str]
    request_id: str


class ErrorDetail(BaseModel):
    code: str
    message: str


class ErrorResponse(BaseModel):
    success: Literal[False] = False
    error: ErrorDetail
    request_id: str


def create_app(
    *,
    database_path: Path,
    timetable_path: Path | None = None,
    schedule_source: ScheduleSource | None = None,
    source_namespace: str | None = None,
    source_lifespan: Callable[[], AbstractContextManager[None]] = nullcontext,
    cache_ttl: timedelta = timedelta(hours=24),
) -> FastAPI:
    if schedule_source is None:
        if source_namespace is not None:
            raise ValueError("A source namespace requires a schedule source")
        dataset = timetable_path.resolve() if timetable_path is not None else None
        schedule_source = LocalTimetable(dataset)
        namespace = str(dataset) if dataset is not None else ""
    else:
        if timetable_path is not None or not source_namespace:
            raise ValueError("An injected source requires a namespace and no local timetable path")
        namespace = f"provider:{source_namespace}"
    repository = SQLiteSchedules(database_path, namespace)
    service = ScheduleService(RailwayDataAdapter(schedule_source), repository, cache_ttl)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        repository.initialize()
        with source_lifespan():
            yield

    api = FastAPI(title="RailData", lifespan=lifespan)

    @api.get(
        "/api/v1/trains/{number}/schedule",
        response_model=ScheduleResponse,
        responses={404: {"model": ErrorResponse}, 503: {"model": ErrorResponse}},
    )
    def get_schedule(number: TrainNumber) -> ScheduleResponse | JSONResponse:
        request_id = str(uuid4())
        try:
            result = service.get(number)
        except ScheduleNotFound:
            error = ErrorResponse(
                error=ErrorDetail(code="schedule_not_found", message="Train is absent from the dataset"),
                request_id=request_id,
            )
            return JSONResponse(status_code=404, content=error.model_dump())
        except ScheduleUnavailable as exc:
            error = ErrorResponse(
                error=ErrorDetail(code="schedule_unavailable", message=str(exc)),
                request_id=request_id,
            )
            return JSONResponse(status_code=503, content=error.model_dump())

        record = result.record
        observation = record.observation
        return ScheduleResponse(
            data=ScheduleData(**observation.schedule.model_dump(), version=record.version),
            sources=[Source(name=observation.source, license=observation.license)],
            fetched_at=record.fetched_at,
            observed_at=observation.observed_at,
            freshness="stale" if result.stale else "unknown",
            cached=result.cached,
            fallback_used=result.stale,
            warnings=["Serving the last stored timetable"] if result.stale else [],
            request_id=request_id,
        )

    return api


def app_from_env() -> FastAPI:
    timetable = os.getenv("RAILDATA_TIMETABLE")
    database_path = Path(os.getenv("RAILDATA_DB", "data/raildata.sqlite3"))
    cache_ttl = timedelta(seconds=int(os.getenv("RAILDATA_SCHEDULE_TTL_SECONDS", "86400")))
    ntes_url = os.getenv("RAILDATA_NTES_SCHEDULE_URL")
    if ntes_url:
        if timetable:
            raise ValueError("Configure one timetable source at a time")
        license_notice = (os.getenv("RAILDATA_NTES_LICENSE_NOTICE") or "").strip()
        if not license_notice:
            raise ValueError("Set RAILDATA_NTES_LICENSE_NOTICE for the authorized interface")
        transport = NtesHttpTransport(
            ntes_url,
            bearer_token=os.getenv("RAILDATA_NTES_BEARER_TOKEN"),
        )
        return create_app(
            database_path=database_path,
            schedule_source=NtesScheduleSource(transport.fetch, license_notice=license_notice),
            source_namespace=f"ntes:{sha256(ntes_url.encode()).hexdigest()}",
            source_lifespan=transport.open,
            cache_ttl=cache_ttl,
        )
    return create_app(
        timetable_path=Path(timetable) if timetable else None,
        database_path=database_path,
        cache_ttl=cache_ttl,
    )
