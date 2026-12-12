"""WebSocket connection manager with bounded per-client queues."""

import asyncio
from dataclasses import dataclass, field
import json
import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from app.incidents.models import IncidentRecord
from app.schemas.events import (
    WS_INBOUND_ADAPTER,
    WSControlInputEvent,
    WSErrorEvent,
    WSIncidentEvent,
    WSPingEvent,
    WSPongEvent,
    WSSensorConfigEvent,
    WSSimulationCommandEvent,
)
from app.schemas.state import DroneStateMessage, IncidentSchema
from app.simulation.runtime import SkyFenceRuntime
from app.simulation.scenarios import get_scenario_preset
from app.simulation.sensors import SensorConfig

logger = logging.getLogger(__name__)

router = APIRouter(tags=["websocket"])


@dataclass(eq=False)
class _ClientSubscription:
    """Per-client bounded queues isolating slow consumers from the sim loop."""

    websocket: WebSocket
    scenario_id: str
    state_queue: asyncio.Queue[str] = field(default_factory=lambda: asyncio.Queue(maxsize=1))
    event_queue: asyncio.Queue[str] = field(default_factory=lambda: asyncio.Queue(maxsize=48))
    notify_event: asyncio.Event = field(default_factory=asyncio.Event)
    sender_task: asyncio.Task[None] | None = None

    def enqueue_state(self, payload: str) -> None:
        """Coalesce latest simulation state frame (never blocks sim loop)."""
        if self.state_queue.full():
            try:
                self.state_queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            self.state_queue.put_nowait(payload)
            self.notify_event.set()
        except asyncio.QueueFull:
            pass

    def enqueue_event(self, payload: str) -> None:
        """Enqueue direct control/error/incident/pong event without dropping state."""
        if self.event_queue.full():
            try:
                self.event_queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            self.event_queue.put_nowait(payload)
            self.notify_event.set()
        except asyncio.QueueFull:
            pass


class WebSocketManager:
    """Manages WebSocket clients and non-blocking simulation state broadcasting."""

    def __init__(self, send_timeout_s: float = 0.5) -> None:
        self._clients: set[_ClientSubscription] = set()
        self._send_timeout_s = send_timeout_s

    @property
    def total_connections(self) -> int:
        """Number of currently connected WebSocket clients."""
        return len(self._clients)

    async def connect(self, websocket: WebSocket, scenario_id: str) -> _ClientSubscription:
        """Accept WebSocket connection and start dedicated bounded sender task."""
        await websocket.accept()
        sub = _ClientSubscription(websocket=websocket, scenario_id=scenario_id)
        sub.sender_task = asyncio.create_task(
            self._drain_client_queue(sub),
            name=f"ws-sender-{scenario_id}",
        )
        self._clients.add(sub)
        return sub

    async def disconnect(self, sub: _ClientSubscription) -> None:
        """Remove subscription and cancel its sender task."""
        self._clients.discard(sub)
        if sub.sender_task is not None and not sub.sender_task.done():
            sub.sender_task.cancel()
            try:
                await sub.sender_task
            except asyncio.CancelledError:
                pass

    async def shutdown(self) -> None:
        """Disconnect all clients during server shutdown."""
        for sub in list(self._clients):
            try:
                await sub.websocket.close(code=1001)
            except Exception:
                pass
            await self.disconnect(sub)

    async def broadcast_state(self, message: DroneStateMessage) -> None:
        """Serialize state once and enqueue for all subscribers of this scenario."""
        if not self._clients:
            return
        targets = [c for c in self._clients if c.scenario_id == message.scenario_id]
        if not targets:
            return
        payload = message.model_dump_json()
        for sub in targets:
            sub.enqueue_state(payload)

    async def broadcast_incident(self, action: str, record: IncidentRecord) -> None:
        """Broadcast incident creation/acknowledge/resolve events to subscribers."""
        if not self._clients:
            return
        targets = [c for c in self._clients if c.scenario_id == record.scenario_id]
        if not targets:
            return
        payload = WSIncidentEvent(
            action=action,  # type: ignore[arg-type]
            incident=IncidentSchema.from_record(record),
        ).model_dump_json()
        for sub in targets:
            sub.enqueue_event(payload)

    async def send_direct(self, sub: _ClientSubscription, payload: str) -> None:
        """Enqueue a control/error/pong payload directly to one client."""
        sub.enqueue_event(payload)

    async def _drain_client_queue(self, sub: _ClientSubscription) -> None:
        try:
            while True:
                sent_any = False
                while not sub.event_queue.empty():
                    payload = sub.event_queue.get_nowait()
                    await asyncio.wait_for(
                        sub.websocket.send_text(payload),
                        timeout=self._send_timeout_s,
                    )
                    sent_any = True

                while not sub.state_queue.empty():
                    payload = sub.state_queue.get_nowait()
                    await asyncio.wait_for(
                        sub.websocket.send_text(payload),
                        timeout=self._send_timeout_s,
                    )
                    sent_any = True

                if not sent_any:
                    sub.notify_event.clear()
                    if not sub.event_queue.empty() or not sub.state_queue.empty():
                        continue
                    await sub.notify_event.wait()
        except asyncio.CancelledError:
            raise
        except Exception:
            self._clients.discard(sub)


