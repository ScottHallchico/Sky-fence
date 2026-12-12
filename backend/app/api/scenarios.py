"""Scenario management endpoints: list, inspect, start, pause, reset."""

from fastapi import APIRouter, Body, Depends, HTTPException

from app.api.deps import get_runtime
from app.schemas.state import (
    ResetScenarioRequest,
    ScenarioActionResponse,
    ScenarioSummarySchema,
    Vector3Schema,
    WorldBoundsSchema,
)
from app.simulation.runtime import SkyFenceRuntime
from app.simulation.scenarios import get_scenario_preset, list_scenario_presets

router = APIRouter(prefix="/scenarios", tags=["scenarios"])


def _ensure_known_scenario(scenario_id: str) -> None:
    try:
        get_scenario_preset(scenario_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("", response_model=list[ScenarioSummarySchema])
async def list_scenarios(
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> list[ScenarioSummarySchema]:
    """List available simulation scenarios and indicate which is active."""
    current = await runtime.get_message_snapshot()
    return [
        ScenarioSummarySchema(
            scenario_id=preset.scenario_id,
            name=preset.name,
            description=preset.description,
            drone_id=preset.drone_id,
            seed=preset.seed,
            initial_position=Vector3Schema(
                x=preset.initial_position.x,
                y=preset.initial_position.y,
                z=preset.initial_position.z,
            ),
            bounds=WorldBoundsSchema(
                x_min=preset.bounds.x_min,
                x_max=preset.bounds.x_max,
                y_min=preset.bounds.y_min,
                y_max=preset.bounds.y_max,
                z_min=preset.bounds.z_min,
                z_max=preset.bounds.z_max,
            ),
            active=(preset.scenario_id == current.scenario_id),
        )
        for preset in list_scenario_presets()
    ]


@router.get("/{scenario_id}", response_model=ScenarioSummarySchema)
async def get_scenario(
    scenario_id: str,
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> ScenarioSummarySchema:
    """Return metadata for a specific scenario preset."""
    _ensure_known_scenario(scenario_id)
    preset = get_scenario_preset(scenario_id)
    current = await runtime.get_message_snapshot()
    return ScenarioSummarySchema(
        scenario_id=preset.scenario_id,
        name=preset.name,
        description=preset.description,
        drone_id=preset.drone_id,
        seed=preset.seed,
        initial_position=Vector3Schema(
            x=preset.initial_position.x,
            y=preset.initial_position.y,
            z=preset.initial_position.z,
        ),
        bounds=WorldBoundsSchema(
            x_min=preset.bounds.x_min,
            x_max=preset.bounds.x_max,
            y_min=preset.bounds.y_min,
            y_max=preset.bounds.y_max,
            z_min=preset.bounds.z_min,
            z_max=preset.bounds.z_max,
        ),
        active=(preset.scenario_id == current.scenario_id),
    )


@router.post("/{scenario_id}/start", response_model=ScenarioActionResponse)
async def start_scenario(
    scenario_id: str,
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> ScenarioActionResponse:
    """Start or resume the specified scenario (switches scenario if inactive)."""
    _ensure_known_scenario(scenario_id)
    state_msg = await runtime.start_scenario(scenario_id)
    return ScenarioActionResponse(
        scenario_id=state_msg.scenario_id,
        action="start",
        status=state_msg.status,
        state=state_msg,
    )


@router.post("/{scenario_id}/pause", response_model=ScenarioActionResponse)
async def pause_scenario(
    scenario_id: str,
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> ScenarioActionResponse:
    """Pause the active scenario."""
    _ensure_known_scenario(scenario_id)
    current = await runtime.get_message_snapshot()
    if current.scenario_id != scenario_id:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Scenario '{scenario_id}' is not active "
                f"(active: '{current.scenario_id}')"
            ),
        )
    state_msg = await runtime.pause_scenario()
    return ScenarioActionResponse(
        scenario_id=state_msg.scenario_id,
        action="pause",
        status=state_msg.status,
        state=state_msg,
    )


@router.post("/{scenario_id}/reset", response_model=ScenarioActionResponse)
async def reset_scenario(
    scenario_id: str,
    payload: ResetScenarioRequest | None = Body(default=None),
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> ScenarioActionResponse:
    """Reset the specified scenario to frame 0 and initial drone pose."""
    _ensure_known_scenario(scenario_id)
    paused = payload.paused if payload is not None else False
    state_msg = await runtime.reset_scenario(scenario_id, paused=paused)
    return ScenarioActionResponse(
        scenario_id=state_msg.scenario_id,
        action="reset",
        status=state_msg.status,
        state=state_msg,
    )
