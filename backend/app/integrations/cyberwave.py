"""Cyberwave digital twin adapter with strict cost guard, coalescing, and backoff."""

import asyncio
from dataclasses import dataclass
import logging
import time
from typing import Any

from app.incidents.models import IncidentRecord
from app.persistence.repositories import SkyFenceRepository

logger = logging.getLogger(__name__)

ALLOWED_CYBERWAVE_MODE = "playground"


class CyberwaveCostGuardError(RuntimeError):
    """Raised when configuration attempts to start a billable Cyberwave simulation."""


@dataclass(slots=True)
class CyberwaveSyncStatus:
    """Public integration status surfaced in /integrations/status and UI."""

    enabled: bool
    configured: bool
    status: str  # "connected" | "degraded" | "disabled" | "connecting"
    mode: str
    asset_key: str
    environment_id: str | None = None
    twin_uuid: str | None = None
    twin_class: str | None = None
    last_successful_sync_at: float | None = None
    sync_lag_s: float | None = None
    pose_sync_count: int = 0
    alert_sync_count: int = 0
    last_error: str | None = None


class DigitalTwinAdapter:
    """Abstract interface isolating SkyFence core from Cyberwave SDK specifics."""

    async def connect(self) -> None: ...

    async def create_or_get_twin(self, asset_id: str, drone_id: str) -> str | None: ...

    async def publish_pose(self, drone_id: str, pose: dict[str, Any]) -> None: ...

    async def get_pose(self, drone_id: str) -> dict[str, Any] | None: ...

    async def create_alert(self, incident: IncidentRecord) -> str | None: ...

    async def acknowledge_alert(self, incident: IncidentRecord) -> None: ...

    async def resolve_alert(self, incident: IncidentRecord) -> None: ...

    async def close(self) -> None: ...


