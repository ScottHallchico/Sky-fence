"""Airspace zones, sensor noise configuration, and evaluation metrics endpoints."""

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends

from app.api.deps import get_app_settings, get_runtime
from app.config import Settings
from app.schemas.state import AirspaceZoneSchema, SensorConfigSchema
from app.simulation.runtime import SkyFenceRuntime
from app.simulation.sensors import SensorConfig

router = APIRouter(tags=["airspace"])


@router.get("/airspace/zones", response_model=list[AirspaceZoneSchema])
async def list_airspace_zones(
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> list[AirspaceZoneSchema]:
    """Return all configured 3D protected, caution, and holding airspace zones."""
    return [AirspaceZoneSchema.from_zone(zone) for zone in runtime.geofence.zones]


@router.get("/simulation/sensors", response_model=SensorConfigSchema)
async def get_sensor_config(
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> SensorConfigSchema:
    """Return active sensor observation noise and dropout configuration."""
    snap = await runtime.get_message_snapshot()
    return snap.sensors


@router.post("/simulation/sensors", response_model=SensorConfigSchema)
async def update_sensor_config(
    payload: SensorConfigSchema,
    runtime: SkyFenceRuntime = Depends(get_runtime),
) -> SensorConfigSchema:
    """Update observation noise, dropout, and delay settings live."""
    cfg = SensorConfig(
        enabled=payload.enabled,
        position_noise_std_m=payload.position_noise_std_m,
        dropout_prob=payload.dropout_prob,
        burst_dropout_prob=payload.burst_dropout_prob,
        burst_length_frames=payload.burst_length_frames,
        delay_frames=payload.delay_frames,
    )
    msg = await runtime.update_sensor_config(cfg)
    return msg.sensors


@router.get("/metrics")
async def get_metrics(
    runtime: SkyFenceRuntime = Depends(get_runtime),
    settings: Settings = Depends(get_app_settings),
) -> dict[str, Any]:
    """Return live tracking RMSE, detection latency, and offline classifier metrics."""
    snap = await runtime.get_message_snapshot()
    report_path = Path(settings.model_eval_report_path)
    model_eval: dict[str, Any] | None = None
    if report_path.exists():
        try:
            model_eval = json.loads(report_path.read_text(encoding="utf-8"))
        except Exception:
            model_eval = None

    incidents = runtime.incident_manager.list_incidents(snap.scenario_id)
    cw_sync_total = sum(
        1 for inc in incidents if inc.cyberwave_sync_status == "synced"
    )
    return {
        "scenario_id": snap.scenario_id,
        "frame": snap.frame,
        "timestamp": snap.timestamp,
        "tracking": snap.metrics.model_dump(),
        "detection_latency_s": runtime._first_detection_latency_s,
        "incident_count": len(incidents),
        "cyberwave_alert_sync_rate": (
            round(cw_sync_total / len(incidents), 3) if incidents else 1.0
        ),
        "cyberwave_sync_lag_s": (
            runtime.cyberwave.state.sync_lag_s if runtime.cyberwave else None
        ),
        "classifier_evaluation": model_eval,
    }
