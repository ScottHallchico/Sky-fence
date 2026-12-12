"""Incident lifecycle manager with deduplication and deterministic explanations."""

from collections import deque
from typing import Any

from app.airspace.geofence import GeofenceEvaluation
from app.airspace.risk import RiskAssessment, RiskLevel
from app.estimation.kalman import EstimatedState
from app.incidents.models import (
    IncidentRecord,
    IncidentSeverity,
    IncidentStatus,
    TimelineEvent,
    VirtualResponseAction,
)

INCIDENT_COOLDOWN_SIM_S = 8.0


def build_rule_explanation(
    reason_codes: list[str],
    min_distance_m: float,
    uncertainty_m: float,
    holding_zone_id: str,
) -> str:
    """Generate a transparent rule-based operational explanation for an incident."""
    parts: list[str] = []
    if "PROTECTED_ZONE_ENTRY" in reason_codes:
        parts.append(
            "Estimated drone trajectory entered a restricted airport corridor."
        )
    elif "PROTECTED_ZONE_APPROACH" in reason_codes:
        parts.append(
            f"Estimated track is within {min_distance_m:.1f} m of a protected zone boundary."
        )
    if "CAUTION_ZONE_ENTRY" in reason_codes:
        parts.append("Drone entered the terminal/apron caution sector.")
    if "ALTITUDE_BAND_VIOLATION" in reason_codes:
        parts.append("Estimated altitude exceeded the 120 m local ceiling.")
    if "TELEMETRY_LOSS" in reason_codes:
        parts.append("Repeated telemetry observation dropouts detected.")
    if "TRACK_UNCERTAINTY_HIGH" in reason_codes:
        parts.append(
            f"Kalman estimator uncertainty rose to {uncertainty_m:.1f} m radius."
        )
    if not parts:
        parts.append("Operational risk threshold exceeded based on observed kinematics.")

    parts.append(
        f"Recommended non-contact response: alert operator and hold clear inside '{holding_zone_id}'."
    )
    return " ".join(parts)


