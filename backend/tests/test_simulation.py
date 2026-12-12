"""Unit tests for the authoritative Python simulation engine."""

import math

import pytest

from app.simulation.engine import SimulationEngine
from app.simulation.scenarios import get_scenario_preset
from app.simulation.state import SimulationStatus


def test_initial_state_matches_preset() -> None:
    preset = get_scenario_preset("airport-demo-01")
    engine = SimulationEngine(scenario_id="airport-demo-01", sim_hz=30)

    assert engine.state.scenario_id == "airport-demo-01"
    assert engine.state.status == SimulationStatus.RUNNING
    assert engine.state.frame == 0
    assert engine.state.timestamp == 0.0
    assert engine.state.drone.position == preset.initial_position
    assert engine.state.drone.velocity.norm() == 0.0


def test_simulation_is_deterministic_across_runs() -> None:
    def run_sequence() -> tuple[float, float, float, float, float]:
        eng = SimulationEngine(scenario_id="airport-demo-01", sim_hz=30, seed_override=99)
        for idx in range(40):
            if idx < 15:
                eng.apply_control("rogue-01", forward=1.0, strafe=0.5, vertical=0.4)
            elif idx < 25:
                eng.apply_control("rogue-01", forward=0.0, strafe=-1.0, vertical=0.0)
            else:
                eng.apply_control("rogue-01", forward=0.0, strafe=0.0, vertical=0.0)
            eng.step()
        pos = eng.state.drone.position
        ori = eng.state.drone.orientation
        return (pos.x, pos.y, pos.z, ori.yaw, eng.state.timestamp)

    assert run_sequence() == run_sequence()


@pytest.mark.parametrize(
    ("kwargs", "axis", "sign"),
    [
        ({"forward": 1.0, "strafe": 0.0, "vertical": 0.0}, "y", 1),
        ({"forward": -1.0, "strafe": 0.0, "vertical": 0.0}, "y", -1),
        ({"forward": 0.0, "strafe": 1.0, "vertical": 0.0}, "x", 1),
        ({"forward": 0.0, "strafe": -1.0, "vertical": 0.0}, "x", -1),
        ({"forward": 0.0, "strafe": 0.0, "vertical": 1.0}, "z", 1),
        ({"forward": 0.0, "strafe": 0.0, "vertical": -1.0}, "z", -1),
    ],
)
def test_wasd_qe_directional_movement(
    kwargs: dict[str, float],
    axis: str,
    sign: int,
) -> None:
    engine = SimulationEngine(scenario_id="airport-demo-01", sim_hz=30)
    start_val = getattr(engine.state.drone.position, axis)

    for _ in range(15):
        engine.apply_control("rogue-01", **kwargs)
        engine.step()

    end_val = getattr(engine.state.drone.position, axis)
    assert (end_val - start_val) * sign > 1.0


def test_diagonal_input_is_normalized_to_unit_horizontal_effort() -> None:
    cardinal = SimulationEngine(scenario_id="airport-demo-01", sim_hz=30)
    diagonal = SimulationEngine(scenario_id="airport-demo-01", sim_hz=30)

    for _ in range(30):
        cardinal.apply_control("rogue-01", forward=1.0, strafe=0.0, vertical=0.0)
        diagonal.apply_control("rogue-01", forward=1.0, strafe=1.0, vertical=0.0)
        cardinal.step()
        diagonal.step()

    card_speed = math.hypot(cardinal.state.drone.velocity.x, cardinal.state.drone.velocity.y)
    diag_speed = math.hypot(diagonal.state.drone.velocity.x, diagonal.state.drone.velocity.y)
    assert abs(card_speed - diag_speed) < 1e-6


def test_world_bounds_and_speed_limits_enforced() -> None:
    engine = SimulationEngine(
        scenario_id="airport-demo-01",
        sim_hz=30,
        control_timeout_s=0.0,
    )
    # Fly down to hit ground z=0
    engine.apply_control("rogue-01", forward=0.0, strafe=0.0, vertical=-1.0)
    for _ in range(300):
        engine.step()

    assert engine.state.drone.position.z == 0.0
    assert engine.state.drone.velocity.z == 0.0

    # Fly North-East up until clamped by x_max, y_max, z_max
    engine.apply_control("rogue-01", forward=1.0, strafe=1.0, vertical=1.0)
    for _ in range(2500):
        engine.step()

    bounds = engine.state.bounds
    assert engine.state.drone.position.x <= bounds.x_max
    assert engine.state.drone.position.y <= bounds.y_max
    assert engine.state.drone.position.z <= bounds.z_max
    assert engine.state.drone.position.z == pytest.approx(bounds.z_max, abs=1e-6)


def test_pause_resume_and_reset_semantics() -> None:
    engine = SimulationEngine(scenario_id="airport-demo-01", sim_hz=30)
    engine.apply_control("rogue-01", forward=1.0, strafe=0.0, vertical=0.5)
    for _ in range(10):
        engine.step()

    paused_frame = engine.state.frame
    paused_pos = engine.state.drone.position
    engine.pause()
    assert engine.state.status == SimulationStatus.PAUSED

    for _ in range(20):
        engine.step()

    assert engine.state.frame == paused_frame
    assert engine.state.drone.position == paused_pos

    engine.start()
    assert engine.state.status == SimulationStatus.RUNNING
    engine.step()
    assert engine.state.frame == paused_frame + 1

    preset = get_scenario_preset("airport-demo-01")
    engine.reset()
    assert engine.state.frame == 0
    assert engine.state.timestamp == 0.0
    assert engine.state.drone.position == preset.initial_position
    assert engine.state.drone.velocity.norm() == 0.0
    assert engine.state.drone.control_input.forward == 0.0


def test_control_timeout_clears_stale_inputs() -> None:
    engine = SimulationEngine(
        scenario_id="airport-demo-01",
        sim_hz=20,
        control_timeout_s=0.5,
    )
    engine.apply_control("rogue-01", forward=1.0, strafe=0.0, vertical=0.0)
    for _ in range(15):
        engine.step()

    assert engine.state.drone.control_input.forward == 0.0


def test_control_validation_rejects_invalid_values() -> None:
    engine = SimulationEngine()
    with pytest.raises(ValueError):
        engine.apply_control("rogue-01", forward=1.5, strafe=0.0, vertical=0.0)
    with pytest.raises(ValueError):
        engine.apply_control("rogue-01", forward=float("nan"), strafe=0.0, vertical=0.0)
    with pytest.raises(KeyError):
        engine.apply_control("unknown-drone", forward=0.0, strafe=0.0, vertical=0.0)
