"""Incident lifecycle, AI-assisted explanation, and timeline endpoints."""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from app.api.deps import get_runtime
from app.schemas.state import IncidentSchema, TimelineEventSchema
from app.simulation.runtime import SkyFenceRuntime

router = APIRouter(tags=["incidents"])


@router.get("/incidents", response_model=list[IncidentSchema])
async def list_incidents(
    scenario_id: str | None = None,
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> list[IncidentSchema]:
    """List recorded airspace incidents newest-first."""
    records = runtime.incident_manager.list_incidents(scenario_id=scenario_id)
    return [IncidentSchema.from_record(rec) for rec in records]


@router.post("/incidents/{incident_id}/acknowledge", response_model=IncidentSchema)
async def acknowledge_incident(
    incident_id: str,
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> IncidentSchema:
    """Operator-acknowledge an active incident."""
    try:
        rec = await runtime.acknowledge_incident(incident_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return IncidentSchema.from_record(rec)


@router.post("/incidents/{incident_id}/resolve", response_model=IncidentSchema)
async def resolve_incident(
    incident_id: str,
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> IncidentSchema:
    """Operator-resolve an incident."""
    try:
        rec = await runtime.resolve_incident(incident_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return IncidentSchema.from_record(rec)


@router.post("/incidents/{incident_id}/explain")
async def explain_incident(
    incident_id: str,
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> dict[str, Any]:
    """Generate an optional Prune-governed AI explanation with deterministic fallback."""
    try:
        rec, details = await runtime.explain_incident(incident_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {
        "incident": IncidentSchema.from_record(rec).model_dump(),
        "governance": details,
    }


@router.get("/timeline", response_model=list[TimelineEventSchema])
async def get_timeline(
    scenario_id: str | None = None,
    limit: int = 80,
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> list[TimelineEventSchema]:
    """Return chronological simulation, geofence, incident, and integration events."""
    bounded_limit = max(1, min(limit, 200))
    events = runtime.incident_manager.list_timeline(
        scenario_id=scenario_id, limit=bounded_limit
    )
    return [TimelineEventSchema.from_event(evt) for evt in events]
