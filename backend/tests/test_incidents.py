"""Unit and API tests for incident lifecycle, deduplication, and timeline."""

from fastapi.testclient import TestClient
import pytest

from app.airspace.geofence import GeofenceEngine
from app.airspace.risk import OperationalRiskEngine
from app.config import Settings
from app.estimation.kalman import EstimatedState
from app.incidents.manager import IncidentManager
from app.incidents.models import IncidentStatus
from app.main import create_app
from app.simulation.sensors import ObservationSample
from app.simulation.state import Vector3


def test_incident_deduplication_and_lifecycle_transitions() -> None:
    geofence = GeofenceEngine()
    risk_engine = OperationalRiskEngine()
    manager = IncidentManager(cooldown_s=10.0)

    est = EstimatedState(
        position=Vector3(0.0, 0.0, 25.0),
        velocity=Vector3(2.0, 0.0, 0.0),
        position_std=Vector3(0.5, 0.5, 0.5),
        uncertainty_radius_m=0.86,
        innovation_norm_m=0.2,
        initialized=True,
    )
    obs = ObservationSample(
        position=est.position, valid=True, delayed_frames=0, noise_std_m=1.0, dropout_ratio=0.0
    )
    gf = geofence.evaluate(est)
    risk = risk_engine.evaluate(est, obs, gf)

    created1 = manager.evaluate_step(
        scenario_id="airport-demo-01",
        drone_id="rogue-01",
        timestamp=1.0,
        frame=30,
        estimate=est,
        geofence=gf,
        risk=risk,
    )
    assert len(created1) == 1
    inc_id = created1[0].incident_id
    assert created1[0].status == IncidentStatus.NEEDS_REVIEW

    # Repeated ticks inside zone must NOT create duplicate unresolved incidents
    created2 = manager.evaluate_step(
        scenario_id="airport-demo-01",
        drone_id="rogue-01",
        timestamp=2.0,
        frame=60,
        estimate=est,
        geofence=gf,
        risk=risk,
    )
    assert len(created2) == 0

    ack = manager.acknowledge(inc_id, sim_time=2.5, frame=75)
    assert ack.status == IncidentStatus.ACKNOWLEDGED

    res = manager.resolve(inc_id, sim_time=3.0, frame=90)
    assert res.status == IncidentStatus.RESOLVED

    with pytest.raises(ValueError):
        manager.acknowledge(inc_id, sim_time=3.5, frame=105)


def test_incident_endpoints_and_explain_fallback() -> None:
    settings = Settings(
        simulation_hz=30,
        database_url="sqlite:///:memory:",
        cyberwave_enabled=False,
        adaption_api_key="",
        prune_api_key="",
    )
    app = create_app(settings=settings)
    with TestClient(app) as client:
        # Fly from runway threshold directly inside runway corridor
        client.post("/scenarios/runway-centerline-02/start")
        import time

        time.sleep(0.25)

        incidents = client.get("/incidents").json()
        assert len(incidents) >= 1
        inc_id = incidents[0]["incident_id"]

        explain = client.post(f"/incidents/{inc_id}/explain")
        assert explain.status_code == 200
        assert explain.json()["governance"]["source"] == "deterministic_rules"

        ack = client.post(f"/incidents/{inc_id}/acknowledge")
        assert ack.status_code == 200
        assert ack.json()["status"] == "acknowledged"

        resolved = client.post(f"/incidents/{inc_id}/resolve")
        assert resolved.status_code == 200
        assert resolved.json()["status"] == "resolved"

        timeline = client.get("/timeline")
        assert timeline.status_code == 200
        assert len(timeline.json()) >= 2
