import json
import sqlite3
import unittest
from contextlib import closing
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient

from raildata.api.app import create_app

ROUTE = "/api/v1/trains/01234/schedule"
FIXTURE = Path(__file__).parent / "fixtures" / "timetable.json"


class ScheduleApiTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.timetable = Path(directory) / "timetable.json"
        self.database = Path(directory) / "raildata.sqlite3"
        self.timetable.write_bytes(FIXTURE.read_bytes())

    def client(self, *, expire_immediately=False):
        return TestClient(
            create_app(
                timetable_path=self.timetable,
                database_path=self.database,
                cache_ttl=timedelta(hours=0 if expire_immediately else 24),
            )
        )

    def test_schedule_is_normalized_cached_and_restored_after_restart(self):
        with self.client() as client:
            paths = client.get("/openapi.json").json()["paths"]
            self.assertEqual(set(paths), {"/api/v1/trains/{number}/schedule"})
            response = client.get(ROUTE)
            self.assertEqual(response.status_code, 200)
            result = response.json()
            self.assertEqual(result["data"]["train_number"], "01234")
            self.assertEqual(result["data"]["timezone"], "Asia/Kolkata")
            first, last = result["data"]["stops"]
            self.assertIsNone(first["arrival"])
            self.assertEqual(first["departure"]["day_offset"], 0)
            self.assertEqual(last["arrival"]["day_offset"], 1)
            self.assertIsNone(last["departure"])
            self.assertEqual(result["sources"][0]["name"], "RailData synthetic fixture")
            self.assertFalse(result["cached"])
            self.assertTrue(client.get(ROUTE).json()["cached"])

        self.timetable.unlink()
        with self.client() as restarted:
            restored = restarted.get(ROUTE).json()
            self.assertTrue(restored["cached"])
            self.assertEqual(restored["data"], result["data"])
            self.assertEqual(restored["fetched_at"], result["fetched_at"])

    def test_refresh_versions_and_stale_fallback(self):
        with self.client(expire_immediately=True) as client:
            original = client.get(ROUTE).json()
            changed = json.loads(self.timetable.read_bytes())
            arrival = changed["01234"]["schedule"]["stops"][1]["arrival"]
            arrival["time"] = "00:20"
            self.timetable.write_text(json.dumps(changed), encoding="utf-8")
            updated = client.get(ROUTE).json()
            self.assertNotEqual(original["data"]["version"], updated["data"]["version"])
            arrival["day_offset"] = 0
            self.timetable.write_text(json.dumps(changed), encoding="utf-8")
            stale = client.get(ROUTE).json()
            self.assertEqual(stale["freshness"], "stale")
            self.assertTrue(stale["fallback_used"])
            self.assertEqual(stale["data"], updated["data"])
            self.timetable.write_text("{}", encoding="utf-8")
            self.assertEqual(client.get(ROUTE).status_code, 404)

        with closing(sqlite3.connect(self.database)) as connection:
            count = connection.execute("SELECT COUNT(*) FROM schedule_versions").fetchone()
            self.assertEqual(count, (2,))
            self.assertEqual(connection.execute("PRAGMA journal_mode").fetchone(), ("wal",))

    def test_invalid_unknown_and_unavailable_are_distinct(self):
        with self.client() as client:
            self.assertEqual(client.get("/api/v1/trains/abc/schedule").status_code, 422)
            self.assertEqual(client.get("/api/v1/trains/99999/schedule").status_code, 404)
            self.timetable.unlink()
            response = client.get(ROUTE)
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json()["error"]["code"], "schedule_unavailable")
