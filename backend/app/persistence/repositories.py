"""Repository helpers for persisting scenarios, incidents, alerts, and receipts."""

import json
from typing import Any

from app.incidents.models import IncidentRecord, TimelineEvent
from app.persistence.database import SQLiteDatabase


class SkyFenceRepository:
    """High-level persistence operations backed by SQLiteDatabase."""

    def __init__(self, db: SQLiteDatabase) -> None:
        self.db = db

    def upsert_scenario(
        self, scenario_id: str, name: str, seed: int, status: str
    ) -> None:
        self.db.execute(
            """
            INSERT INTO scenarios (id, name, seed, status)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                seed = excluded.seed,
                status = excluded.status
            """,
            (scenario_id, name, seed, status),
        )

    def upsert_drone_twin(
        self,
        drone_id: str,
        scenario_id: str,
        twin_id: str | None,
        asset_id: str | None,
    ) -> None:
        self.db.execute(
            """
            INSERT INTO drones (id, scenario_id, twin_id, asset_id)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                scenario_id = excluded.scenario_id,
                twin_id = COALESCE(excluded.twin_id, drones.twin_id),
                asset_id = COALESCE(excluded.asset_id, drones.asset_id),
                updated_at = CURRENT_TIMESTAMP
            """,
            (drone_id, scenario_id, twin_id, asset_id),
        )

    def insert_state_sample(
        self,
        *,
        scenario_id: str,
        drone_id: str,
        frame: int,
        timestamp: float,
        ground_truth: dict[str, Any],
        observation: dict[str, Any],
        estimate: dict[str, Any],
    ) -> None:
        self.db.execute(
            """
            INSERT INTO state_samples (
                scenario_id, drone_id, frame, timestamp,
                ground_truth_json, observation_json, estimate_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                scenario_id,
                drone_id,
                frame,
                timestamp,
                json.dumps(ground_truth),
                json.dumps(observation),
                json.dumps(estimate),
            ),
        )

    def upsert_incident(self, record: IncidentRecord) -> None:
        self.db.execute(
            """
            INSERT INTO incidents (
                id, scenario_id, drone_id, severity, status, title,
                reason_codes_json, evidence_json, explanation_text, explanation_source
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                severity = excluded.severity,
                status = excluded.status,
                reason_codes_json = excluded.reason_codes_json,
                evidence_json = excluded.evidence_json,
                explanation_text = excluded.explanation_text,
                explanation_source = excluded.explanation_source,
                updated_at = CURRENT_TIMESTAMP
            """,
            (
                record.incident_id,
                record.scenario_id,
                record.drone_id,
                record.severity.value,
                record.status.value,
                record.title,
                json.dumps(record.reason_codes),
                json.dumps(record.evidence),
                record.explanation_text,
                record.explanation_source,
            ),
        )

    def upsert_cyberwave_alert(
        self,
        incident_id: str,
        alert_id: str | None,
        sync_status: str,
        last_error: str | None = None,
    ) -> None:
        self.db.execute(
            """
            INSERT INTO cyberwave_alerts (incident_id, alert_id, sync_status, last_error)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(incident_id) DO UPDATE SET
                alert_id = COALESCE(excluded.alert_id, cyberwave_alerts.alert_id),
                sync_status = excluded.sync_status,
                last_error = excluded.last_error,
                updated_at = CURRENT_TIMESTAMP
            """,
            (incident_id, alert_id, sync_status, last_error),
        )

    def upsert_prune_receipt(
        self,
        incident_id: str,
        receipt_id: str,
        receipt: dict[str, Any],
        verification_status: str,
    ) -> None:
        self.db.execute(
            """
            INSERT INTO prune_receipts (
                incident_id, receipt_id, receipt_json, verification_status
            )
            VALUES (?, ?, ?, ?)
            ON CONFLICT(incident_id) DO UPDATE SET
                receipt_id = excluded.receipt_id,
                receipt_json = excluded.receipt_json,
                verification_status = excluded.verification_status
            """,
            (incident_id, receipt_id, json.dumps(receipt), verification_status),
        )

    def insert_audit_event(
        self, event: TimelineEvent, incident_id: str | None = None
    ) -> None:
        self.db.execute(
            """
            INSERT OR IGNORE INTO audit_events (
                id, incident_id, scenario_id, event_type, payload_json
            )
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                event.event_id,
                incident_id or event.metadata.get("incident_id"),
                event.scenario_id,
                event.event_type,
                json.dumps({"message": event.message, **event.metadata}),
            ),
        )

    def upsert_model_version(
        self,
        model_id: str,
        dataset_version: str,
        model_path: str,
        metrics: dict[str, Any],
    ) -> None:
        self.db.execute(
            """
            INSERT INTO model_versions (id, dataset_version, model_path, metrics_json)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                dataset_version = excluded.dataset_version,
                model_path = excluded.model_path,
                metrics_json = excluded.metrics_json
            """,
            (model_id, dataset_version, model_path, json.dumps(metrics)),
        )

    def list_audit_events(self, limit: int = 50) -> list[dict[str, Any]]:
        return self.db.fetchall(
            "SELECT * FROM audit_events ORDER BY rowid DESC LIMIT ?",
            (limit,),
        )

    def list_prune_receipts(self) -> list[dict[str, Any]]:
        return self.db.fetchall(
            "SELECT * FROM prune_receipts ORDER BY created_at DESC"
        )
