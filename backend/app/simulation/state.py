"""Authoritative simulation state models and coordinate conventions.

Coordinate System (Local ENU Cartesian, meters):
    - x: East (+) / West (-), horizontal axis across the runway
    - y: North (+) / South (-), horizontal axis along the main runway centerline
    - z: Altitude Up (+) / Ground (0.0), vertical axis bounded >= 0.0

Orientation (Euler angles in radians, intrinsic YXZ / right-handed aerospace):
    - roll:  bank angle around body forward axis (+ = right wing down)
    - pitch: tilt angle around body lateral axis (+ = nose up, - = nose down)
    - yaw:   heading around +z vertical axis (0.0 = facing North/+y,
             +pi/2 = West/-x, -pi/2 = East/+x)
"""

from dataclasses import dataclass, field
from enum import Enum
import math

import numpy as np
from numpy.typing import NDArray


class SimulationStatus(str, Enum):
    """Lifecycle execution status of the active scenario."""

    RUNNING = "running"
    PAUSED = "paused"


@dataclass(frozen=True, slots=True)
class Vector3:
    """3D Cartesian vector in meters or meters/second."""

    x: float
    y: float
    z: float

    def to_array(self) -> NDArray[np.float64]:
        """Convert vector to a 3-element float64 NumPy array."""
        return np.array([self.x, self.y, self.z], dtype=np.float64)

    @classmethod
    def from_array(cls, arr: NDArray[np.float64]) -> "Vector3":
        """Build a Vector3 from a 3-element NumPy array."""
        return cls(x=float(arr[0]), y=float(arr[1]), z=float(arr[2]))

    def norm(self) -> float:
        """Euclidean magnitude of the vector."""
        return math.sqrt(self.x * self.x + self.y * self.y + self.z * self.z)


@dataclass(frozen=True, slots=True)
class Orientation:
    """Drone attitude angles in radians."""

    roll: float = 0.0
    pitch: float = 0.0
    yaw: float = 0.0


@dataclass(frozen=True, slots=True)
class WorldBounds:
    """Axis-aligned airspace limits in local ENU meters."""

    x_min: float = -300.0
    x_max: float = 300.0
    y_min: float = -300.0
    y_max: float = 300.0
    z_min: float = 0.0
    z_max: float = 150.0


@dataclass(frozen=True, slots=True)
class ControlCommand:
    """Normalized operator control inputs in [-1.0, 1.0].

    - forward: +1.0 (W / North +y), -1.0 (S / South -y)
    - strafe:  +1.0 (D / East +x),  -1.0 (A / West -x)
    - vertical:+1.0 (E / Up +z),    -1.0 (Q / Down -z)
    """

    forward: float = 0.0
    strafe: float = 0.0
    vertical: float = 0.0


@dataclass(frozen=True, slots=True)
class DronePhysicsParams:
    """Bounded kinematic parameters for predictable virtual drone flight."""

    horizontal_accel: float = 36.0
    vertical_accel: float = 20.0
    horizontal_damping: float = 2.0
    vertical_damping: float = 2.5
    max_horizontal_speed: float = 22.0
    max_vertical_speed: float = 10.0
    max_tilt_rad: float = 0.34
    tilt_response_rate: float = 8.0
    yaw_response_rate: float = 6.5


@dataclass(slots=True)
class DroneState:
    """Authoritative ground-truth state for the simulated drone."""

    drone_id: str
    position: Vector3
    velocity: Vector3 = field(default_factory=lambda: Vector3(0.0, 0.0, 0.0))
    orientation: Orientation = field(default_factory=Orientation)
    control_input: ControlCommand = field(default_factory=ControlCommand)
    last_control_sim_time: float = 0.0

    def clone(self) -> "DroneState":
        """Return an independent copy of this DroneState."""
        return DroneState(
            drone_id=self.drone_id,
            position=self.position,
            velocity=self.velocity,
            orientation=self.orientation,
            control_input=self.control_input,
            last_control_sim_time=self.last_control_sim_time,
        )


@dataclass(slots=True)
class SimulationState:
    """Complete authoritative simulation snapshot for a scenario."""

    scenario_id: str
    status: SimulationStatus
    timestamp: float
    frame: int
    sim_hz: int
    seed: int
    bounds: WorldBounds
    drone: DroneState

    def clone(self) -> "SimulationState":
        """Return an immutable snapshot copy safe to pass across async boundaries."""
        return SimulationState(
            scenario_id=self.scenario_id,
            status=self.status,
            timestamp=self.timestamp,
            frame=self.frame,
            sim_hz=self.sim_hz,
            seed=self.seed,
            bounds=self.bounds,
            drone=self.drone.clone(),
        )
