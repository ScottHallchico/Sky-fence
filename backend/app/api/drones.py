"""Drone control and state query endpoints."""

from fastapi import APIRouter, Depends, HTTPException

from app.api.deps import get_runtime
from app.schemas.state import ControlInputSchema, ControlResponse, DroneStateMessage
from app.simulation.runtime import SkyFenceRuntime

router = APIRouter(prefix="/drones", tags=["drones"])


@router.post("/{drone_id}/control", response_model=ControlResponse)
async def post_drone_control(
    drone_id: str,
    payload: ControlInputSchema,
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> ControlResponse:
    """Submit normalized virtual control axes (WASD/QE) to the authoritative engine."""
    try:
        command = await runtime.apply_control(
            drone_id=drone_id,
            forward=payload.forward,
            strafe=payload.strafe,
            vertical=payload.vertical,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    state = await runtime.get_message_snapshot()
    return ControlResponse(
        scenario_id=state.scenario_id,
        drone_id=drone_id,
        control_input=ControlInputSchema(
            forward=command.forward,
            strafe=command.strafe,
            vertical=command.vertical,
        ),
    )


@router.get("/{drone_id}/state", response_model=DroneStateMessage)
async def get_drone_state(
    drone_id: str,
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> DroneStateMessage:
    """Fetch the latest authoritative state snapshot for the specified drone."""
    state = await runtime.get_message_snapshot()
    if state.drone_id != drone_id:
        raise HTTPException(
            status_code=404,
            detail=f"Drone '{drone_id}' not found in active scenario '{state.scenario_id}'",
        )
    return state
