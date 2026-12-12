"""FastAPI application entrypoint and full SkyFence runtime orchestration."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import logging
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import (
    airspace,
    drones,
    health,
    incidents,
    integrations,
    scenarios,
    websocket,
)
from app.api.websocket import WebSocketManager
from app.config import Settings, get_settings
from app.integrations.adaption import AdaptionClientWrapper
from app.integrations.cyberwave import CyberwaveTwinAdapter
from app.integrations.prune import PruneGovernanceAdapter
from app.persistence.database import SQLiteDatabase
from app.persistence.repositories import SkyFenceRepository
from app.simulation.engine import SimulationEngine
from app.simulation.runtime import SkyFenceRuntime

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the SkyFence FastAPI application."""
    cfg = settings or get_settings()

    db = SQLiteDatabase(cfg.database_url)
    repo = SkyFenceRepository(db)

    cyberwave_adapter = CyberwaveTwinAdapter(
        api_key=cfg.cyberwave_api_key,
        mode=cfg.cyberwave_mode,
        asset_key=cfg.cyberwave_asset_key,
        environment_id=cfg.cyberwave_environment_id,
        twin_name=cfg.cyberwave_twin_name,
        sync_hz=cfg.cyberwave_sync_hz,
        enabled=cfg.cyberwave_enabled,
        repo=repo,
    )
    adaption_wrapper = AdaptionClientWrapper(api_key=cfg.adaption_api_key)
    prune_adapter = PruneGovernanceAdapter(
        prune_api_key=cfg.prune_api_key,
        prune_base_url=cfg.prune_base_url,
        provider=cfg.prune_provider,
        model=cfg.prune_model,
        llm_api_key=cfg.prune_llm_api_key,
        repo=repo,
    )

    engine = SimulationEngine(
        scenario_id=cfg.default_scenario_id,
        sim_hz=cfg.simulation_hz,
        seed_override=cfg.random_seed,
        control_timeout_s=cfg.control_timeout_s,
    )
    model_path = Path(cfg.model_artifact_path)
    runtime = SkyFenceRuntime(
        engine=engine,
        repo=repo,
        cyberwave=cyberwave_adapter,
        adaption=adaption_wrapper,
        prune_adapter=prune_adapter,
        model_path=model_path if model_path.exists() else None,
    )
    ws_manager = WebSocketManager()
    runtime.add_state_listener(ws_manager.broadcast_state)
    runtime.add_incident_listener(ws_manager.broadcast_incident)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        await runtime.start_loop()
        try:
            yield
        finally:
            await runtime.stop_loop()
            await ws_manager.shutdown()
            db.close()

    app = FastAPI(
        title=cfg.app_name,
        version=cfg.app_version,
        description=(
            "Authoritative Python simulation engine, Kalman estimation, geofence "
            "risk monitoring, incident workflow, and sponsor integration API for SkyFence."
        ),
        lifespan=lifespan,
    )

    app.state.settings = cfg
    app.state.db = db
    app.state.repo = repo
    app.state.engine = engine
    app.state.runtime = runtime
    app.state.ws_manager = ws_manager

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(health.router)
    app.include_router(integrations.router)
    app.include_router(scenarios.router)
    app.include_router(drones.router)
    app.include_router(airspace.router)
    app.include_router(incidents.router)
    app.include_router(websocket.router)

    return app


app = create_app()
