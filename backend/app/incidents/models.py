"""Domain models for airspace incidents, safe responses, and timeline events."""

from dataclasses import dataclass, field
from enum import Enum
from typing import Any


class IncidentStatus(str, Enum):
    """Lifecycle states per SkyFence Architecture Section 5.8."""

    NEEDS_REVIEW = "needs_review"
    ACKNOWLEDGED = "acknowledged"
    RESOLVED = "resolved"


class IncidentSeverity(str, Enum):
    """Operational severity mapped to Cyberwave and UI alert badges."""

    INFO = "info"
    WARNING = "warning"
    HIGH = "high"
    CRITICAL = "critical"


@dataclass(slots=True)
class VirtualResponseAction:
    """Non-contact operator-supervised virtual response recommendation."""

    response_type: str = "operator_warning"
    human_authorization_required: bool = True
    recommended_holding_zone_id: str = "zone-holding-sw"
    highlighted_zone_ids: list[str] = field(default_factory=list)


@dataclass(slots=True)
class IncidentRecord:
    """Authoritative local incident record (persisted independently of remote APIs)."""

    incident_id: str
    scenario_id: str
    drone_id: str
    severity: IncidentSeverity
    status: IncidentStatus
    title: str
    summary: str
    reason_codes: list[str]
    evidence: dict[str, Any]
    response: VirtualResponseAction
    created_sim_time: float
    created_frame: int
    updated_sim_time: float
    acknowledged_at_sim_time: float | None = None
    resolved_at_sim_time: float | None = None
    cyberwave_alert_id: str | None = None
    cyberwave_sync_status: str = "pending"
    explanation_text: str | None = None
    explanation_source: str = "deterministic_rules"
    prune_receipt_id: str | None = None
    prune_verification_status: str | None = None


@dataclass(frozen=True, slots=True)
class TimelineEvent:
    """Chronological audit/timeline event surfaced in the control room UI."""

    event_id: str
    event_type: str
    scenario_id: str
    timestamp: float
    frame: int
    severity: str
    message: str
    metadata: dict[str, Any] = field(default_factory=dict)
