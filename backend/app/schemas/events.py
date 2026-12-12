"""WebSocket inbound and outbound event validation schemas."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

from app.schemas.state import DroneStateMessage, IncidentSchema, SensorConfigSchema


class WSControlInputEvent(BaseModel):
    """Real-time keyboard/operator control input sent over WebSocket."""

    model_config = ConfigDict(extra="forbid")

    type: Literal["control.input"]
    drone_id: str = "rogue-01"
    forward: float = Field(default=0.0, ge=-1.0, le=1.0, allow_inf_nan=False)
    strafe: float = Field(default=0.0, ge=-1.0, le=1.0, allow_inf_nan=False)
    vertical: float = Field(default=0.0, ge=-1.0, le=1.0, allow_inf_nan=False)


class WSSimulationCommandEvent(BaseModel):
    """Simulation lifecycle command sent over WebSocket."""

    model_config = ConfigDict(extra="forbid")

    type: Literal["simulation.command"]
    command: Literal["start", "pause", "resume", "reset"]
    paused: bool = False


class WSSensorConfigEvent(BaseModel):
    """Live observation noise/dropout update over WebSocket."""

    model_config = ConfigDict(extra="forbid")

    type: Literal["sensors.config"]
    config: SensorConfigSchema


class WSPingEvent(BaseModel):
    """Client latency/keepalive ping."""

    model_config = ConfigDict(extra="forbid")

    type: Literal["ping"]
    client_time: float | None = Field(default=None, allow_inf_nan=False)


WSInboundEvent = Annotated[
    WSControlInputEvent | WSSimulationCommandEvent | WSSensorConfigEvent | WSPingEvent,
    Field(discriminator="type"),
]

WS_INBOUND_ADAPTER: TypeAdapter[WSInboundEvent] = TypeAdapter(WSInboundEvent)


class WSErrorEvent(BaseModel):
    """Structured error feedback returned over WebSocket without closing socket."""

    type: Literal["error"] = "error"
    code: str
    message: str


class WSPongEvent(BaseModel):
    """Pong response for keepalive / round-trip measurement."""

    type: Literal["pong"] = "pong"
    server_timestamp: float
    client_time: float | None = None


class WSIncidentEvent(BaseModel):
    """Real-time incident notification pushed to connected UI clients."""

    type: Literal["incident.event"] = "incident.event"
    action: Literal["created", "acknowledged", "resolved", "updated"]
    incident: IncidentSchema


WSOutboundEvent = DroneStateMessage | WSIncidentEvent | WSErrorEvent | WSPongEvent
