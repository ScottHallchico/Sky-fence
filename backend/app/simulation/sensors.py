"""Observation and sensor-noise model separate from ground-truth simulation."""

from collections import deque
from dataclasses import dataclass

import numpy as np

from app.simulation.state import Vector3


@dataclass(slots=True)
class SensorConfig:
    """Configurable observation noise, latency, and telemetry dropout parameters."""

    enabled: bool = True
    position_noise_std_m: float = 1.6
    dropout_prob: float = 0.05
    burst_dropout_prob: float = 0.01
    burst_length_frames: int = 10
    delay_frames: int = 0


@dataclass(frozen=True, slots=True)
class ObservationSample:
    """Noisy/incomplete position measurement fed to the state estimator."""

    position: Vector3 | None
    valid: bool
    delayed_frames: int
    noise_std_m: float
    dropout_ratio: float


class SensorModel:
    """Generates noisy, delayed, or dropped position observations from ground truth."""

    def __init__(self, seed: int = 42, config: SensorConfig | None = None) -> None:
        self.seed = seed
        self.config = config or SensorConfig()
        self._rng = np.random.default_rng(seed)
        self._delay_buffer: deque[Vector3] = deque(maxlen=64)
        self._burst_remaining = 0
        self._total_steps = 0
        self._dropped_steps = 0
        self._consecutive_drops = 0

    def reset(self, seed: int | None = None) -> None:
        """Reset RNG and dropout state for deterministic scenario replay."""
        if seed is not None:
            self.seed = seed
        self._rng = np.random.default_rng(self.seed)
        self._delay_buffer.clear()
        self._burst_remaining = 0
        self._total_steps = 0
        self._dropped_steps = 0
        self._consecutive_drops = 0

    @property
    def consecutive_drops(self) -> int:
        """Number of consecutive missing observations."""
        return self._consecutive_drops

    @property
    def dropout_ratio(self) -> float:
        """Cumulative fraction of dropped observations."""
        if self._total_steps == 0:
            return 0.0
        return self._dropped_steps / self._total_steps

    def update_config(self, config: SensorConfig) -> None:
        """Update sensor configuration live without resetting RNG seed."""
        self.config = config

    def observe(self, ground_truth_position: Vector3) -> ObservationSample:
        """Sample a position observation from exact ground truth."""
        self._total_steps += 1
        self._delay_buffer.append(ground_truth_position)

        delay = max(0, min(self.config.delay_frames, len(self._delay_buffer) - 1))
        source_pos = self._delay_buffer[-1 - delay]

        if not self.config.enabled:
            self._consecutive_drops = 0
            return ObservationSample(
                position=source_pos,
                valid=True,
                delayed_frames=delay,
                noise_std_m=0.0,
                dropout_ratio=self.dropout_ratio,
            )

        # Trigger or continue simulated telemetry dropout burst
        if self._burst_remaining > 0:
            self._burst_remaining -= 1
            self._dropped_steps += 1
            self._consecutive_drops += 1
            return ObservationSample(
                position=None,
                valid=False,
                delayed_frames=delay,
                noise_std_m=self.config.position_noise_std_m,
                dropout_ratio=self.dropout_ratio,
            )

        if self.config.burst_dropout_prob > 0.0 and (
            float(self._rng.random()) < self.config.burst_dropout_prob
        ):
            self._burst_remaining = max(0, self.config.burst_length_frames - 1)
            self._dropped_steps += 1
            self._consecutive_drops += 1
            return ObservationSample(
                position=None,
                valid=False,
                delayed_frames=delay,
                noise_std_m=self.config.position_noise_std_m,
                dropout_ratio=self.dropout_ratio,
            )

        if self.config.dropout_prob > 0.0 and (
            float(self._rng.random()) < self.config.dropout_prob
        ):
            self._dropped_steps += 1
            self._consecutive_drops += 1
            return ObservationSample(
                position=None,
                valid=False,
                delayed_frames=delay,
                noise_std_m=self.config.position_noise_std_m,
                dropout_ratio=self.dropout_ratio,
            )

        noise = self._rng.normal(
            loc=0.0,
            scale=max(0.0, self.config.position_noise_std_m),
            size=3,
        )
        noisy_pos = Vector3(
            x=float(source_pos.x + noise[0]),
            y=float(source_pos.y + noise[1]),
            z=float(max(0.0, source_pos.z + noise[2])),
        )
        self._consecutive_drops = 0
        return ObservationSample(
            position=noisy_pos,
            valid=True,
            delayed_frames=delay,
            noise_std_m=self.config.position_noise_std_m,
            dropout_ratio=self.dropout_ratio,
        )