class IncidentManager:
    """Manages local incidents, transitions, deduplication, and event timeline."""

    def __init__(self, cooldown_s: float = INCIDENT_COOLDOWN_SIM_S) -> None:
        self.cooldown_s = cooldown_s
        self._incidents: dict[str, IncidentRecord] = {}
        self._ordered_ids: list[str] = []
        self._timeline: deque[TimelineEvent] = deque(maxlen=250)
        self._incident_seq = 0
        self._event_seq = 0
        self._last_trigger_by_key: dict[tuple[str, str], float] = {}
        self._prev_reason_codes: set[str] = set()

    def reset_scenario_tracking(self) -> None:
        """Reset transient trigger state on scenario reset/switch."""
        self._last_trigger_by_key.clear()
        self._prev_reason_codes.clear()

    def record_event(
        self,
        *,
        event_type: str,
        scenario_id: str,
        timestamp: float,
        frame: int,
        severity: str,
        message: str,
        metadata: dict[str, Any] | None = None,
    ) -> TimelineEvent:
        """Append a chronological event to the bounded timeline."""
        self._event_seq += 1
        event = TimelineEvent(
            event_id=f"evt-{self._event_seq:05d}",
            event_type=event_type,
            scenario_id=scenario_id,
            timestamp=round(timestamp, 3),
            frame=frame,
            severity=severity,
            message=message,
            metadata=metadata or {},
        )
        self._timeline.appendleft(event)
        return event

    def evaluate_step(
        self,
        *,
        scenario_id: str,
        drone_id: str,
        timestamp: float,
        frame: int,
        estimate: EstimatedState,
        geofence: GeofenceEvaluation,
        risk: RiskAssessment,
    ) -> list[IncidentRecord]:
        """Create incidents when risk or geofence rules cross actionable thresholds."""
        created: list[IncidentRecord] = []
        current_codes = set(risk.reason_codes)

        # Log newly appearing geofence/telemetry reason transitions
        entered_codes = sorted(current_codes - self._prev_reason_codes)
        for code in entered_codes:
            self.record_event(
                event_type="geofence.trigger",
                scenario_id=scenario_id,
                timestamp=timestamp,
                frame=frame,
                severity="warning" if risk.level == RiskLevel.NEEDS_REVIEW else "high",
                message=f"Rule triggered: {code}",
                metadata={
                    "reason_code": code,
                    "min_distance_m": round(geofence.min_distance_to_protected_m, 2),
                    "uncertainty_m": round(estimate.uncertainty_radius_m, 2),
                },
            )
        self._prev_reason_codes = current_codes

        if risk.level == RiskLevel.ROUTINE or not risk.reason_codes:
            return created

        # Determine primary trigger signature for deduplication
        primary_code = risk.reason_codes[0]
        dedupe_key = (scenario_id, primary_code)

        # Avoid opening duplicate active incidents for the exact same active condition
        for existing in self._incidents.values():
            if (
                existing.scenario_id == scenario_id
                and existing.status != IncidentStatus.RESOLVED
                and primary_code in existing.reason_codes
            ):
                # Refresh evidence on existing unresolved incident without duplicating
                existing.updated_sim_time = round(timestamp, 3)
                existing.evidence["estimated_distance_to_zone"] = round(
                    geofence.min_distance_to_protected_m, 2
                )
                existing.evidence["estimator_uncertainty"] = round(
                    estimate.uncertainty_radius_m, 2
                )
                return created

        last_triggered = self._last_trigger_by_key.get(dedupe_key)
        if last_triggered is not None and (timestamp - last_triggered) < self.cooldown_s:
            return created

        self._last_trigger_by_key[dedupe_key] = timestamp
        self._incident_seq += 1
        inc_id = f"inc-{self._incident_seq:05d}"

        if risk.level == RiskLevel.HIGH_OPERATIONAL_RISK:
            severity = (
                IncidentSeverity.CRITICAL
                if "PROTECTED_ZONE_ENTRY" in risk.reason_codes
                else IncidentSeverity.HIGH
            )
        else:
            severity = IncidentSeverity.WARNING

        highlighted = list(
            dict.fromkeys(
                geofence.violated_zone_ids
                + geofence.approaching_zone_ids
                + geofence.caution_zone_ids
            )
        )
        explanation = build_rule_explanation(
            reason_codes=risk.reason_codes,
            min_distance_m=geofence.min_distance_to_protected_m,
            uncertainty_m=estimate.uncertainty_radius_m,
            holding_zone_id=geofence.recommended_holding_zone_id,
        )

        record = IncidentRecord(
            incident_id=inc_id,
            scenario_id=scenario_id,
            drone_id=drone_id,
            severity=severity,
            status=IncidentStatus.NEEDS_REVIEW,
            title=self._title_for_codes(risk.reason_codes),
            summary=explanation,
            reason_codes=list(risk.reason_codes),
            evidence={
                "estimated_distance_to_zone": round(
                    geofence.min_distance_to_protected_m, 2
                ),
                "estimator_uncertainty": round(estimate.uncertainty_radius_m, 2),
                "risk_score": risk.score,
                "telemetry_quality": (
                    "degraded"
                    if "TELEMETRY_LOSS" in risk.reason_codes
                    else "good"
                ),
                "classifier_second_opinion": risk.classifier_label,
                "classifier_confidence": risk.classifier_confidence,
            },
            response=VirtualResponseAction(
                response_type="operator_warning",
                human_authorization_required=True,
                recommended_holding_zone_id=geofence.recommended_holding_zone_id,
                highlighted_zone_ids=highlighted,
            ),
            created_sim_time=round(timestamp, 3),
            created_frame=frame,
            updated_sim_time=round(timestamp, 3),
            explanation_text=explanation,
            explanation_source="deterministic_rules",
        )

        self._incidents[inc_id] = record
        self._ordered_ids.insert(0, inc_id)
        created.append(record)

        self.record_event(
            event_type="incident.created",
            scenario_id=scenario_id,
            timestamp=timestamp,
            frame=frame,
            severity=severity.value,
            message=f"Incident {inc_id} created: {record.title}",
            metadata={
                "incident_id": inc_id,
                "reason_codes": record.reason_codes,
                "severity": severity.value,
            },
        )
        return created

    @staticmethod
    def _title_for_codes(reason_codes: list[str]) -> str:
        if "PROTECTED_ZONE_ENTRY" in reason_codes:
            return "Protected Airspace Incursion"
        if "PROTECTED_ZONE_APPROACH" in reason_codes:
            return "Protected Zone Boundary Approach"
        if "ALTITUDE_BAND_VIOLATION" in reason_codes:
            return "Altitude Ceiling Exceeded"
        if "CAUTION_ZONE_ENTRY" in reason_codes:
            return "Apron Caution Sector Entry"
        if "TELEMETRY_LOSS" in reason_codes:
            return "Telemetry Dropout / Track Degradation"
        return "Operational Risk Alert"

    def get(self, incident_id: str) -> IncidentRecord:
        """Return incident by ID or raise KeyError."""
        if incident_id not in self._incidents:
            raise KeyError(f"Incident '{incident_id}' not found")
        return self._incidents[incident_id]

    def list_incidents(self, scenario_id: str | None = None) -> list[IncidentRecord]:
        """List incidents newest-first, optionally filtered by scenario_id."""
        items = [self._incidents[iid] for iid in self._ordered_ids]
        if scenario_id is not None:
            items = [item for item in items if item.scenario_id == scenario_id]
        return items

    def list_timeline(
        self, scenario_id: str | None = None, limit: int = 80
    ) -> list[TimelineEvent]:
        """Return recent chronological timeline events."""
        events = list(self._timeline)
        if scenario_id is not None:
            events = [evt for evt in events if evt.scenario_id == scenario_id]
        return events[:limit]

    def acknowledge(
        self, incident_id: str, sim_time: float, frame: int
    ) -> IncidentRecord:
        """Transition an incident from needs_review to acknowledged."""
        record = self.get(incident_id)
        if record.status == IncidentStatus.RESOLVED:
            raise ValueError(
                f"Cannot acknowledge resolved incident '{incident_id}'"
            )
        if record.status == IncidentStatus.NEEDS_REVIEW:
            record.status = IncidentStatus.ACKNOWLEDGED
            record.acknowledged_at_sim_time = round(sim_time, 3)
            record.updated_sim_time = round(sim_time, 3)
            self.record_event(
                event_type="incident.acknowledged",
                scenario_id=record.scenario_id,
                timestamp=sim_time,
                frame=frame,
                severity="info",
                message=f"Operator acknowledged {incident_id}",
                metadata={"incident_id": incident_id},
            )
        return record

    def resolve(
        self, incident_id: str, sim_time: float, frame: int
    ) -> IncidentRecord:
        """Transition an incident (needs_review or acknowledged) to resolved."""
        record = self.get(incident_id)
        if record.status != IncidentStatus.RESOLVED:
            record.status = IncidentStatus.RESOLVED
            record.resolved_at_sim_time = round(sim_time, 3)
            record.updated_sim_time = round(sim_time, 3)
            self.record_event(
                event_type="incident.resolved",
                scenario_id=record.scenario_id,
                timestamp=sim_time,
                frame=frame,
                severity="info",
                message=f"Operator resolved {incident_id}",
                metadata={"incident_id": incident_id},
            )
        return record
