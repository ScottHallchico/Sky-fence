"""Tracking accuracy and dropout metrics comparing estimator vs raw observations."""

from dataclasses import dataclass
import math

from app.simulation.state import Vector3


@dataclass(frozen=True, slots=True)
class EstimationMetricsSnapshot:
    """Summary evaluation metrics for state estimation performance."""

    sample_count: int
    valid_observation_count: int
    dropped_observation_count: int
    dropout_ratio: float
    estimation_rmse_m: float
    raw_observation_rmse_m: float
    rmse_improvement_pct: float
    last_position_error_m: float


class TrackingMetricsTracker:
    """Online accumulator for ground-truth vs observation vs estimator RMSE."""

    def __init__(self) -> None:
        self._sample_count = 0
        self._valid_obs_count = 0
        self._dropped_obs_count = 0
        self._est_sq_err_sum = 0.0
        self._obs_sq_err_sum = 0.0
        self._last_pos_err = 0.0

    def reset(self) -> None:
        """Reset accumulated error statistics."""
        self._sample_count = 0
        self._valid_obs_count = 0
        self._dropped_obs_count = 0
        self._est_sq_err_sum = 0.0
        self._obs_sq_err_sum = 0.0
        self._last_pos_err = 0.0

    def record(
        self,
        ground_truth: Vector3,
        estimated: Vector3,
        observation: Vector3 | None,
        observation_valid: bool,
    ) -> None:
        """Record one simulation tick of position errors."""
        self._sample_count += 1
        dx = estimated.x - ground_truth.x
        dy = estimated.y - ground_truth.y
        dz = estimated.z - ground_truth.z
        sq_err = dx * dx + dy * dy + dz * dz
        self._est_sq_err_sum += sq_err
        self._last_pos_err = math.sqrt(sq_err)

        if observation_valid and observation is not None:
            self._valid_obs_count += 1
            odx = observation.x - ground_truth.x
            ody = observation.y - ground_truth.y
            odz = observation.z - ground_truth.z
            self._obs_sq_err_sum += odx * odx + ody * ody + odz * odz
        else:
            self._dropped_obs_count += 1

    def snapshot(self) -> EstimationMetricsSnapshot:
        """Compute current RMSE and dropout summary."""
        est_rmse = (
            math.sqrt(self._est_sq_err_sum / self._sample_count)
            if self._sample_count > 0
            else 0.0
        )
        obs_rmse = (
            math.sqrt(self._obs_sq_err_sum / self._valid_obs_count)
            if self._valid_obs_count > 0
            else 0.0
        )
        improvement = (
            ((obs_rmse - est_rmse) / obs_rmse) * 100.0
            if obs_rmse > 1e-6
            else 0.0
        )
        dropout_ratio = (
            self._dropped_obs_count / self._sample_count
            if self._sample_count > 0
            else 0.0
        )
        return EstimationMetricsSnapshot(
            sample_count=self._sample_count,
            valid_observation_count=self._valid_obs_count,
            dropped_observation_count=self._dropped_obs_count,
            dropout_ratio=dropout_ratio,
            estimation_rmse_m=est_rmse,
            raw_observation_rmse_m=obs_rmse,
            rmse_improvement_pct=improvement,
            last_position_error_m=self._last_pos_err,
        )
