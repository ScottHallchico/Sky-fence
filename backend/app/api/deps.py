"""Shared FastAPI dependency accessors for application runtime components."""

from fastapi import Request

from app.api.websocket import WebSocketManager
from app.config import Settings
from app.simulation.runtime import SkyFenceRuntime


def get_runtime(request: Request) -> SkyFenceRuntime:
    """Retrieve the active SkyFenceRuntime from FastAPI app state."""
    return request.app.state.runtime


def get_ws_manager(request: Request) -> WebSocketManager:
    """Retrieve the active WebSocketManager from FastAPI app state."""
    return request.app.state.ws_manager


def get_app_settings(request: Request) -> Settings:
    """Retrieve application Settings from FastAPI app state."""
    return request.app.state.settings
