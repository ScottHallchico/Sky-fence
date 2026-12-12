"""Generate validated, scenario-split synthetic telemetry datasets from SkyFence simulator."""

import json
from pathlib import Path
import sys

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.airspace.geofence import GeofenceEngine
from app.airspace.risk import OperationalRiskEngine
from app.estimation.kalman import ConstantVelocityKalmanFilter
from app.integrations.adaption import (
    AdaptionClientWrapper,
    validate_and_deduplicate_rows,
)
from app.simulation.engine import SimulationEngine
from app.simulation.sensors import SensorConfig, SensorModel


def simulate_trajectory(
    *,
    scenario_tag: str,
    seed: int,
    family: str,
    noise_std_m: float,
    dropout_prob: float,
) -> list[dict]:
    """Run one deterministic scenario trajectory and extract labeled feature rows."""
    preset_id = (
        "tower-overwatch-03"
        if family == "caution_apron"
        else "runway-centerline-02"
        if family in ("corridor_incursion", "dropout_recovery")
        else "airport-demo-01"
    )
    engine = SimulationEngine(
        scenario_id=preset_id,
        sim_hz=30,
        seed_override=seed,
        control_timeout_s=0.0,
    )
    sensor = SensorModel(
        seed=seed,
        config=SensorConfig(
            enabled=True,
            position_noise_std_m=noise_std_m,
            dropout_prob=dropout_prob,
            burst_dropout_prob=0.02 if family == "dropout_recovery" else 0.0,
            burst_length_frames=8,
        ),
    )
    kalman = ConstantVelocityKalmanFilter(
        dt=engine.dt,
        measurement_noise_std=max(0.5, noise_std_m),
    )
    kalman.reset(engine.state.drone.position)
    geofence = GeofenceEngine()
    risk_engine = OperationalRiskEngine(dt=engine.dt)

    rows: list[dict] = []
    for frame in range(1, 241):
        if family == "routine_perimeter":
            # Fly west & south away from runway/apron
            fwd, strf, vrt = -0.35, -0.45, 0.05
        elif family == "boundary_approach":
            # Gradually approach runway edge and pull back
            fwd, strf, vrt = (0.35, 0.75, 0.0) if frame < 110 else (-0.2, -0.8, 0.0)
        elif family == "corridor_incursion":
            # Fly directly down Runway 36 corridor
            fwd, strf, vrt = 0.9, 0.0, 0.1
        elif family == "caution_apron":
            # Fly south into terminal/apron caution area
            fwd, strf, vrt = -0.8, 0.1, -0.1
        elif family == "altitude_exceedance":
            # Climb above 120m ceiling in SW quadrant
            fwd, strf, vrt = -0.2, -0.3, 1.0
        else:
            # dropout_recovery: approach runway with bursty sensor drops & turns
            fwd = 0.75
            strf = 0.55 if (frame // 30) % 2 == 0 else -0.35
            vrt = 0.15

        engine.apply_control(engine.active_drone_id, fwd, strf, vrt)
        sim_state = engine.step()
        obs = sensor.observe(sim_state.drone.position)
        est = kalman.step(obs)
        gf = geofence.evaluate(est, consecutive_drops=sensor.consecutive_drops)
        assessment = risk_engine.evaluate(est, obs, gf)

        # Sample every 12 frames (0.4s) to reduce temporal correlation within run
        if frame % 12 == 0:
            rows.append(
                {
                    "scenario_id": f"{scenario_tag}-s{seed}",
                    "seed": seed,
                    "distance_to_protected_zone": assessment.features.distance_to_protected_zone,
                    "zone_entry": assessment.features.zone_entry,
                    "direction_change_rate": assessment.features.direction_change_rate,
                    "speed_variability": assessment.features.speed_variability,
                    "telemetry_dropout_ratio": assessment.features.telemetry_dropout_ratio,
                    "estimator_uncertainty": assessment.features.estimator_uncertainty,
                    "time_in_restricted_s": assessment.features.time_in_restricted_s,
                    "label": assessment.level.value,
                }
            )
    return rows


def main() -> int:
    generated_dir = REPO_ROOT / "data" / "generated"
    processed_dir = REPO_ROOT / "data" / "processed"
    generated_dir.mkdir(parents=True, exist_ok=True)
    processed_dir.mkdir(parents=True, exist_ok=True)

    families = [
        ("routine_perimeter", 1.2, 0.02),
        ("boundary_approach", 1.5, 0.05),
        ("corridor_incursion", 1.8, 0.05),
        ("caution_apron", 1.4, 0.04),
        ("altitude_exceedance", 1.6, 0.05),
        ("dropout_recovery", 2.4, 0.20),
    ]

    # Scenario-level split: seeds 100..103 = train, seeds 200..201 = unseen test
    train_seeds = [100, 101, 102, 103]
    test_seeds = [200, 201]

    raw_train: list[dict] = []
    raw_test: list[dict] = []

    for family, noise_std, drop_prob in families:
        for seed in train_seeds:
            raw_train.extend(
                simulate_trajectory(
                    scenario_tag=f"train-{family}",
                    seed=seed,
                    family=family,
                    noise_std_m=noise_std,
                    dropout_prob=drop_prob,
                )
            )
        for seed in test_seeds:
            raw_test.extend(
                simulate_trajectory(
                    scenario_tag=f"test-{family}",
                    seed=seed,
                    family=family,
                    noise_std_m=noise_std,
                    dropout_prob=drop_prob,
                )
            )

    valid_train, rejected_train = validate_and_deduplicate_rows(raw_train)
    valid_test, rejected_test = validate_and_deduplicate_rows(raw_test)

    # Probe Adaption if key is configured in environment
    import os

    adaption_wrapper = AdaptionClientWrapper(
        api_key=os.environ.get("ADAPTION_API_KEY", "")
    )
    adaption_status = adaption_wrapper.probe_connection()

    out_jsonl = generated_dir / "scenarios_dataset.jsonl"
    with out_jsonl.open("w", encoding="utf-8") as fh:
        for row in valid_train:
            fh.write(json.dumps({**row.model_dump(), "split": "train"}) + "\n")
        for row in valid_test:
            fh.write(json.dumps({**row.model_dump(), "split": "test"}) + "\n")

    summary = {
        "dataset_version": "v1.0-simulator-structured",
        "dataset_source": "simulator_structured",
        "adaption_status": adaption_status.status,
        "train_seeds": train_seeds,
        "test_seeds": test_seeds,
        "train_rows_valid": len(valid_train),
        "train_rows_rejected_or_deduped": rejected_train,
        "test_rows_valid": len(valid_test),
        "test_rows_rejected_or_deduped": rejected_test,
    }
    (processed_dir / "dataset_summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
