"""Adaption synthetic-data integration and schema validation helpers."""

from dataclasses import dataclass
import hashlib
import logging
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

logger = logging.getLogger(__name__)


class ValidatedRiskDatasetRow(BaseModel):
    """Strict schema every synthetic training row must satisfy before model training."""

    model_config = ConfigDict(extra="forbid")

    scenario_id: str = Field(min_length=1)
    seed: int = Field(ge=0)
    distance_to_protected_zone: float = Field(ge=0.0, le=1000.0, allow_inf_nan=False)
    zone_entry: bool
    direction_change_rate: float = Field(ge=0.0, le=50.0, allow_inf_nan=False)
    speed_variability: float = Field(ge=0.0, le=50.0, allow_inf_nan=False)
    telemetry_dropout_ratio: float = Field(ge=0.0, le=1.0, allow_inf_nan=False)
    estimator_uncertainty: float = Field(ge=0.0, le=200.0, allow_inf_nan=False)
    time_in_restricted_s: float = Field(ge=0.0, le=3600.0, allow_inf_nan=False)
    label: Literal["routine", "needs_review", "high_operational_risk"]

    def validate_consistency(self) -> None:
        """Reject contradictory labels (e.g. inside restricted zone marked routine)."""
        if self.zone_entry and self.label == "routine":
            raise ValueError(
                "Contradictory row: zone_entry=True cannot carry label='routine'"
            )
        if not self.zone_entry and self.distance_to_protected_zone > 60.0 and (
            self.telemetry_dropout_ratio < 0.1 and self.label == "high_operational_risk"
        ):
            raise ValueError(
                "Contradictory row: distant steady flight marked high_operational_risk"
            )

    def dedupe_key(self) -> str:
        """Return rounded canonical signature for duplicate/near-duplicate filtering."""
        sig = (
            f"{self.label}|{round(self.distance_to_protected_zone, 1)}|"
            f"{self.zone_entry}|{round(self.direction_change_rate, 1)}|"
            f"{round(self.speed_variability, 1)}|"
            f"{round(self.telemetry_dropout_ratio, 2)}|"
            f"{round(self.estimator_uncertainty, 1)}"
        )
        return hashlib.sha1(sig.encode("utf-8")).hexdigest()


def validate_and_deduplicate_rows(
    raw_rows: list[dict[str, Any]],
) -> tuple[list[ValidatedRiskDatasetRow], int]:
    """Validate rows against schema + consistency rules and remove near-duplicates."""
    valid: list[ValidatedRiskDatasetRow] = []
    seen_keys: set[str] = set()
    rejected = 0

    for row in raw_rows:
        try:
            parsed = ValidatedRiskDatasetRow.model_validate(row)
            parsed.validate_consistency()
        except (ValidationError, ValueError):
            rejected += 1
            continue

        key = parsed.dedupe_key()
        if key in seen_keys:
            rejected += 1
            continue
        seen_keys.add(key)
        valid.append(parsed)

    return valid, rejected


@dataclass(slots=True)
class AdaptionStatus:
    """Status summary surfaced by /integrations/status."""

    configured: bool
    status: str  # "connected" | "fallback" | "degraded"
    dataset_source: str
    model_loaded: bool
    last_error: str | None = None


class AdaptionClientWrapper:
    """Thin wrapper around the Adaption SDK with honest fallback tracking."""

    def __init__(self, api_key: str = "") -> None:
        self._api_key = api_key.strip()
        self.status = AdaptionStatus(
            configured=bool(self._api_key),
            status="fallback" if not self._api_key else "configured",
            dataset_source="simulator_structured",
            model_loaded=False,
        )

    def probe_connection(self) -> AdaptionStatus:
        """Check Adaption API connectivity without consuming generation credits."""
        if not self._api_key:
            self.status.status = "fallback"
            self.status.last_error = "ADAPTION_API_KEY not set; using simulator dataset"
            return self.status

        try:
            from adaption import Adaption

            client = Adaption(api_key=self._api_key, timeout=6.0)
            # Estimate or list datasets (read-only / zero-cost check)
            client.datasets.list()
            client.close()
            self.status.status = "connected"
            self.status.last_error = None
        except Exception as exc:
            self.status.status = "degraded"
            self.status.last_error = str(exc)
            logger.warning("Adaption API probe failed (using fallback): %s", exc)
        return self.status

    def invent_scenario_specifications(
        self,
        *,
        rows: int = 12,
        estimate_only: bool = True,
    ) -> dict[str, Any]:
        """Call Adaption datasets.invent() to generate or estimate scenario briefs."""
        if not self._api_key:
            return {
                "status": "fallback",
                "reason": "ADAPTION_API_KEY not configured",
            }
        from adaption import Adaption

        client = Adaption(api_key=self._api_key, timeout=15.0)
        try:
            res = client.datasets.invent(
                name="skyfence-airspace-scenarios",
                training_type="instruction_dataset",
                domains=["safety_monitoring", "autonomous_systems"],
                rows=rows,
                dataset_prompt=(
                    "Generate diverse virtual drone flight scenario descriptions over a "
                    "fictional regional airport with observable behaviours: routine perimeter "
                    "patrol, boundary approach, restricted corridor entry, altitude violation, "
                    "and telemetry dropout recovery. Label each scenario strictly as routine, "
                    "needs_review, or high_operational_risk."
                ),
                estimate=estimate_only,
            )
            self.status.status = "connected"
            return res.model_dump()
        finally:
            client.close()
