"""Predefined fictional airport scenarios for Milestone 1."""

from dataclasses import dataclass

from app.simulation.state import Vector3, WorldBounds


@dataclass(frozen=True, slots=True)
class ScenarioPreset:
    """Immutable configuration for a deterministic simulation scenario."""

    scenario_id: str
    name: str
    description: str
    drone_id: str
    seed: int
    initial_position: Vector3
    initial_yaw: float
    bounds: WorldBounds


SCENARIO_PRESETS: dict[str, ScenarioPreset] = {
    "airport-demo-01": ScenarioPreset(
        scenario_id="airport-demo-01",
        name="Regional Airport — South-West Approach",
        description=(
            "Standard virtual rogue-drone entry from the south-west quadrant "
            "overlooking Runway 36, control tower, and terminal apron."
        ),
        drone_id="rogue-01",
        seed=42,
        initial_position=Vector3(x=-75.0, y=-130.0, z=25.0),
        initial_yaw=0.0,
        bounds=WorldBounds(),
    ),
    "runway-centerline-02": ScenarioPreset(
        scenario_id="runway-centerline-02",
        name="Runway 36 Threshold Inspection",
        description=(
            "Low-altitude hover aligned with the southern runway approach lights "
            "for axial corridor testing."
        ),
        drone_id="rogue-01",
        seed=108,
        initial_position=Vector3(x=0.0, y=-185.0, z=18.0),
        initial_yaw=0.0,
        bounds=WorldBounds(),
    ),
    "tower-overwatch-03": ScenarioPreset(
        scenario_id="tower-overwatch-03",
        name="Control Tower & Apron Overwatch",
        description=(
            "Elevated start east of the main apron near the ATC tower and cargo hangars."
        ),
        drone_id="rogue-01",
        seed=256,
        initial_position=Vector3(x=95.0, y=35.0, z=42.0),
        initial_yaw=1.5707963267948966,
        bounds=WorldBounds(),
    ),
}


def get_scenario_preset(scenario_id: str) -> ScenarioPreset:
    """Look up a scenario preset by ID or raise KeyError."""
    if scenario_id not in SCENARIO_PRESETS:
        raise KeyError(f"Unknown scenario '{scenario_id}'")
    return SCENARIO_PRESETS[scenario_id]


def list_scenario_presets() -> list[ScenarioPreset]:
    """Return all available scenario presets in declaration order."""
    return list(SCENARIO_PRESETS.values())
