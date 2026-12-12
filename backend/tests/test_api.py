"""REST API integration tests using FastAPI TestClient."""

import time

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def _make_test_app():
    settings = Settings(
        simulation_hz=30,
        default_scenario_id="airport-demo-01",
        control_timeout_s=2.0,
        database_url="sqlite:///:memory:",
        cyberwave_enabled=False,
    )
    return create_app(settings=settings)


def test_health_and_scenarios_endpoints() -> None:
    app = _make_test_app()
    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        body = health.json()
        assert body["status"] == "ok"
        assert body["active_scenario_id"] == "airport-demo-01"
        assert body["sim_hz"] == 30

        scenarios = client.get("/scenarios")
        assert scenarios.status_code == 200
        items = scenarios.json()
        assert len(items) >= 3
        active_items = [item for item in items if item["active"]]
        assert len(active_items) == 1
        assert active_items[0]["scenario_id"] == "airport-demo-01"

        missing = client.get("/scenarios/does-not-exist")
        assert missing.status_code == 404


def test_control_pause_reset_and_scenario_switch() -> None:
    app = _make_test_app()
    with TestClient(app) as client:
        initial = client.get("/drones/rogue-01/state").json()
        initial_y = initial["ground_truth"]["position"]["y"]

        ctrl = client.post(
            "/drones/rogue-01/control",
            json={"forward": 1.0, "strafe": 0.0, "vertical": 0.5},
        )
        assert ctrl.status_code == 200
        assert ctrl.json()["accepted"] is True

        time.sleep(0.25)
        moved = client.get("/drones/rogue-01/state").json()
        assert moved["ground_truth"]["position"]["y"] > initial_y
        assert moved["frame"] > initial["frame"]

        pause = client.post("/scenarios/airport-demo-01/pause")
        assert pause.status_code == 200
        assert pause.json()["status"] == "paused"
        paused_frame = pause.json()["state"]["frame"]

        time.sleep(0.15)
        still_paused = client.get("/drones/rogue-01/state").json()
        assert still_paused["frame"] == paused_frame
        assert still_paused["status"] == "paused"

        reset = client.post("/scenarios/airport-demo-01/reset", json={"paused": True})
        assert reset.status_code == 200
        reset_state = reset.json()["state"]
        assert reset_state["frame"] == 0
        assert reset_state["status"] == "paused"
        assert reset_state["ground_truth"]["position"]["y"] == initial_y

        switched = client.post("/scenarios/runway-centerline-02/start")
        assert switched.status_code == 200
        assert switched.json()["scenario_id"] == "runway-centerline-02"
        assert switched.json()["status"] == "running"


def test_control_validation_errors() -> None:
    app = _make_test_app()
    with TestClient(app) as client:
        out_of_range = client.post(
            "/drones/rogue-01/control",
            json={"forward": 2.5, "strafe": 0.0, "vertical": 0.0},
        )
        assert out_of_range.status_code == 422

        extra_field = client.post(
            "/drones/rogue-01/control",
            json={"forward": 0.0, "strafe": 0.0, "vertical": 0.0, "bogus": 1},
        )
        assert extra_field.status_code == 422

        unknown_drone = client.post(
            "/drones/rogue-99/control",
            json={"forward": 0.0, "strafe": 0.0, "vertical": 0.0},
        )
        assert unknown_drone.status_code == 404
