from collections import OrderedDict
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from threading import Lock

from raildata.domain.contracts import (
    ScheduleAccessDenied,
    ScheduleRepository,
    ScheduleSource,
    ScheduleUnavailable,
)
from raildata.domain.schedule import Schedule, StoredSchedule


@dataclass(frozen=True)
class ScheduleResult:
    record: StoredSchedule
    cached: bool
    stale: bool = False


class ScheduleService:
    def __init__(
        self,
        adapter: ScheduleSource,
        repository: ScheduleRepository,
        cache_ttl: timedelta = timedelta(hours=24),
    ):
        self.adapter = adapter
        self.repository = repository
        self.cache_ttl = cache_ttl
        self._cache: OrderedDict[str, StoredSchedule] = OrderedDict()
        self._cache_lock = Lock()

    def get(self, train_number: str) -> ScheduleResult:
        with self._cache_lock:
            cached = self._cache.get(train_number)
            if cached is not None and self._is_current(cached):
                self._cache.move_to_end(train_number)
                return ScheduleResult(cached, cached=True)

        stored = self.repository.latest(train_number)
        if stored is not None and self._is_current(stored):
            self._remember(stored)
            return ScheduleResult(stored, cached=True)

        fetched_at = datetime.now(UTC)
        try:
            observation = self.adapter.fetch_schedule(train_number)
            self._validate_stop_order(observation.schedule)
        except ScheduleAccessDenied:
            raise
        except ScheduleUnavailable:
            if stored is not None:
                return ScheduleResult(stored, cached=True, stale=True)
            raise

        version = sha256(observation.schedule.model_dump_json().encode()).hexdigest()
        record = StoredSchedule(
            observation=observation,
            version=version,
            fetched_at=fetched_at,
        )
        self.repository.save(record)
        self._remember(record)
        return ScheduleResult(record, cached=False)

    def _is_current(self, record: StoredSchedule) -> bool:
        return datetime.now(UTC) - record.fetched_at < self.cache_ttl

    def _remember(self, record: StoredSchedule) -> None:
        train_number = record.observation.schedule.train_number
        with self._cache_lock:
            existing = self._cache.get(train_number)
            if existing is not None and existing.fetched_at > record.fetched_at:
                return
            self._cache[train_number] = record
            self._cache.move_to_end(train_number)
            if len(self._cache) > 256:
                self._cache.popitem(last=False)

    @staticmethod
    def _validate_stop_order(schedule: Schedule) -> None:
        previous = None
        for stop in schedule.stops:
            for event in (stop.arrival, stop.departure):
                if event is None:
                    continue
                current = (event.day_offset, event.time)
                if previous is not None and current < previous:
                    raise ScheduleUnavailable("The timetable stop times are out of order")
                previous = current
