"""Fixed-timestep kinematic simulation engine and async runner."""

import asyncio
from collections.abc import Awaitable, Callable
import logging
import math

import numpy as np

from app.simulation.controls import normalize_horizontal_axes, validate_control_input
from app.simulation.scenarios import ScenarioPreset, get_scenario_preset
from app.simulation.state import (
    ControlCommand,
    DronePhysicsParams,
    DroneState,
    Orientation,
    SimulationState,
    SimulationStatus,
    Vector3,
    WorldBounds,
)

logger = logging.getLogger(__name__)


def _wrap_angle_rad(angle: float) -> float:
    """Wrap an angle in radians into [-pi, pi]."""
    return math.atan2(math.sin(angle), math.cos(angle))


def _clamp_with_velocity(
    pos: float,
    vel: float,
    lower: float,
    upper: float,
) -> tuple[float, float]:
    """Clamp position to [lower, upper] and zero outward velocity at bounds."""
    if pos < lower:
        return lower, max(0.0, vel)
    if pos > upper:
        return upper, min(0.0, vel)
    return pos, vel


class SimulationEngine:
    """Authoritative Python kinematic simulator for virtual drone movement."""

    def __init__(
        self,
        scenario_id: str = "airport-demo-01",
        sim_hz: int = 30,
        seed_override: int | None = None,
        control_timeout_s: float = 1.5,
        physics: DronePhysicsParams | None = None,
    ) -> None:
        if sim_hz <= 0:
            raise ValueError(f"sim_hz must be positive, got {sim_hz}")
        if control_timeout_s < 0.0:
            raise ValueError(
                f"control_timeout_s must be non-negative, got {control_timeout_s}"
            )

        self.sim_hz = sim_hz
        self.dt = 1.0 / float(sim_hz)
        self.control_timeout_s = control_timeout_s
        self.physics = physics or DronePhysicsParams()
        self._seed_override = seed_override
        self._preset: ScenarioPreset = get_scenario_preset(scenario_id)
        self.state: SimulationState = self._build_initial_state(
            self._preset,
            status=SimulationStatus.RUNNING,
        )

    def _build_initial_state(
        self,
        preset: ScenarioPreset,
        status: SimulationStatus,
    ) -> SimulationState:
        seed = self._seed_override if self._seed_override is not None else preset.seed
        return SimulationState(
            scenario_id=preset.scenario_id,
            status=status,
            timestamp=0.0,
            frame=0,
            sim_hz=self.sim_hz,
            seed=seed,
            bounds=preset.bounds,
            drone=DroneState(
                drone_id=preset.drone_id,
                position=preset.initial_position,
                velocity=Vector3(0.0, 0.0, 0.0),
                orientation=Orientation(roll=0.0, pitch=0.0, yaw=preset.initial_yaw),
                control_input=ControlCommand(),
                last_control_sim_time=0.0,
            ),
        )

    @property
    def active_scenario_id(self) -> str:
        """Currently loaded scenario identifier."""
        return self.state.scenario_id

    @property
    def active_drone_id(self) -> str:
        """Currently active simulated drone identifier."""
        return self.state.drone.drone_id

    def select_scenario(
        self,
        scenario_id: str,
        status: SimulationStatus = SimulationStatus.RUNNING,
    ) -> SimulationState:
        """Switch to another preset scenario and reset to its initial state."""
        self._preset = get_scenario_preset(scenario_id)
        self.state = self._build_initial_state(self._preset, status=status)
        return self.state

    def start(self, scenario_id: str | None = None) -> SimulationState:
        """Start or resume the active (or specified) scenario."""
        if scenario_id is not None and scenario_id != self.state.scenario_id:
            return self.select_scenario(scenario_id, status=SimulationStatus.RUNNING)
        self.state.status = SimulationStatus.RUNNING
        self.state.drone.last_control_sim_time = self.state.timestamp
        return self.state

    def pause(self) -> SimulationState:
        """Pause simulation progression without altering current pose."""
        self.state.status = SimulationStatus.PAUSED
        return self.state

    def reset(self, paused: bool = False) -> SimulationState:
        """Reset active scenario to initial position, zero velocity, and frame 0."""
        status = SimulationStatus.PAUSED if paused else SimulationStatus.RUNNING
        self.state = self._build_initial_state(self._preset, status=status)
        return self.state

    def apply_control(
        self,
        drone_id: str,
        forward: float,
        strafe: float,
        vertical: float,
    ) -> ControlCommand:
        """Validate and store the latest control input for the target drone."""
        if drone_id != self.state.drone.drone_id:
            raise KeyError(
                f"Unknown drone '{drone_id}' in scenario '{self.state.scenario_id}'"
            )
        command = validate_control_input(
            forward=forward,
            strafe=strafe,
            vertical=vertical,
        )
        self.state.drone.control_input = command
        self.state.drone.last_control_sim_time = self.state.timestamp
        return command

    def step(self) -> SimulationState:
        """Advance simulation by one fixed timestep dt if running."""
        if self.state.status != SimulationStatus.RUNNING:
            return self.state

        drone = self.state.drone
        if (
            self.control_timeout_s > 0.0
            and (self.state.timestamp - drone.last_control_sim_time)
            >= self.control_timeout_s
        ):
            drone.control_input = ControlCommand()

        ux, uy, uz = normalize_horizontal_axes(drone.control_input)
        p = drone.position.to_array()
        v = drone.velocity.to_array()

        # Linear acceleration with proportional aerodynamic drag/damping
        accel = np.array(
            [
                ux * self.physics.horizontal_accel
                - v[0] * self.physics.horizontal_damping,
                uy * self.physics.horizontal_accel
                - v[1] * self.physics.horizontal_damping,
                uz * self.physics.vertical_accel
                - v[2] * self.physics.vertical_damping,
            ],
            dtype=np.float64,
        )

        v_next = v + accel * self.dt

        # Enforce horizontal and vertical speed limits
        horiz_speed = float(math.hypot(v_next[0], v_next[1]))
        if horiz_speed > self.physics.max_horizontal_speed:
            scale = self.physics.max_horizontal_speed / horiz_speed
            v_next[0] *= scale
            v_next[1] *= scale

        v_next[2] = float(
            np.clip(
                v_next[2],
                -self.physics.max_vertical_speed,
                self.physics.max_vertical_speed,
            )
        )

        # Trapezoidal integration for smooth discrete trajectory
        p_next = p + 0.5 * (v + v_next) * self.dt

        bounds: WorldBounds = self.state.bounds
        p_next[0], v_next[0] = _clamp_with_velocity(
            float(p_next[0]), float(v_next[0]), bounds.x_min, bounds.x_max
        )
        p_next[1], v_next[1] = _clamp_with_velocity(
            float(p_next[1]), float(v_next[1]), bounds.y_min, bounds.y_max
        )
        p_next[2], v_next[2] = _clamp_with_velocity(
            float(p_next[2]), float(v_next[2]), bounds.z_min, bounds.z_max
        )

        # Update drone orientation: yaw follows horizontal velocity, pitch/roll reflect thrust
        new_yaw = drone.orientation.yaw
        new_horiz_speed = math.hypot(float(v_next[0]), float(v_next[1]))
        if new_horiz_speed > 0.6:
            target_yaw = math.atan2(-float(v_next[0]), float(v_next[1]))
            yaw_diff = _wrap_angle_rad(target_yaw - new_yaw)
            blend = min(1.0, self.physics.yaw_response_rate * self.dt)
            new_yaw = _wrap_angle_rad(new_yaw + yaw_diff * blend)

        # Project horizontal control / velocity into body forward & right axes for realistic tilt
        sin_y = math.sin(new_yaw)
        cos_y = math.cos(new_yaw)
        # Heading unit vector in ENU (x, y) is (-sin(yaw), cos(yaw))
        # Right-hand lateral vector in ENU (x, y) is (cos(yaw), sin(yaw))
        body_forward_cmd = ux * (-sin_y) + uy * cos_y
        body_right_cmd = ux * cos_y + uy * sin_y

        target_pitch = -body_forward_cmd * self.physics.max_tilt_rad
        target_roll = body_right_cmd * self.physics.max_tilt_rad
        tilt_blend = min(1.0, self.physics.tilt_response_rate * self.dt)
        new_pitch = drone.orientation.pitch + (
            target_pitch - drone.orientation.pitch
        ) * tilt_blend
        new_roll = drone.orientation.roll + (
            target_roll - drone.orientation.roll
        ) * tilt_blend

        drone.position = Vector3.from_array(p_next)
        drone.velocity = Vector3.from_array(v_next)
        drone.orientation = Orientation(roll=new_roll, pitch=new_pitch, yaw=new_yaw)

        self.state.frame += 1
        self.state.timestamp = round(self.state.frame * self.dt, 6)
        return self.state


