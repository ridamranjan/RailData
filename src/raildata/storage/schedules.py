import sqlite3
from contextlib import closing
from pathlib import Path

from raildata.domain.schedule import StoredSchedule


class SQLiteSchedules:
    def __init__(self, path: Path, dataset: str):
        self.path = path
        self.dataset = dataset

    def initialize(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path)) as connection, connection:
            connection.execute("PRAGMA journal_mode = WAL").fetchone()
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS schedule_versions (
                    dataset TEXT NOT NULL,
                    train_number TEXT NOT NULL,
                    version TEXT NOT NULL,
                    fetched_at REAL NOT NULL,
                    payload TEXT NOT NULL,
                    PRIMARY KEY (dataset, train_number, version)
                )
                """
            )
            connection.execute(
                """
                CREATE INDEX IF NOT EXISTS schedule_versions_latest
                ON schedule_versions (dataset, train_number, fetched_at DESC)
                """
            )

    def latest(self, train_number: str) -> StoredSchedule | None:
        with closing(sqlite3.connect(self.path)) as connection:
            row = connection.execute(
                """
                SELECT payload FROM schedule_versions
                WHERE dataset = ? AND train_number = ?
                ORDER BY fetched_at DESC, version DESC
                LIMIT 1
                """,
                (self.dataset, train_number),
            ).fetchone()
        return StoredSchedule.model_validate_json(row[0]) if row else None

    def save(self, record: StoredSchedule) -> None:
        with closing(sqlite3.connect(self.path)) as connection, connection:
            connection.execute(
                """
                INSERT INTO schedule_versions (dataset, train_number, version, fetched_at, payload)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (dataset, train_number, version) DO UPDATE SET
                    fetched_at = excluded.fetched_at,
                    payload = excluded.payload
                WHERE excluded.fetched_at >= schedule_versions.fetched_at
                """,
                (
                    self.dataset,
                    record.observation.schedule.train_number,
                    record.version,
                    record.fetched_at.timestamp(),
                    record.model_dump_json(),
                ),
            )
