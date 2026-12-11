import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock

from fastapi.testclient import TestClient

from raildata.adapter.ntes import (
    NtesInvalidTrainNumber,
    NtesSchedulePayloadError,
    NtesScheduleSource,
    NtesScheduleTimeout,
    NtesScheduleTransportError,
)
from raildata.api.app import create_app


class NtesScheduleTests(unittest.TestCase):
    def setUp(self):
        self.payload = {
            "TrainNumber": "01234",
            "TrainName": "Synthetic Overnight Express",
            "Source": "DEMO1",
            "Destination": "DEMO3",
            "DaysOfRun": "Mon, Wed",
            "stations": [
                {"Sr": "2", "StationCode": "DEMO2", "StationName": "Synthetic Junction",
                 "Day": "2", "STA": "23:55", "STD": "00:05", "Halt": "10", "Distance": "42.5"},
                {"Sr": "1", "StationCode": "DEMO1", "Day": "1", "STA": "Source",
                 "STD": "23:00", "Distance": "0"},
                {"Sr": "3", "StationCode": "DEMO3", "Day": "2", "STA": "01:20",
                 "STD": "Destination"},
            ],
        }
        self.fetch = Mock(return_value=self.payload)
        self.source = NtesScheduleSource(self.fetch, license_notice="Synthetic test data")

    def test_normalizes_overnight_schedule_and_missing_values(self):
        observation = self.source.fetch_schedule("01234")
        schedule = observation.schedule
        self.assertEqual(schedule.train_number, "01234")
        self.assertEqual(schedule.train_name, "Synthetic Overnight Express")
        self.assertEqual(schedule.running_days, ("mon", "wed"))
        self.assertEqual((schedule.origin_code, schedule.destination_code), ("DEMO1", "DEMO3"))
        self.assertEqual([stop.sequence for stop in schedule.stops], [1, 2, 3])
        first, junction, last = schedule.stops
        self.assertEqual(junction.station_name, "Synthetic Junction")
        self.assertEqual(junction.halt_minutes, 10)
        self.assertIsNone(first.arrival)
        self.assertIsNone(last.departure)
        self.assertEqual(first.cumulative_distance_km, 0)
        self.assertEqual(junction.cumulative_distance_km, 42.5)
        self.assertIsNone(last.cumulative_distance_km)
        self.assertEqual(junction.arrival.day_offset, 0)
        self.assertEqual(junction.departure.day_offset, 1)
        self.assertEqual(observation.source, "Indian Railways NTES")
        self.assertIsNone(observation.observed_at)

    def test_invalid_train_number_never_calls_transport(self):
        with self.assertRaises(NtesInvalidTrainNumber):
            self.source.fetch_schedule("12A34")
        self.fetch.assert_not_called()

    def test_transport_errors_have_distinct_types(self):
        for failure, error in (
            (TimeoutError(), NtesScheduleTimeout),
            (ConnectionError(), NtesScheduleTransportError),
        ):
            with self.subTest(error=error):
                self.fetch.side_effect = failure
                with self.assertRaises(error):
                    self.source.fetch_schedule("01234")

    def test_malformed_and_mismatched_responses(self):
        for payload in ({}, {"AlertMsg": "Unknown alert"}, {**self.payload, "TrainNumber": "12345"}):
            with self.subTest(payload=payload):
                self.fetch.return_value = payload
                with self.assertRaises(NtesSchedulePayloadError):
                    self.source.fetch_schedule("01234")

    def test_existing_schedule_endpoint_with_injected_fixture_transport(self):
        with TemporaryDirectory() as directory:
            app = create_app(
                database_path=Path(directory) / "raildata.sqlite3",
                schedule_source=self.source,
                source_namespace="ntes-fixture",
            )
            with TestClient(app) as client:
                route = "/api/v1/trains/01234/schedule"
                response = client.get(route)
                self.assertEqual(response.status_code, 200)
                result = response.json()
                self.assertEqual(result["sources"], [
                    {"name": "Indian Railways NTES", "license": "Synthetic test data"}
                ])
                self.assertTrue(result["fetched_at"])
                self.assertEqual(result["data"]["stops"][1]["departure"]["day_offset"], 1)
                self.assertTrue(client.get(route).json()["cached"])
                self.assertEqual(client.get("/api/v1/trains/abc/schedule").status_code, 422)
                self.assertEqual(
                    set(client.get("/openapi.json").json()["paths"]),
                    {"/api/v1/trains/{number}/schedule"},
                )
                self.fetch.assert_called_once_with("01234")
