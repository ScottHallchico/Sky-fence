"""Linear 6-DOF constant-velocity Kalman filter for 3D position/velocity estimation.

State vector: x = [px, py, pz, vx, vy, vz]^T in local ENU meters & m/s.
Only noisy/incomplete position observations z_t = H x_t + v_t are fed into
the filter (never ground truth).
"""

from dataclasses import dataclass
import math

import numpy as np
from numpy.typing import NDArray

from app.simulation.sensors import ObservationSample
from app.simulation.state import Vector3


@dataclass(frozen=True, slots=True)
class EstimatedState:
    """Kalman filter state and covariance summary."""

    position: Vector3
    velocity: Vector3
    position_std: Vector3
    uncertainty_radius_m: float
    innovation_norm_m: float
    initialized: bool


class ConstantVelocityKalmanFilter:
    """Discrete-time linear Kalman filter over [px, py, pz, vx, vy, vz]."""

    def __init__(
        self,
        dt: float,
        process_accel_std: float = 4.5,
        measurement_noise_std: float = 1.6,
    ) -> None:
        if dt <= 0.0:
            raise ValueError(f"dt must be positive, got {dt}")
        self.dt = dt
        self.process_accel_std = process_accel_std
        self.measurement_noise_std = max(0.05, measurement_noise_std)

        self._F: NDArray[np.float64] = np.eye(6, dtype=np.float64)
        self._F[0, 3] = dt
        self._F[1, 4] = dt
        self._F[2, 5] = dt

        self._H: NDArray[np.float64] = np.zeros((3, 6), dtype=np.float64)
        self._H[0, 0] = 1.0
        self._H[1, 1] = 1.0
        self._H[2, 2] = 1.0

        self._Q: NDArray[np.float64] = self._build_process_noise(dt, process_accel_std)
        self._R: NDArray[np.float64] = (
            self.measurement_noise_std**2
        ) * np.eye(3, dtype=np.float64)

        self._x: NDArray[np.float64] = np.zeros(6, dtype=np.float64)
        self._P: NDArray[np.float64] = np.eye(6, dtype=np.float64) * 25.0
        self._initialized = False
        self._last_innovation_norm = 0.0

    @staticmethod
    def _build_process_noise(dt: float, accel_std: float) -> NDArray[np.float64]:
        q = accel_std**2
        dt2 = dt * dt
        dt3 = dt2 * dt / 2.0
        dt4 = (dt2 * dt2) / 4.0
        block = np.zeros((6, 6), dtype=np.float64)
        for axis in range(3):
            block[axis, axis] = dt4 * q
            block[axis, axis + 3] = dt3 * q
            block[axis + 3, axis] = dt3 * q
            block[axis + 3, axis + 3] = dt2 * q
        return block

    def reset(self, initial_position: Vector3 | None = None) -> EstimatedState:
        """Reset filter state and covariance."""
        self._x = np.zeros(6, dtype=np.float64)
        if initial_position is not None:
            self._x[0] = initial_position.x
            self._x[1] = initial_position.y
            self._x[2] = initial_position.z
            self._P = np.diag([4.0, 4.0, 4.0, 4.0, 4.0, 4.0]).astype(np.float64)
            self._initialized = True
        else:
            self._P = np.eye(6, dtype=np.float64) * 25.0
            self._initialized = False
        self._last_innovation_norm = 0.0
        return self.current_estimate()

    @property
    def covariance(self) -> NDArray[np.float64]:
        """Return a copy of the 6x6 state covariance matrix P."""
        return self._P.copy()

    def step(self, observation: ObservationSample) -> EstimatedState:
        """Run prediction and optional measurement update from an observation."""
        # Update R dynamically if noise configuration changed
        r_std = max(0.15, observation.noise_std_m or self.measurement_noise_std)
        self._R = (r_std**2) * np.eye(3, dtype=np.float64)

        if not self._initialized:
            if observation.valid and observation.position is not None:
                self._x[0] = observation.position.x
                self._x[1] = observation.position.y
                self._x[2] = observation.position.z
                self._initialized = True
                self._P = np.diag([r_std**2, r_std**2, r_std**2, 9.0, 9.0, 9.0]).astype(
                    np.float64
                )
            return self.current_estimate()

        # Predict step
        self._x = self._F @ self._x
        self._P = self._F @ self._P @ self._F.T + self._Q

        # Measurement update only when observation is valid
        if observation.valid and observation.position is not None:
            z = observation.position.to_array()
            y_innov = z - (self._H @ self._x)
            self._last_innovation_norm = float(np.linalg.norm(y_innov))

            S = self._H @ self._P @ self._H.T + self._R
            K = np.linalg.solve(S.T, (self._P @ self._H.T).T).T

            self._x = self._x + (K @ y_innov)
            # Joseph form maintains symmetry and positive semi-definiteness
            I_KH = np.eye(6, dtype=np.float64) - (K @ self._H)
            self._P = I_KH @ self._P @ I_KH.T + K @ self._R @ K.T
            self._P = 0.5 * (self._P + self._P.T)

        # Altitude cannot be negative physically
        self._x[2] = max(0.0, float(self._x[2]))
        return self.current_estimate()

    def current_estimate(self) -> EstimatedState:
        """Return the current estimated pose and uncertainty summary."""
        var_x = max(0.0, float(self._P[0, 0]))
        var_y = max(0.0, float(self._P[1, 1]))
        var_z = max(0.0, float(self._P[2, 2]))
        uncertainty_radius = math.sqrt(var_x + var_y + var_z)
        return EstimatedState(
            position=Vector3(float(self._x[0]), float(self._x[1]), float(self._x[2])),
            velocity=Vector3(float(self._x[3]), float(self._x[4]), float(self._x[5])),
            position_std=Vector3(math.sqrt(var_x), math.sqrt(var_y), math.sqrt(var_z)),
            uncertainty_radius_m=uncertainty_radius,
            innovation_norm_m=self._last_innovation_norm,
            initialized=self._initialized,
        )
