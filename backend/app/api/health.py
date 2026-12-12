"""Health check endpoint."""

from fastapi import APIRouter, Depends

from app.api.deps import get_app_settings, get_runtime, get_ws_manager
from app.api.websocket import WebSocketManager
from app.config import Settings
from app.schemas.state import HealthResponse
from app.simulation.runtime import SkyFenceRuntime

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse)
async def health_check(
    runtime: SkyFenceRuntime = Depends(get_runtime),
    ws_manager: WebSocketManager = Depends(get_ws_manager),
    settings: Settings = Depends(get_app_settings),
) -> HealthResponse:
    """Return backend service status and active simulation heartbeat."""
    state = await runtime.get_message_snapshot()
    return HealthResponse(
        service=settings.app_name,
        version=settings.app_version,
        active_scenario_id=state.scenario_id,
        simulation_status=state.status,
        sim_hz=state.sim_hz,
        frame=state.frame,
        timestamp=state.timestamp,
        connected_clients=ws_manager.total_connections,
    )
