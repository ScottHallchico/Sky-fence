"""SQLite database initialization and connection management."""

from pathlib import Path
import sqlite3
import threading


def resolve_sqlite_path(database_url: str) -> str:
    """Convert a sqlite:/// URL into a local filesystem path or :memory:."""
    if database_url == "sqlite:///:memory:":
        return ":memory:"
    if database_url.startswith("sqlite:///"):
        raw = database_url.removeprefix("sqlite:///")
        path = Path(raw)
        path.parent.mkdir(parents=True, exist_ok=True)
        return str(path)
    return database_url


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS scenarios (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    seed INTEGER NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS drones (
    id TEXT PRIMARY KEY,
    scenario_id TEXT NOT NULL,
    twin_id TEXT,
    asset_id TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS state_samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scenario_id TEXT NOT NULL,
    drone_id TEXT NOT NULL,
    frame INTEGER NOT NULL,
    timestamp REAL NOT NULL,
    ground_truth_json TEXT NOT NULL,
    observation_json TEXT NOT NULL,
    estimate_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS incidents (
    id TEXT PRIMARY KEY,
    scenario_id TEXT NOT NULL,
    drone_id TEXT NOT NULL,
    severity TEXT NOT NULL,
    status TEXT NOT NULL,
    title TEXT NOT NULL,
    reason_codes_json TEXT NOT NULL,
    evidence_json TEXT NOT NULL,
    explanation_text TEXT,
    explanation_source TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cyberwave_alerts (
    incident_id TEXT PRIMARY KEY,
    alert_id TEXT,
    sync_status TEXT NOT NULL,
    last_error TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS model_versions (
    id TEXT PRIMARY KEY,
    dataset_version TEXT NOT NULL,
    model_path TEXT NOT NULL,
    metrics_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    incident_id TEXT,
    scenario_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS prune_receipts (
    incident_id TEXT PRIMARY KEY,
    receipt_id TEXT NOT NULL,
    receipt_json TEXT NOT NULL,
    verification_status TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
"""


class SQLiteDatabase:
    """Thread-safe SQLite wrapper suitable for local hackathon persistence."""

    def __init__(self, database_url: str = "sqlite:///./skyfence.db") -> None:
        self.db_path = resolve_sqlite_path(database_url)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.executescript(SCHEMA_SQL)
            self._conn.commit()

    def execute(self, sql: str, params: tuple = ()) -> None:
        """Execute a write query safely under lock."""
        with self._lock:
            self._conn.execute(sql, params)
            self._conn.commit()

    def fetchall(self, sql: str, params: tuple = ()) -> list[dict]:
        """Execute a read query and return row dictionaries."""
        with self._lock:
            cur = self._conn.execute(sql, params)
            rows = cur.fetchall()
            return [dict(row) for row in rows]

    def close(self) -> None:
        """Close the SQLite connection."""
        with self._lock:
            self._conn.close()
