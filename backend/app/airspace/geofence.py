"""Deterministic geofence evaluation over estimated drone track and uncertainty."""

from dataclasses import dataclass

from app.airspace.zones import AirspaceZone, ZoneType, get_default_zones
from app.estimation.kalman import EstimatedState
from app.simulation.state import Vector3

ALTITUDE_BAND_MAX_M = 120.0
HIGH_UNCERTAINTY_THRESHOLD_M = 6.5
TELEMETRY_LOSS_DROPS_THRESHOLD = 4


@dataclass(frozen=True, slots=True)
class ZoneCheckStatus:
    """Per-zone distance and status for UI highlighting."""

    zone_id: str
    name: str
    zone_type: ZoneType
    distance_m: float
    inside: bool
    approaching: bool


@dataclass(frozen=True, slots=True)
class GeofenceEvaluation:
    """Result of deterministic geofence checks at one simulation step."""

    zone_statuses: list[ZoneCheckStatus]
    violated_zone_ids: list[str]
    approaching_zone_ids: list[str]
    caution_zone_ids: list[str]
    min_distance_to_protected_m: float
    reason_codes: list[str]
    recommended_holding_zone_id: str


class GeofenceEngine:
    """Evaluates protected-zone incursion and approach rules on estimated state."""

    def __init__(
        self,
        zones: list[AirspaceZone] | None = None,
        lookahead_s: float = 2.5,
        altitude_band_max_m: float = ALTITUDE_BAND_MAX_M,
    ) -> None:
        self.zones = zones if zones is not None else get_default_zones()
        self.lookahead_s = lookahead_s
        self.altitude_band_max_m = altitude_band_max_m

    def evaluate(
        self,
        estimate: EstimatedState,
        consecutive_drops: int = 0,
    ) -> GeofenceEvaluation:
        """Check estimated position, uncertainty, and projected path against zones."""
        pos = estimate.position
        vel = estimate.velocity
        projected = Vector3(
            x=pos.x + vel.x * self.lookahead_s,
            y=pos.y + vel.y * self.lookahead_s,
            z=max(0.0, pos.z + vel.z * self.lookahead_s),
        )
        uncertainty_margin = min(8.0, estimate.uncertainty_radius_m * 0.5)

        statuses: list[ZoneCheckStatus] = []
        violated_ids: list[str] = []
        approaching_ids: list[str] = []
        caution_ids: list[str] = []
        reason_codes: list[str] = []
        min_protected_dist = float("inf")
        holding_id = "zone-holding-sw"

        for zone in self.zones:
            if not zone.active:
                continue
            if zone.zone_type == ZoneType.HOLDING:
                holding_id = zone.zone_id

            dist = zone.distance_to_point(pos)
            proj_dist = zone.distance_to_point(projected)
            inside = dist <= 0.0
            approaching = (
                not inside
                and zone.zone_type != ZoneType.HOLDING
                and (
                    (dist - uncertainty_margin) <= zone.approach_buffer_m
                    or proj_dist <= zone.approach_buffer_m * 0.65
                )
            )

            statuses.append(
                ZoneCheckStatus(
                    zone_id=zone.zone_id,
                    name=zone.name,
                    zone_type=zone.zone_type,
                    distance_m=dist,
                    inside=inside,
                    approaching=approaching,
                )
            )

            if zone.zone_type == ZoneType.PROTECTED:
                min_protected_dist = min(min_protected_dist, dist)
                if inside:
                    violated_ids.append(zone.zone_id)
                elif approaching:
                    approaching_ids.append(zone.zone_id)
            elif zone.zone_type == ZoneType.CAUTION and inside:
                caution_ids.append(zone.zone_id)

        if violated_ids:
            reason_codes.append("PROTECTED_ZONE_ENTRY")
        if approaching_ids:
            reason_codes.append("PROTECTED_ZONE_APPROACH")
        if caution_ids:
            reason_codes.append("CAUTION_ZONE_ENTRY")
        if pos.z > self.altitude_band_max_m:
            reason_codes.append("ALTITUDE_BAND_VIOLATION")
        if consecutive_drops >= TELEMETRY_LOSS_DROPS_THRESHOLD:
            reason_codes.append("TELEMETRY_LOSS")
        if estimate.uncertainty_radius_m >= HIGH_UNCERTAINTY_THRESHOLD_M:
            reason_codes.append("TRACK_UNCERTAINTY_HIGH")

        if min_protected_dist == float("inf"):
            min_protected_dist = 999.0

        return GeofenceEvaluation(
            zone_statuses=statuses,
            violated_zone_ids=violated_ids,
            approaching_zone_ids=approaching_ids,
            caution_zone_ids=caution_ids,
            min_distance_to_protected_m=min_protected_dist,
            reason_codes=reason_codes,
            recommended_holding_zone_id=holding_id,
        )
