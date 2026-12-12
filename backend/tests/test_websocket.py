"""WebSocket streaming, bidirectional control, and error handling tests."""

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def _make_ws_app():
    settings = Settings(
        simulation_hz=30,
        default_scenario_id="airport-demo-01",
        control_timeout_s=2.0,
        database_url="sqlite:///:memory:",
        cyberwave_enabled=False,
    )
    return create_app(settings=settings)


def test_websocket_streams_state_and_handles_controls() -> None:
    app = _make_ws_app()
    with TestClient(app) as client:
        with client.websocket_connect("/ws/scenario/airport-demo-01") as ws:
            first = ws.receive_json()
            assert first["type"] == "drone.state"
            assert first["scenario_id"] == "airport-demo-01"
            start_z = first["ground_truth"]["position"]["z"]

            ws.send_json(
                {
                    "type": "control.input",
                    "drone_id": "rogue-01",
                    "forward": 0.0,
                    "strafe": 0.0,
                    "vertical": 1.0,
                }
            )

            climbed_state = None
            for _ in range(25):
                msg = ws.receive_json()
                if msg["type"] == "drone.state" and msg["ground_truth"]["position"]["z"] > start_z + 0.2:
                    climbed_state = msg
                    break
            assert climbed_state is not None

            ws.send_json({"type": "simulation.command", "command": "pause"})
            paused_msg = None
            for _ in range(15):
                msg = ws.receive_json()
                if msg["type"] == "drone.state" and msg["status"] == "paused":
                    paused_msg = msg
                    break
            assert paused_msg is not None

            ws.send_json({"type": "simulation.command", "command": "reset", "paused": False})
            reset_msg = None
            for _ in range(15):
                msg = ws.receive_json()
                if (
                    msg["type"] == "drone.state"
                    and msg["status"] == "running"
                    and msg["frame"] <= 2
                ):
                    reset_msg = msg
                    break
            assert reset_msg is not None


def test_websocket_ping_and_invalid_input_resilience() -> None:
    app = _make_ws_app()
    with TestClient(app) as client:
        with client.websocket_connect("/ws/scenario/airport-demo-01") as ws:
            initial = ws.receive_json()
            assert initial["type"] == "drone.state"

            # Send malformed JSON
            ws.send_text("{not-valid-json")
            error_msg = None
            for _ in range(15):
                msg = ws.receive_json()
                if msg["type"] == "error":
                    error_msg = msg
                    break
            assert error_msg is not None
            assert error_msg["code"] == "INVALID_INPUT"

            # Send out-of-range control value
            ws.send_json(
                {
                    "type": "control.input",
                    "drone_id": "rogue-01",
                    "forward": 5.0,
                    "strafe": 0.0,
                    "vertical": 0.0,
                }
            )
            range_err = None
            for _ in range(15):
                msg = ws.receive_json()
                if msg["type"] == "error":
                    range_err = msg
                    break
            assert range_err is not None
            assert range_err["code"] == "INVALID_INPUT"

            # Socket must remain healthy and respond to ping
            ws.send_json({"type": "ping", "client_time": 1234.5})
            pong = None
            for _ in range(15):
                msg = ws.receive_json()
                if msg["type"] == "pong":
                    pong = msg
                    break
            assert pong is not None
            assert pong["client_time"] == 1234.5


def test_websocket_unknown_scenario_returns_error_and_closes() -> None:
    app = _make_ws_app()
    with TestClient(app) as client:
        with client.websocket_connect("/ws/scenario/missing-scenario") as ws:
            err = ws.receive_json()
            assert err["type"] == "error"
            assert err["code"] == "UNKNOWN_SCENARIO"