class CyberwaveTwinAdapter(DigitalTwinAdapter):
    """Non-blocking, coalescing adapter around cyberwave==0.7.6."""

    def __init__(
        self,
        *,
        api_key: str,
        mode: str = "playground",
        asset_key: str = "dji/mini-4-pro",
        environment_id: str = "",
        twin_name: str = "skyfence-rogue-01",
        sync_hz: float = 2.0,
        enabled: bool = True,
        repo: SkyFenceRepository | None = None,
    ) -> None:
        self._api_key = api_key.strip()
        self._mode = mode.strip().lower()
        self._asset_key = asset_key
        self._environment_id = environment_id.strip() or None
        self._twin_name = twin_name
        self._sync_interval_s = 1.0 / max(0.2, sync_hz)
        self._enabled = enabled
        self._repo = repo

        self._client: Any | None = None
        self._twin: Any | None = None
        self._latest_pose: dict[str, Any] | None = None
        self._latest_pose_wall_time: float | None = None
        self._pose_dirty = False
        self._worker_task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()
        self._backoff_s = 1.0
        self._next_retry_at = 0.0
        self._alerts_by_incident: dict[str, str] = {}

        self.state = CyberwaveSyncStatus(
            enabled=enabled,
            configured=bool(self._api_key),
            status="disabled" if (not enabled or not self._api_key) else "connecting",
            mode=self._mode,
            asset_key=self._asset_key,
            environment_id=self._environment_id,
        )

    def _assert_cost_guard(self) -> None:
        if self._mode != ALLOWED_CYBERWAVE_MODE:
            raise CyberwaveCostGuardError(
                f"Cyberwave cost guard blocked mode={self._mode!r}; only "
                f"{ALLOWED_CYBERWAVE_MODE!r} is permitted."
            )

    def _connect_sync(self) -> tuple[Any, Any]:
        self._assert_cost_guard()
        from cyberwave import Cyberwave
        from cyberwave.twin import create_twin

        cw = Cyberwave(api_key=self._api_key, environment_id=self._environment_id)
        cw.affect("playground")

        # Look up public asset BEFORE quickstart env sets workspace_id
        # (Setting workspace_id hides public catalog assets on lookup).
        asset = cw.assets.get_by_registry_id(self._asset_key)
        if asset is None:
            raise RuntimeError(f"Cyberwave asset '{self._asset_key}' not found")

        env_id = self._environment_id
        if not env_id:
            env_id, _ = cw.get_or_create_quickstart_environment()

        twin = None
        for existing in cw.twins.list(environment_id=env_id):
            if existing.asset_uuid == asset.uuid and existing.name == self._twin_name:
                twin = create_twin(cw, existing, registry_id=self._asset_key)
                break
        if twin is None:
            twin_data = cw.twins.create(
                asset_id=asset.uuid,
                environment_id=env_id,
                name=self._twin_name,
            )
            twin = create_twin(cw, twin_data, registry_id=self._asset_key)

        return cw, twin

    async def connect(self) -> None:
        """Connect to Cyberwave playground and start background pose sync loop."""
        if not self._enabled or not self._api_key:
            self.state.status = "disabled"
            self.state.last_error = (
                "Cyberwave API key not configured" if not self._api_key else "Disabled"
            )
            return

        try:
            self._assert_cost_guard()
        except CyberwaveCostGuardError as exc:
            self.state.status = "degraded"
            self.state.last_error = str(exc)
            logger.error("Cyberwave blocked by cost guard: %s", exc)
            return

        self._stop_event.clear()
        if self._worker_task is None or self._worker_task.done():
            self._worker_task = asyncio.create_task(
                self._sync_loop(), name="cyberwave-sync-worker"
            )

    async def create_or_get_twin(self, asset_id: str, drone_id: str) -> str | None:
        """Ensure twin exists and return its UUID."""
        if not self._enabled or not self._api_key:
            return None
        if self._twin is None:
            cw, twin = await asyncio.wait_for(
                asyncio.to_thread(self._connect_sync),
                timeout=12.0,
            )
            self._client = cw
            self._twin = twin
            self.state.twin_uuid = str(twin.uuid)
            self.state.twin_class = type(twin).__name__
            self.state.environment_id = str(twin.environment_id)
            self.state.status = "connected"
            self.state.last_error = None
            if self._repo is not None:
                self._repo.upsert_drone_twin(
                    drone_id=drone_id,
                    scenario_id="active",
                    twin_id=self.state.twin_uuid,
                    asset_id=asset_id,
                )
        return self.state.twin_uuid

    def queue_latest_pose(self, pose: dict[str, Any]) -> None:
        """Non-blocking single-slot pose coalescer called from simulation loop."""
        if not self._enabled or not self._api_key:
            return
        self._latest_pose = pose
        self._latest_pose_wall_time = time.time()
        self._pose_dirty = True

    async def publish_pose(self, drone_id: str, pose: dict[str, Any]) -> None:
        """Queue latest pose for async synchronization (non-blocking)."""
        self.queue_latest_pose(pose)

    def _publish_pose_sync(self, pose: dict[str, Any]) -> None:
        if self._twin is None:
            cw, twin = self._connect_sync()
            self._client = cw
            self._twin = twin
            self.state.twin_uuid = str(twin.uuid)
            self.state.twin_class = type(twin).__name__
            self.state.environment_id = str(twin.environment_id)

        pos = pose["position"]
        ori = pose["orientation"]
        # Scale local ENU meters subtly or transmit direct ENU coordinates
        self._twin.edit_position(x=pos["x"], y=pos["y"], z=pos["z"])
        self._twin.edit_rotation(
            roll=ori["roll"],
            pitch=ori["pitch"],
            yaw=ori["yaw"],
        )
        try:
            self._twin.pose.set(
                [pos["x"], pos["y"], pos["z"], ori["roll"], ori["pitch"], ori["yaw"]],
                version="v0",
                source_type="simulation",
            )
        except Exception:
            # REST edit_position/edit_rotation already updated twin pose
            pass

    async def get_pose(self, drone_id: str) -> dict[str, Any] | None:
        """Read back last confirmed Cyberwave twin pose if available."""
        if self._twin is None:
            return None
        try:
            view = await asyncio.wait_for(
                asyncio.to_thread(lambda: self._twin.pose.get(timeout=2.0)),
                timeout=3.0,
            )
            return {
                "translation": view.translation_dict(),
                "orientation": view.orientation_dict(),
            }
        except Exception:
            return None

    async def create_alert(self, incident: IncidentRecord) -> str | None:
        """Idempotently create a simulation-sourced alert for a local incident."""
        if not self._enabled or not self._api_key:
            return None

        if incident.incident_id in self._alerts_by_incident:
            return self._alerts_by_incident[incident.incident_id]

        def _create() -> str:
            if self._twin is None:
                cw, twin = self._connect_sync()
                self._client = cw
                self._twin = twin
                self.state.twin_uuid = str(twin.uuid)
                self.state.twin_class = type(twin).__name__
                self.state.environment_id = str(twin.environment_id)

            severity_map = {
                "info": "info",
                "warning": "warning",
                "high": "error",
                "critical": "critical",
            }
            alert = self._twin.alerts.create(
                name=f"{incident.incident_id}: {incident.title}",
                description=incident.summary,
                alert_type=",".join(incident.reason_codes[:2]) or "airspace_incident",
                severity=severity_map.get(incident.severity.value, "warning"),
                source_type="simulation",
                category="business",
                metadata={
                    "incident_id": incident.incident_id,
                    "scenario_id": incident.scenario_id,
                    "reason_codes": incident.reason_codes,
                    "evidence": incident.evidence,
                },
            )
            return str(alert.uuid)

        try:
            alert_uuid = await asyncio.wait_for(asyncio.to_thread(_create), timeout=8.0)
            self._alerts_by_incident[incident.incident_id] = alert_uuid
            incident.cyberwave_alert_id = alert_uuid
            incident.cyberwave_sync_status = "synced"
            self.state.alert_sync_count += 1
            if self._repo is not None:
                self._repo.upsert_cyberwave_alert(
                    incident.incident_id, alert_uuid, "synced", None
                )
            return alert_uuid
        except Exception as exc:
            err_msg = f"{type(exc).__name__}: {exc}".strip(": ")
            incident.cyberwave_sync_status = "degraded"
            self.state.status = "degraded"
            self.state.last_error = err_msg
            if self._repo is not None:
                self._repo.upsert_cyberwave_alert(
                    incident.incident_id, None, "degraded", err_msg
                )
            logger.warning(
                "Cyberwave alert sync degraded for %s: %s",
                incident.incident_id,
                err_msg,
            )
            return None

    async def acknowledge_alert(self, incident: IncidentRecord) -> None:
        """Reflect local incident acknowledgement in Cyberwave if synced."""
        alert_id = incident.cyberwave_alert_id or self._alerts_by_incident.get(
            incident.incident_id
        )
        if not alert_id or self._twin is None:
            return
        try:
            await asyncio.wait_for(
                asyncio.to_thread(lambda: self._twin.alerts.get(alert_id).acknowledge()),
                timeout=6.0,
            )
        except Exception as exc:
            logger.warning("Cyberwave acknowledge sync skipped: %s", exc)

    async def resolve_alert(self, incident: IncidentRecord) -> None:
        """Reflect local incident resolution in Cyberwave if synced."""
        alert_id = incident.cyberwave_alert_id or self._alerts_by_incident.get(
            incident.incident_id
        )
        if not alert_id or self._twin is None:
            return
        try:
            await asyncio.wait_for(
                asyncio.to_thread(lambda: self._twin.alerts.get(alert_id).resolve()),
                timeout=6.0,
            )
        except Exception as exc:
            logger.warning("Cyberwave resolve sync skipped: %s", exc)

    async def get_alert(self, alert_id: str) -> dict[str, Any] | None:
        """Retrieve a Cyberwave alert by UUID."""
        if self._twin is None:
            return None
        try:
            alert = await asyncio.wait_for(
                asyncio.to_thread(lambda: self._twin.alerts.get(alert_id)),
                timeout=6.0,
            )
            return {
                "uuid": str(alert.uuid),
                "name": alert.name,
                "status": alert.status,
                "severity": alert.severity,
                "source_type": alert.source_type,
            }
        except Exception:
            return None

    async def _sync_loop(self) -> None:
        # Initial twin connect attempt
        while not self._stop_event.is_set():
            now = time.time()
            if now < self._next_retry_at:
                try:
                    await asyncio.wait_for(
                        self._stop_event.wait(),
                        timeout=min(self._sync_interval_s, self._next_retry_at - now),
                    )
                    break
                except TimeoutError:
                    continue

            try:
                if self._twin is None:
                    await self.create_or_get_twin(self._asset_key, "rogue-01")

                if self._pose_dirty and self._latest_pose is not None:
                    pose_to_send = self._latest_pose
                    queued_at = self._latest_pose_wall_time or time.time()
                    self._pose_dirty = False
                    await asyncio.wait_for(
                        asyncio.to_thread(self._publish_pose_sync, pose_to_send),
                        timeout=6.0,
                    )
                    done_at = time.time()
                    self.state.last_successful_sync_at = round(done_at, 3)
                    self.state.sync_lag_s = round(max(0.0, done_at - queued_at), 3)
                    self.state.pose_sync_count += 1
                    self.state.status = "connected"
                    self.state.last_error = None
                    self._backoff_s = 1.0

                await asyncio.wait_for(
                    self._stop_event.wait(),
                    timeout=self._sync_interval_s,
                )
            except TimeoutError:
                pass
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self.state.status = "degraded"
                self.state.last_error = str(exc)
                self._next_retry_at = time.time() + self._backoff_s
                self._backoff_s = min(15.0, self._backoff_s * 2.0)
                logger.warning("Cyberwave sync degraded (retrying): %s", exc)

    async def close(self) -> None:
        """Stop background sync worker and close Cyberwave client."""
        self._stop_event.set()
        if self._worker_task is not None:
            try:
                await self._worker_task
            except asyncio.CancelledError:
                pass
            self._worker_task = None
        if self._client is not None:
            try:
                await asyncio.to_thread(self._client.disconnect)
            except Exception:
                pass
            self._client = None
        self._twin = None