@router.websocket("/ws/scenario/{scenario_id}")
async def scenario_websocket(websocket: WebSocket, scenario_id: str) -> None:
    """Stream real-time simulation state and accept validated operator inputs."""
    runtime: SkyFenceRuntime = websocket.app.state.runtime
    ws_manager: WebSocketManager = websocket.app.state.ws_manager

    try:
        get_scenario_preset(scenario_id)
    except KeyError:
        await websocket.accept()
        err = WSErrorEvent(
            code="UNKNOWN_SCENARIO",
            message=f"Scenario '{scenario_id}' does not exist",
        )
        await websocket.send_text(err.model_dump_json())
        await websocket.close(code=4004)
        return

    sub = await ws_manager.connect(websocket, scenario_id)

    try:
        initial = await runtime.get_message_snapshot()
        if initial.scenario_id == scenario_id:
            await ws_manager.send_direct(sub, initial.model_dump_json())

        while True:
            raw_text = await websocket.receive_text()
            try:
                raw_json = json.loads(raw_text)
                event = WS_INBOUND_ADAPTER.validate_python(raw_json)
            except (json.JSONDecodeError, ValidationError) as exc:
                err = WSErrorEvent(
                    code="INVALID_INPUT",
                    message=f"Invalid WebSocket message: {exc}",
                )
                await ws_manager.send_direct(sub, err.model_dump_json())
                continue

            if isinstance(event, WSControlInputEvent):
                current = await runtime.get_message_snapshot()
                if current.scenario_id != scenario_id:
                    err = WSErrorEvent(
                        code="INACTIVE_SCENARIO",
                        message=(
                            f"Scenario '{scenario_id}' is not active "
                            f"(active: '{current.scenario_id}')"
                        ),
                    )
                    await ws_manager.send_direct(sub, err.model_dump_json())
                    continue
                try:
                    await runtime.apply_control(
                        drone_id=event.drone_id,
                        forward=event.forward,
                        strafe=event.strafe,
                        vertical=event.vertical,
                    )
                except (KeyError, ValueError) as exc:
                    err = WSErrorEvent(code="INVALID_CONTROL", message=str(exc))
                    await ws_manager.send_direct(sub, err.model_dump_json())

            elif isinstance(event, WSSimulationCommandEvent):
                if event.command in ("start", "resume"):
                    await runtime.start_scenario(scenario_id)
                elif event.command == "pause":
                    current = await runtime.get_message_snapshot()
                    if current.scenario_id == scenario_id:
                        await runtime.pause_scenario()
                elif event.command == "reset":
                    await runtime.reset_scenario(scenario_id, paused=event.paused)

            elif isinstance(event, WSSensorConfigEvent):
                cfg = SensorConfig(
                    enabled=event.config.enabled,
                    position_noise_std_m=event.config.position_noise_std_m,
                    dropout_prob=event.config.dropout_prob,
                    burst_dropout_prob=event.config.burst_dropout_prob,
                    burst_length_frames=event.config.burst_length_frames,
                    delay_frames=event.config.delay_frames,
                )
                await runtime.update_sensor_config(cfg)

            elif isinstance(event, WSPingEvent):
                snapshot = await runtime.get_message_snapshot()
                pong = WSPongEvent(
                    server_timestamp=snapshot.timestamp,
                    client_time=event.client_time,
                )
                await ws_manager.send_direct(sub, pong.model_dump_json())

    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("Unexpected error in scenario WebSocket handler")
    finally:
        await ws_manager.disconnect(sub)
