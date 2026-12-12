"""Unified async runtime orchestrating simulation, estimation, geofence, incidents, persistence, and integrations."""

import asyncio
from collections.abc import Awaitable, Callable
import logging
from pathlib import Path
from typing import Any

from app.airspace.geofence import GeofenceEngine, GeofenceEvaluation
from app.airspace.risk import OperationalRiskEngine, RiskAssessment
from app.estimation.kalman import ConstantVelocityKalmanFilter, EstimatedState
from app.estimation.metrics import EstimationMetricsSnapshot, TrackingMetricsTracker
from app.incidents.manager import IncidentManager
from app.incidents.models import IncidentRecord
from app.integrations.adaption import AdaptionClientWrapper
from app.integrations.cyberwave import CyberwaveTwinAdapter
from app.integrations.prune import PruneGovernanceAdapter
from app.persistence.repositories import SkyFenceRepository
from app.schemas.state import DroneStateMessage
from app.simulation.engine import SimulationEngine
from app.simulation.scenarios import get_scenario_preset
from app.simulation.sensors import ObservationSample, SensorConfig, SensorModel
from app.simulation.state import ControlCommand, SimulationState

logger = logging.getLogger(__name__)

StateListener = Callable[[DroneStateMessage], Awaitable[None]]
IncidentListener = Callable[[str, IncidentRecord], Awaitable[None]]


