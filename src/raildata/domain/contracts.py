from typing import Protocol

from raildata.domain.schedule import ScheduleObservation, StoredSchedule


class ScheduleNotFound(Exception):
    pass


class ScheduleUnavailable(Exception):
    pass


class ScheduleAccessDenied(ScheduleUnavailable):
    pass


class ScheduleSource(Protocol):
    def fetch_schedule(self, train_number: str) -> ScheduleObservation: ...


class ScheduleRepository(Protocol):
    def latest(self, train_number: str) -> StoredSchedule | None: ...

    def save(self, record: StoredSchedule) -> None: ...
