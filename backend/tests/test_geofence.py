"""Unit tests for protected airspace geometry, geofence rules, and operational risk."""

from pathlib import Path

from app.airspace.geofence import GeofenceEngine
from app.airspace.risk import OperationalRiskEngine, RiskLevel
from app.estimation.kalman import EstimatedState
from app.simulation.sensors import ObservationSample
from app.simulation.state import Vector3


def _make_estimate(
    x: float,
    y: float,
    z: float,
    vx: float = 0.0,
    vy: float = 0.0,
    vz: float = 0.0,
    uncertainty: float = 1.2,
) -> EstimatedState:
    return EstimatedState(
        position=Vector3(x, y, z),
        velocity=Vector3(vx, vy, vz),
        position_std=Vector3(uncertainty / 2, uncertainty / 2, uncertainty / 2),
        uncertainty_radius_m=uncertainty,
        innovation_norm_m=0.5,
        initialized=True,
    )


def test_geofence_entry_approach_and_altitude_reason_codes() -> None:
    engine = GeofenceEngine()

    # Inside Runway 36/18 Protected Corridor (x in [-36, 36], y in [-235, 235])
    inside = engine.evaluate(_make_estimate(0.0, 0.0, 30.0))
    assert "zone-runway-core" in inside.violated_zone_ids
    assert "PROTECTED_ZONE_ENTRY" in inside.reason_codes
    assert inside.min_distance_to_protected_m == 0.0

    # Approaching runway from West at x=-50 moving East at +10 m/s
    approaching = engine.evaluate(_make_estimate(-50.0, 0.0, 25.0, vx=10.0))
    assert "zone-runway-core" in approaching.approaching_zone_ids
    assert "PROTECTED_ZONE_APPROACH" in approaching.reason_codes

    # High altitude above 120m + telemetry loss
    high_loss = engine.evaluate(
        _make_estimate(-200.0, -200.0, 132.0, uncertainty=8.0),
        consecutive_drops=6,
    )
    assert "ALTITUDE_BAND_VIOLATION" in high_loss.reason_codes
    assert "TELEMETRY_LOSS" in high_loss.reason_codes
    assert "TRACK_UNCERTAINTY_HIGH" in high_loss.reason_codes


def test_operational_risk_and_trained_classifier_second_opinion() -> None:
    geofence = GeofenceEngine()
    model_path = (
        Path(__file__).resolve().parents[2] / "models" / "risk_classifier.joblib"
    )
    risk_engine = OperationalRiskEngine(
        dt=1.0 / 30.0,
        model_path=model_path if model_path.exists() else None,
    )

    routine_est = _make_estimate(-180.0, -180.0, 25.0)
    obs = ObservationSample(
        position=routine_est.position,
        valid=True,
        delayed_frames=0,
        noise_std_m=1.0,
        dropout_ratio=0.0,
    )
    routine_gf = geofence.evaluate(routine_est)
    routine_risk = risk_engine.evaluate(routine_est, obs, routine_gf)
    assert routine_risk.level == RiskLevel.ROUTINE

    incursion_est = _make_estimate(0.0, 0.0, 25.0)
    incursion_gf = geofence.evaluate(incursion_est)
    incursion_risk = risk_engine.evaluate(incursion_est, obs, incursion_gf)
    assert incursion_risk.level == RiskLevel.HIGH_OPERATIONAL_RISK
    assert incursion_risk.score >= 0.72
    if model_path.exists():
        assert incursion_risk.classifier_label == "high_operational_risk"
