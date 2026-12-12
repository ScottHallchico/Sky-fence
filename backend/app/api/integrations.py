"""Integration health and status endpoint for Cyberwave, Adaption, and Prune."""

from dataclasses import asdict

from fastapi import APIRouter, Depends

from app.api.deps import get_runtime
from app.schemas.state import IntegrationsStatusResponse
from app.simulation.runtime import SkyFenceRuntime

router = APIRouter(prefix="/integrations", tags=["integrations"])


@router.get("/status", response_model=IntegrationsStatusResponse)
async def get_integrations_status(
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> IntegrationsStatusResponse:
    """Return current Cyberwave, Adaption, and Prune connection/fallback status."""
    cw_payload = (
        asdict(runtime.cyberwave.state)
        if runtime.cyberwave is not None
        else {"enabled": False, "configured": False, "status": "disabled"}
    )
    adaption_payload = (
        asdict(runtime.adaption.status)
        if runtime.adaption is not None
        else {
            "configured": False,
            "status": "fallback",
            "dataset_source": "simulator_structured",
            "model_loaded": runtime.risk_engine.classifier_loaded,
        }
    )
    prune_payload = (
        asdict(runtime.prune_adapter.status)
        if runtime.prune_adapter is not None
        else {
            "configured": False,
            "status": "fallback",
            "provider": "none",
            "model": "none",
            "receipt_count": 0,
            "verified_receipt_count": 0,
        }
    )
    return IntegrationsStatusResponse(
        cyberwave=cw_payload,
        adaption=adaption_payload,
        prune=prune_payload,
    )
