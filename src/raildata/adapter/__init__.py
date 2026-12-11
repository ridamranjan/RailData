from raildata.domain.contracts import ScheduleSource
from raildata.domain.schedule import ScheduleObservation


class RailwayDataAdapter:
    def __init__(self, schedule_source: ScheduleSource):
        self.schedule_source = schedule_source

    def fetch_schedule(self, train_number: str) -> ScheduleObservation:
        return self.schedule_source.fetch_schedule(train_number)
