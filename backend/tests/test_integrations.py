"""Tests for Cyberwave cost guard/idempotency, Adaption validation, and Prune fallback."""

import asyncio
from unittest.mock import MagicMock

import pytest

from app.incidents.models import (
    IncidentRecord,
    IncidentSeverity,
    IncidentStatus,
    VirtualResponseAction,
)
from app.integrations.adaption import validate_and_deduplicate_rows
from app.integrations.cyberwave import CyberwaveCostGuardError, CyberwaveTwinAdapter
from app.integrations.prune import PruneGovernanceAdapter, _extract_gemini_text
from app.persistence.database import SQLiteDatabase
from app.persistence.repositories import SkyFenceRepository


def _sample_incident(incident_id: str = "inc-00001") -> IncidentRecord:
    return IncidentRecord(
        incident_id=incident_id,
        scenario_id="airport-demo-01",
        drone_id="rogue-01",
        severity=IncidentSeverity.HIGH,
        status=IncidentStatus.NEEDS_REVIEW,
        title="Protected Zone Boundary Approach",
        summary="Track within 15m of Runway 36 corridor.",
        reason_codes=["PROTECTED_ZONE_APPROACH"],
        evidence={"estimated_distance_to_zone": 15.0},
        response=VirtualResponseAction(highlighted_zone_ids=["zone-runway-core"]),
        created_sim_time=5.0,
        created_frame=150,
        updated_sim_time=5.0,
    )


def test_cyberwave_cost_guard_blocks_billable_modes() -> None:
    adapter = CyberwaveTwinAdapter(
        api_key="dummy-key",
        mode="simulation",
        enabled=True,
    )
    with pytest.raises(CyberwaveCostGuardError):
        adapter._assert_cost_guard()


def test_cyberwave_alert_creation_is_idempotent() -> None:
    db = SQLiteDatabase("sqlite:///:memory:")
    repo = SkyFenceRepository(db)
    adapter = CyberwaveTwinAdapter(
        api_key="dummy-key",
        mode="playground",
        enabled=True,
        repo=repo,
    )
    mock_alert = MagicMock()
    mock_alert.uuid = "alert-uuid-1234"
    mock_twin = MagicMock()
    mock_twin.alerts.create.return_value = mock_alert
    adapter._twin = mock_twin

    inc = _sample_incident("inc-00042")
    first_id = asyncio.run(adapter.create_alert(inc))
    second_id = asyncio.run(adapter.create_alert(inc))

    assert first_id == "alert-uuid-1234"
    assert second_id == "alert-uuid-1234"
    assert mock_twin.alerts.create.call_count == 1
    db.close()


def test_adaption_dataset_schema_validation_rejects_contradictions_and_dupes() -> None:
    base_row = {
        "scenario_id": "sc-1",
        "seed": 10,
        "distance_to_protected_zone": 0.0,
        "zone_entry": True,
        "direction_change_rate": 0.4,
        "speed_variability": 0.3,
        "telemetry_dropout_ratio": 0.05,
        "estimator_uncertainty": 1.4,
        "time_in_restricted_s": 2.0,
        "label": "high_operational_risk",
    }
    contradictory = {**base_row, "label": "routine"}
    malformed = {**base_row, "telemetry_dropout_ratio": 2.5}

    valid, rejected = validate_and_deduplicate_rows(
        [base_row, dict(base_row), contradictory, malformed]
    )
    assert len(valid) == 1
    assert rejected == 3


def test_prune_adapter_falls_back_gracefully_without_key() -> None:
    adapter = PruneGovernanceAdapter(prune_api_key="")
    inc = _sample_incident("inc-00009")
    res = adapter.explain_incident_sync(inc)

    assert res["used_prune"] is False
    assert res["source"] == "deterministic_rules"
    assert res["verification_status"] == "fallback"
    assert inc.summary in res["explanation"]


def test_extract_gemini_text_handles_candidates_payload() -> None:
    payload = {
        "candidates": [
            {
                "content": {
                    "parts": [{"text": "Sentence one. Sentence two."}],
                    "role": "model",
                }
            }
        ]
    }
    assert _extract_gemini_text(payload) == "Sentence one. Sentence two."

