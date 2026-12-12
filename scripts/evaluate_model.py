"""Train and evaluate the operational-risk classifier using scenario-level splits."""

import json
from pathlib import Path
import sys

import joblib
import numpy as np
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import classification_report, confusion_matrix
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.airspace.geofence import GeofenceEngine
from app.airspace.risk import FEATURE_COLUMNS, OperationalRiskEngine, RiskLevel
from app.airspace.zones import ZoneType
from app.estimation.kalman import ConstantVelocityKalmanFilter
from app.estimation.metrics import TrackingMetricsTracker
from app.simulation.engine import SimulationEngine
from app.simulation.sensors import SensorConfig, SensorModel

CLASSES = [
    RiskLevel.ROUTINE.value,
    RiskLevel.NEEDS_REVIEW.value,
    RiskLevel.HIGH_OPERATIONAL_RISK.value,
]


def _load_split_dataset(path: Path):
    X_train, y_train, X_test, y_test = [], [], [], []
    with path.open("r", encoding="utf-8") as fh:
        for line in fh:
            row = json.loads(line)
            vec = [
                float(row["distance_to_protected_zone"]),
                1.0 if row["zone_entry"] else 0.0,
                float(row["direction_change_rate"]),
                float(row["speed_variability"]),
                float(row["telemetry_dropout_ratio"]),
                float(row["estimator_uncertainty"]),
                float(row["time_in_restricted_s"]),
            ]
            if row["split"] == "train":
                X_train.append(vec)
                y_train.append(row["label"])
            else:
                X_test.append(vec)
                y_test.append(row["label"])
    return (
        np.array(X_train, dtype=np.float64),
        np.array(y_train),
        np.array(X_test, dtype=np.float64),
        np.array(y_test),
    )


def _evaluate_estimation_and_latency(model_path: Path) -> dict:
    """Measure tracking RMSE and incursion detection latency on an unseen noisy seed."""
    engine = SimulationEngine(
        scenario_id="airport-demo-01",
        sim_hz=30,
        seed_override=999,
        control_timeout_s=0.0,
    )
    sensor = SensorModel(
        seed=999,
        config=SensorConfig(
            enabled=True,
            position_noise_std_m=2.2,
            dropout_prob=0.12,
            burst_dropout_prob=0.02,
            burst_length_frames=6,
        ),
    )
    kalman = ConstantVelocityKalmanFilter(dt=engine.dt, measurement_noise_std=2.2)
    kalman.reset(engine.state.drone.position)
    geofence = GeofenceEngine()
    risk_engine = OperationalRiskEngine(dt=engine.dt, model_path=model_path)
    tracker = TrackingMetricsTracker()

    true_entry_time = None
    detected_time = None

    for _ in range(210):
        # Fly straight East-North toward Runway 36 corridor
        engine.apply_control("rogue-01", forward=0.75, strafe=0.85, vertical=0.0)
        sim = engine.step()
        obs = sensor.observe(sim.drone.position)
        est = kalman.step(obs)
        tracker.record(sim.drone.position, est.position, obs.position, obs.valid)
        gf = geofence.evaluate(est, consecutive_drops=sensor.consecutive_drops)
        risk = risk_engine.evaluate(est, obs, gf)

        for zone in geofence.zones:
            if zone.zone_type == ZoneType.PROTECTED and zone.contains(sim.drone.position):
                if true_entry_time is None:
                    true_entry_time = sim.timestamp

        if detected_time is None and "PROTECTED_ZONE_ENTRY" in gf.reason_codes:
            detected_time = sim.timestamp

    snap = tracker.snapshot()
    latency_s = (
        round(detected_time - true_entry_time, 3)
        if true_entry_time is not None and detected_time is not None
        else None
    )
    return {
        "eval_seed": 999,
        "noise_std_m": 2.2,
        "dropout_prob": 0.12,
        "sample_count": snap.sample_count,
        "estimation_rmse_m": round(snap.estimation_rmse_m, 4),
        "raw_observation_rmse_m": round(snap.raw_observation_rmse_m, 4),
        "rmse_improvement_pct": round(snap.rmse_improvement_pct, 2),
        "detection_latency_s": latency_s,
    }


def main() -> int:
    dataset_path = REPO_ROOT / "data" / "generated" / "scenarios_dataset.jsonl"
    if not dataset_path.exists():
        raise FileNotFoundError(
            f"{dataset_path} missing. Run scripts/generate_scenarios.py first."
        )

    X_train, y_train, X_test, y_test = _load_split_dataset(dataset_path)

    pipeline = Pipeline(
        [
            ("scaler", StandardScaler()),
            (
                "clf",
                RandomForestClassifier(
                    n_estimators=24,
                    max_depth=8,
                    class_weight="balanced",
                    random_state=42,
                ),
            ),
        ]
    )
    pipeline.fit(X_train, y_train)
    y_pred = pipeline.predict(X_test)

    report = classification_report(
        y_test, y_pred, labels=CLASSES, output_dict=True, zero_division=0
    )
    cm = confusion_matrix(y_test, y_pred, labels=CLASSES).tolist()

    # False-positive rate on routine test frames (routine misclassified as needs_review/high)
    routine_mask = y_test == RiskLevel.ROUTINE.value
    routine_total = int(np.sum(routine_mask))
    routine_fp = (
        int(np.sum(y_pred[routine_mask] != RiskLevel.ROUTINE.value))
        if routine_total > 0
        else 0
    )
    fpr = round(routine_fp / routine_total, 4) if routine_total > 0 else 0.0

    models_dir = REPO_ROOT / "models"
    models_dir.mkdir(parents=True, exist_ok=True)
    model_path = models_dir / "risk_classifier.joblib"

    artifact = {
        "pipeline": pipeline,
        "feature_columns": FEATURE_COLUMNS,
        "classes": CLASSES,
        "dataset_source": "simulator_structured",
        "dataset_version": "v1.0-simulator-structured",
    }
    joblib.dump(artifact, model_path)

    tracking_eval = _evaluate_estimation_and_latency(model_path)

    eval_payload = {
        "model_path": str(model_path.relative_to(REPO_ROOT)),
        "dataset_source": "simulator_structured",
        "train_samples": int(len(X_train)),
        "test_samples": int(len(X_test)),
        "classes": CLASSES,
        "macro_f1": round(float(report["macro avg"]["f1-score"]), 4),
        "weighted_f1": round(float(report["weighted avg"]["f1-score"]), 4),
        "routine_false_positive_rate": fpr,
        "per_class": {
            cls: {
                "precision": round(float(report[cls]["precision"]), 4),
                "recall": round(float(report[cls]["recall"]), 4),
                "f1": round(float(report[cls]["f1-score"]), 4),
                "support": int(report[cls]["support"]),
            }
            for cls in CLASSES
        },
        "confusion_matrix": cm,
        "tracking_and_latency_eval": tracking_eval,
    }

    eval_path = REPO_ROOT / "data" / "processed" / "model_evaluation.json"
    eval_path.parent.mkdir(parents=True, exist_ok=True)
    eval_path.write_text(json.dumps(eval_payload, indent=2), encoding="utf-8")
    print(json.dumps(eval_payload, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
