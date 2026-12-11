import json
from pathlib import Path

from raildata.domain.contracts import ScheduleNotFound, ScheduleUnavailable
from raildata.domain.schedule import ScheduleObservation


class LocalTimetable:
    def __init__(self, path: Path | None):
        self.path = path

    def fetch_schedule(self, train_number: str) -> ScheduleObservation:
        if self.path is None:
            raise ScheduleUnavailable("No timetable dataset is configured")
        try:
            records = json.loads(self.path.read_text(encoding="utf-8"))
            if not isinstance(records, dict):
                raise ValueError("Expected an object keyed by train number")
            if train_number not in records:
                raise ScheduleNotFound(train_number)
            record = ScheduleObservation.model_validate(records[train_number])
            if record.schedule.train_number != train_number:
                raise ValueError("Timetable key and train number differ")
        except (OSError, ValueError) as exc:
            raise ScheduleUnavailable("The timetable dataset could not be read or validated") from exc
        return record