StateListener = Callable[[SimulationState], Awaitable[None]]


class AsyncSimulationRunner:
    """Runs SimulationEngine at a fixed real-time frequency on the asyncio loop."""

    def __init__(self, engine: SimulationEngine) -> None:
        self.engine = engine
        self._listeners: list[StateListener] = []
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()
        self._state_lock = asyncio.Lock()

    def add_listener(self, listener: StateListener) -> None:
        """Register an async state broadcast callback."""
        self._listeners.append(listener)

    async def start_loop(self) -> None:
        """Launch the background fixed-timestep simulation loop."""
        if self._task is not None and not self._task.done():
            return
        self._stop_event.clear()
        self._task = asyncio.create_task(self._run(), name="skyfence-sim-loop")

    async def stop_loop(self) -> None:
        """Gracefully stop the background simulation loop."""
        self._stop_event.set()
        if self._task is not None:
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    async def _notify_listeners(self, state: SimulationState) -> None:
        for listener in list(self._listeners):
            try:
                await listener(state)
            except Exception:
                logger.exception("Simulation state listener failed")

    async def broadcast_current_state(self) -> SimulationState:
        """Broadcast current state immediately (e.g., after pause/reset/connect)."""
        async with self._state_lock:
            state = self.engine.state.clone()
        await self._notify_listeners(state)
        return state

    async def mutate_and_broadcast(
        self,
        fn: Callable[[SimulationEngine], SimulationState],
    ) -> SimulationState:
        """Run a state mutation safely under lock and broadcast immediately."""
        async with self._state_lock:
            state = fn(self.engine).clone()
        await self._notify_listeners(state)
        return state

    async def apply_control(
        self,
        drone_id: str,
        forward: float,
        strafe: float,
        vertical: float,
    ) -> ControlCommand:
        """Apply validated control input safely under lock."""
        async with self._state_lock:
            return self.engine.apply_control(
                drone_id=drone_id,
                forward=forward,
                strafe=strafe,
                vertical=vertical,
            )

    async def get_state_snapshot(self) -> SimulationState:
        """Read current simulation state snapshot under lock."""
        async with self._state_lock:
            return self.engine.state.clone()

    async def _run(self) -> None:
        loop = asyncio.get_running_loop()
        dt = self.engine.dt
        next_tick = loop.time()

        while not self._stop_event.is_set():
            now = loop.time()
            if now < next_tick:
                try:
                    await asyncio.wait_for(
                        self._stop_event.wait(),
                        timeout=next_tick - now,
                    )
                    break
                except TimeoutError:
                    pass

            next_tick += dt
            # Prevent spiral of death if event loop was momentarily stalled
            if loop.time() - next_tick > dt * 5:
                next_tick = loop.time() + dt

            broadcast_state: SimulationState | None = None
            async with self._state_lock:
                if self.engine.state.status == SimulationStatus.RUNNING:
                    broadcast_state = self.engine.step().clone()

            if broadcast_state is not None:
                await self._notify_listeners(broadcast_state)
