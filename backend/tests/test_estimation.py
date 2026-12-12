"""Unit tests for sensor observation model, Kalman filter, and tracking metrics."""

import numpy as np
import pytest

from app.estimation.kalman import ConstantVelocityKalmanFilter
from app.estimation.metrics import TrackingMetricsTracker
from app.simulation.engine import SimulationEngine
from app.simulation.sensors import ObservationSample, SensorConfig, SensorModel
from app.simulation.state import Vector3


def test_sensor_noise_and_dropout_are_deterministic_for_seed() -> None:
    cfg = SensorConfig(enabled=True, position_noise_std_m=2.0, dropout_prob=0.2)
    s1 = SensorModel(seed=123, config=cfg)
    s2 = SensorModel(seed=123, config=cfg)
    gt = Vector3(10.0, 20.0, 30.0)

    seq1 = [s1.observe(gt) for _ in range(25)]
    seq2 = [s2.observe(gt) for _ in range(25)]
    assert seq1 == seq2


def test_sensor_delay_and_burst_dropout() -> None:
    cfg = SensorConfig(
        enabled=True,
        position_noise_std_m=0.0,
        dropout_prob=0.0,
        burst_dropout_prob=1.0,
        burst_length_frames=4,
    )
    s = SensorModel(seed=1, config=cfg)
    drops = [s.observe(Vector3(1.0, 2.0, 3.0)).valid for _ in range(4)]
    assert drops == [False, False, False, False]
    assert s.consecutive_drops == 4


def test_kalman_covariance_stays_psd_and_tracks_better_than_raw_noise() -> None:
    engine = SimulationEngine(
        scenario_id="airport-demo-01",
        sim_hz=30,
        seed_override=77,
        control_timeout_s=0.0,
    )
    sensor = SensorModel(
        seed=77,
        config=SensorConfig(enabled=True, position_noise_std_m=2.5, dropout_prob=0.1),
    )
    kf = ConstantVelocityKalmanFilter(dt=engine.dt, measurement_noise_std=2.5)
    kf.reset(engine.state.drone.position)
    tracker = TrackingMetricsTracker()

    for _ in range(180):
        engine.apply_control("rogue-01", forward=0.8, strafe=0.3, vertical=0.1)
        sim = engine.step()
        obs = sensor.observe(sim.drone.position)
        est = kf.step(obs)
        tracker.record(sim.drone.position, est.position, obs.position, obs.valid)

        cov = kf.covariance
        assert np.allclose(cov, cov.T, atol=1e-9)
        eigvals = np.linalg.eigvalsh(cov)
        assert np.all(eigvals > 0.0)

    snap = tracker.snapshot()
    assert snap.estimation_rmse_m < snap.raw_observation_rmse_m
    assert snap.rmse_improvement_pct > 25.0


def test_kalman_uncertainty_grows_during_telemetry_dropout() -> None:
    kf = ConstantVelocityKalmanFilter(dt=1.0 / 30.0, measurement_noise_std=1.5)
    kf.reset(Vector3(0.0, 0.0, 20.0))
    initial_radius = kf.current_estimate().uncertainty_radius_m

    dropped = ObservationSample(
        position=None, valid=False, delayed_frames=0, noise_std_m=1.5, dropout_ratio=0.5
    )
    for _ in range(20):
        est = kf.step(dropped)

    assert est.uncertainty_radius_m > initial_radius