class SkyFenceRuntime:
    """Authoritative full-pipeline runtime loop independent of HTTP latency."""

    def __init__(
        self,
        *,
        engine: SimulationEngine,
        sensor_model: SensorModel | None = None,
        kalman: ConstantVelocityKalmanFilter | None = None,
        geofence: GeofenceEngine | None = None,
        risk_engine: OperationalRiskEngine | None = None,
        incident_manager: IncidentManager | None = None,
        repo: SkyFenceRepository | None = None,
        cyberwave: CyberwaveTwinAdapter | None = None,
        adaption: AdaptionClientWrapper | None = None,
        prune_adapter: PruneGovernanceAdapter | None = None,
        model_path: Path | None = None,
    ) -> None:
        self.engine = engine
        self.sensor = sensor_model or SensorModel(seed=engine.state.seed)
        self.kalman = kalman or ConstantVelocityKalmanFilter(
            dt=engine.dt,
            measurement_noise_std=max(0.5, self.sensor.config.position_noise_std_m),
        )
        self.kalman.reset(engine.state.drone.position)
        self.metrics_tracker = TrackingMetricsTracker()
        self.geofence = geofence or GeofenceEngine()
        self.risk_engine = risk_engine or OperationalRiskEngine(
            dt=engine.dt,
            model_path=model_path,
        )
        self.incident_manager = incident_manager or IncidentManager()
        self.repo = repo
        self.cyberwave = cyberwave
        self.adaption = adaption
        self.prune_adapter = prune_adapter

        if self.adaption is not None:
            self.adaption.status.model_loaded = self.risk_engine.classifier_loaded
            if self.risk_engine.classifier_loaded:
                self.adaption.status.dataset_source = self.risk_engine.classifier_source

        self._state_listeners: list[StateListener] = []
        self._incident_listeners: list[IncidentListener] = []
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()
        self._state_lock = asyncio.Lock()

        # Latest pipeline outputs paired with frame 0
        self._last_obs = ObservationSample(
            position=engine.state.drone.position,
            valid=True,
            delayed_frames=0,
            noise_std_m=self.sensor.config.position_noise_std_m,
            dropout_ratio=0.0,
        )
        self._last_est: EstimatedState = self.kalman.current_estimate()
        self._last_gf: GeofenceEvaluation = self.geofence.evaluate(self._last_est)
        self._last_risk: RiskAssessment = self.risk_engine.evaluate(
            self._last_est, self._last_obs, self._last_gf
        )
        self._last_metrics: EstimationMetricsSnapshot = self.metrics_tracker.snapshot()
        self._first_detection_latency_s: float | None = None
        self._first_true_entry_s: float | None = None

        if self.repo is not None:
            preset = get_scenario_preset(engine.active_scenario_id)
            self.repo.upsert_scenario(
                preset.scenario_id,
                preset.name,
                engine.state.seed,
                engine.state.status.value,
            )

    def add_state_listener(self, listener: StateListener) -> None:
        self._state_listeners.append(listener)

    def add_incident_listener(self, listener: IncidentListener) -> None:
        self._incident_listeners.append(listener)

    async def start_loop(self) -> None:
        """Start background fixed-timestep loop and Cyberwave sync worker."""
        if self.cyberwave is not None:
            await self.cyberwave.connect()
        if self._task is not None and not self._task.done():
            return
        self._stop_event.clear()
        self._task = asyncio.create_task(self._run(), name="skyfence-runtime-loop")

    async def stop_loop(self) -> None:
        """Gracefully stop background tasks."""
        self._stop_event.set()
        if self._task is not None:
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        if self.cyberwave is not None:
            await self.cyberwave.close()

    def _build_message(self) -> DroneStateMessage:
        return DroneStateMessage.from_pipeline(
            state=self.engine.state,
            observation=self._last_obs,
            estimate=self._last_est,
            geofence=self._last_gf,
            risk=self._last_risk,
            metrics=self._last_metrics,
            sensor_config=self.sensor.config,
        )

    def _reset_pipeline_for_current_state(self, event_type: str, msg: str) -> None:
        pos = self.engine.state.drone.position
        self.sensor.reset(seed=self.engine.state.seed)
        self.kalman.reset(pos)
        self.metrics_tracker.reset()
        self.risk_engine.reset()
        self.incident_manager.reset_scenario_tracking()
        self._first_detection_latency_s = None
        self._first_true_entry_s = None

        self._last_obs = ObservationSample(
            position=pos,
            valid=True,
            delayed_frames=0,
            noise_std_m=self.sensor.config.position_noise_std_m,
            dropout_ratio=0.0,
        )
        self._last_est = self.kalman.current_estimate()
        self._last_gf = self.geofence.evaluate(self._last_est)
        self._last_risk = self.risk_engine.evaluate(
            self._last_est, self._last_obs, self._last_gf
        )
        self._last_metrics = self.metrics_tracker.snapshot()

        evt = self.incident_manager.record_event(
            event_type=event_type,
            scenario_id=self.engine.active_scenario_id,
            timestamp=self.engine.state.timestamp,
            frame=self.engine.state.frame,
            severity="info",
            message=msg,
        )
        if self.repo is not None:
            preset = get_scenario_preset(self.engine.active_scenario_id)
            self.repo.upsert_scenario(
                preset.scenario_id,
                preset.name,
                self.engine.state.seed,
                self.engine.state.status.value,
            )
            self.repo.insert_audit_event(evt)

    async def _notify_state(self, msg: DroneStateMessage) -> None:
        for listener in list(self._state_listeners):
            try:
                await listener(msg)
            except Exception:
                logger.exception("State listener error")

    async def _notify_incident(self, action: str, rec: IncidentRecord) -> None:
        for listener in list(self._incident_listeners):
            try:
                await listener(action, rec)
            except Exception:
                logger.exception("Incident listener error")

    async def _handle_new_incident_async(self, rec: IncidentRecord) -> None:
        """Sync alert to Cyberwave and optionally generate Prune receipt without blocking sim."""
        if self.cyberwave is not None:
            alert_uuid = await self.cyberwave.create_alert(rec)
            if alert_uuid:
                evt = self.incident_manager.record_event(
                    event_type="cyberwave.alert_created",
                    scenario_id=rec.scenario_id,
                    timestamp=rec.created_sim_time,
                    frame=rec.created_frame,
                    severity="info",
                    message=f"Cyberwave simulation alert synced ({alert_uuid[:8]}...)",
                    metadata={"incident_id": rec.incident_id, "alert_id": alert_uuid},
                )
                if self.repo is not None:
                    self.repo.insert_audit_event(evt, incident_id=rec.incident_id)
            await self._notify_incident("updated", rec)

        if self.prune_adapter is not None and self.prune_adapter.status.configured:
            details = await asyncio.to_thread(
                self.prune_adapter.explain_incident_sync, rec
            )
            evt = self.incident_manager.record_event(
                event_type="prune.explanation",
                scenario_id=rec.scenario_id,
                timestamp=rec.created_sim_time,
                frame=rec.created_frame,
                severity="info",
                message=(
                    f"Prune receipt captured for {rec.incident_id} "
                    f"({details.get('verification_status', 'fallback')})"
                ),
                metadata={
                    "incident_id": rec.incident_id,
                    "receipt_id": details.get("receipt_id"),
                    "verification_status": details.get("verification_status"),
                },
            )
            if self.repo is not None:
                self.repo.insert_audit_event(evt, incident_id=rec.incident_id)
            await self._notify_incident("updated", rec)

    def step_sync(self) -> tuple[DroneStateMessage, list[IncidentRecord]]:
        """Execute one deterministic pipeline step synchronously (caller holds lock)."""
        sim_state = self.engine.step()
        gt_pos = sim_state.drone.position

        obs = self.sensor.observe(gt_pos)
        est = self.kalman.step(obs)
        self.metrics_tracker.record(gt_pos, est.position, obs.position, obs.valid)
        gf = self.geofence.evaluate(
            est, consecutive_drops=self.sensor.consecutive_drops
        )
        risk = self.risk_engine.evaluate(est, obs, gf)
        new_incidents = self.incident_manager.evaluate_step(
            scenario_id=sim_state.scenario_id,
            drone_id=sim_state.drone.drone_id,
            timestamp=sim_state.timestamp,
            frame=sim_state.frame,
            estimate=est,
            geofence=gf,
            risk=risk,
        )

        # Track ground-truth entry vs detection latency metric
        for zone in self.geofence.zones:
            if zone.zone_type.value == "protected" and zone.contains(gt_pos):
                if self._first_true_entry_s is None:
                    self._first_true_entry_s = sim_state.timestamp
        if (
            self._first_true_entry_s is not None
            and self._first_detection_latency_s is None
            and "PROTECTED_ZONE_ENTRY" in gf.reason_codes
        ):
            self._first_detection_latency_s = round(
                max(0.0, sim_state.timestamp - self._first_true_entry_s), 3
            )

        self._last_obs = obs
        self._last_est = est
        self._last_gf = gf
        self._last_risk = risk
        self._last_metrics = self.metrics_tracker.snapshot()

        if self.repo is not None:
            if sim_state.frame % 15 == 0:
                self.repo.insert_state_sample(
                    scenario_id=sim_state.scenario_id,
                    drone_id=sim_state.drone.drone_id,
                    frame=sim_state.frame,
                    timestamp=sim_state.timestamp,
                    ground_truth={
                        "x": gt_pos.x,
                        "y": gt_pos.y,
                        "z": gt_pos.z,
                    },
                    observation={
                        "valid": obs.valid,
                        "position": (
                            {"x": obs.position.x, "y": obs.position.y, "z": obs.position.z}
                            if obs.position
                            else None
                        ),
                    },
                    estimate={
                        "x": est.position.x,
                        "y": est.position.y,
                        "z": est.position.z,
                        "uncertainty_m": est.uncertainty_radius_m,
                    },
                )
            for inc in new_incidents:
                self.repo.upsert_incident(inc)
                self.repo.insert_audit_event(
                    self.incident_manager.list_timeline(limit=1)[0],
                    incident_id=inc.incident_id,
                )

        if self.cyberwave is not None:
            self.cyberwave.queue_latest_pose(
                {
                    "position": {
                        "x": gt_pos.x,
                        "y": gt_pos.y,
                        "z": gt_pos.z,
                    },
                    "orientation": {
                        "roll": sim_state.drone.orientation.roll,
                        "pitch": sim_state.drone.orientation.pitch,
                        "yaw": sim_state.drone.orientation.yaw,
                    },
                }
            )

        return self._build_message(), new_incidents

    async def get_message_snapshot(self) -> DroneStateMessage:
        async with self._state_lock:
            return self._build_message()

    async def get_raw_state_snapshot(self) -> SimulationState:
        async with self._state_lock:
            return self.engine.state.clone()

    async def apply_control(
        self, drone_id: str, forward: float, strafe: float, vertical: float
    ) -> ControlCommand:
        async with self._state_lock:
            return self.engine.apply_control(
                drone_id=drone_id,
                forward=forward,
                strafe=strafe,
                vertical=vertical,
            )

    async def start_scenario(self, scenario_id: str) -> DroneStateMessage:
        async with self._state_lock:
            switched = scenario_id != self.engine.active_scenario_id
            self.engine.start(scenario_id)
            if switched:
                self._reset_pipeline_for_current_state(
                    "scenario.started",
                    f"Started scenario '{scenario_id}'",
                )
            else:
                self.incident_manager.record_event(
                    event_type="scenario.resumed",
                    scenario_id=scenario_id,
                    timestamp=self.engine.state.timestamp,
                    frame=self.engine.state.frame,
                    severity="info",
                    message=f"Resumed scenario '{scenario_id}'",
                )
            msg = self._build_message()
        await self._notify_state(msg)
        return msg

    async def pause_scenario(self) -> DroneStateMessage:
        async with self._state_lock:
            self.engine.pause()
            self.incident_manager.record_event(
                event_type="scenario.paused",
                scenario_id=self.engine.active_scenario_id,
                timestamp=self.engine.state.timestamp,
                frame=self.engine.state.frame,
                severity="info",
                message=f"Paused scenario '{self.engine.active_scenario_id}'",
            )
            msg = self._build_message()
        await self._notify_state(msg)
        return msg

    async def reset_scenario(
        self, scenario_id: str, paused: bool = False
    ) -> DroneStateMessage:
        async with self._state_lock:
            if self.engine.active_scenario_id != scenario_id:
                self.engine.select_scenario(scenario_id)
            self.engine.reset(paused=paused)
            self._reset_pipeline_for_current_state(
                "scenario.reset",
                f"Reset scenario '{scenario_id}' to frame 0",
            )
            msg = self._build_message()
        await self._notify_state(msg)
        return msg

    async def update_sensor_config(self, config: SensorConfig) -> DroneStateMessage:
        async with self._state_lock:
            self.sensor.update_config(config)
            self.incident_manager.record_event(
                event_type="sensors.updated",
                scenario_id=self.engine.active_scenario_id,
                timestamp=self.engine.state.timestamp,
                frame=self.engine.state.frame,
                severity="info",
                message=(
                    f"Sensor model updated (noise={config.position_noise_std_m:.1f}m, "
                    f"dropout={int(config.dropout_prob * 100)}%)"
                ),
            )
            msg = self._build_message()
        await self._notify_state(msg)
        return msg

    async def acknowledge_incident(self, incident_id: str) -> IncidentRecord:
        async with self._state_lock:
            rec = self.incident_manager.acknowledge(
                incident_id,
                self.engine.state.timestamp,
                self.engine.state.frame,
            )
            if self.repo is not None:
                self.repo.upsert_incident(rec)
                self.repo.insert_audit_event(
                    self.incident_manager.list_timeline(limit=1)[0],
                    incident_id=incident_id,
                )
        if self.cyberwave is not None:
            asyncio.create_task(self.cyberwave.acknowledge_alert(rec))
        await self._notify_incident("acknowledged", rec)
        return rec

    async def resolve_incident(self, incident_id: str) -> IncidentRecord:
        async with self._state_lock:
            rec = self.incident_manager.resolve(
                incident_id,
                self.engine.state.timestamp,
                self.engine.state.frame,
            )
            if self.repo is not None:
                self.repo.upsert_incident(rec)
                self.repo.insert_audit_event(
                    self.incident_manager.list_timeline(limit=1)[0],
                    incident_id=incident_id,
                )
        if self.cyberwave is not None:
            asyncio.create_task(self.cyberwave.resolve_alert(rec))
        await self._notify_incident("resolved", rec)
        return rec

    async def explain_incident(self, incident_id: str) -> tuple[IncidentRecord, dict[str, Any]]:
        async with self._state_lock:
            rec = self.incident_manager.get(incident_id)
        if self.prune_adapter is None:
            return rec, {
                "used_prune": False,
                "explanation": rec.explanation_text or rec.summary,
                "source": "deterministic_rules",
                "verification_status": "fallback",
            }
        result = await asyncio.to_thread(self.prune_adapter.explain_incident_sync, rec)
        evt = self.incident_manager.record_event(
            event_type="prune.explanation",
            scenario_id=rec.scenario_id,
            timestamp=self.engine.state.timestamp,
            frame=self.engine.state.frame,
            severity="info",
            message=(
                f"Explanation generated for {incident_id} "
                f"({result.get('verification_status', 'fallback')})"
            ),
            metadata={"incident_id": incident_id, "source": result.get("source")},
        )
        if self.repo is not None:
            self.repo.insert_audit_event(evt, incident_id=incident_id)
        await self._notify_incident("updated", rec)
        return rec, result

    async def _run(self) -> None:
        loop = asyncio.get_running_loop()
        dt = self.engine.dt
        next_tick = loop.time()

        while not self._stop_event.is_set():
            now = loop.time()
            if now < next_tick:
                try:
                    await asyncio.wait_for(
                        self._stop_event.wait(), timeout=next_tick - now
                    )
                    break
                except TimeoutError:
                    pass

            next_tick += dt
            if loop.time() - next_tick > dt * 5:
                next_tick = loop.time() + dt

            msg: DroneStateMessage | None = None
            created_incidents: list[IncidentRecord] = []
            async with self._state_lock:
                if self.engine.state.status.value == "running":
                    msg, created_incidents = self.step_sync()

            if msg is not None:
                await self._notify_state(msg)
                for rec in created_incidents:
                    await self._notify_incident("created", rec)
                    asyncio.create_task(self._handle_new_incident_async(rec))
