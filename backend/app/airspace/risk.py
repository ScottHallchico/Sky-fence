"""Observable operational risk engine (deterministic rules + optional ML second opinion)."""

from collections import deque
from dataclasses import dataclass
from enum import Enum
import math
from pathlib import Path
from typing import Any

import joblib
import numpy as np

from app.airspace.geofence import GeofenceEvaluation
from app.estimation.kalman import EstimatedState
from app.simulation.sensors import ObservationSample


class RiskLevel(str, Enum):
    """Operational risk classes focused on observable airspace safety behaviour."""

    ROUTINE = "routine"
    NEEDS_REVIEW = "needs_review"
    HIGH_OPERATIONAL_RISK = "high_operational_risk"


FEATURE_COLUMNS: list[str] = [
    "distance_to_protected_zone",
    "zone_entry",
    "direction_change_rate",
    "speed_variability",
    "telemetry_dropout_ratio",
    "estimator_uncertainty",
    "time_in_restricted_s",
]


@dataclass(frozen=True, slots=True)
class RiskFeatures:
    """Observable behavioural feature vector for risk rules and classifier."""

    distance_to_protected_zone: float
    zone_entry: bool
    direction_change_rate: float
    speed_variability: float
    telemetry_dropout_ratio: float
    estimator_uncertainty: float
    time_in_restricted_s: float

    def to_vector(self) -> list[float]:
        """Return ordered numeric feature vector matching FEATURE_COLUMNS."""
        return [
            self.distance_to_protected_zone,
            1.0 if self.zone_entry else 0.0,
            self.direction_change_rate,
            self.speed_variability,
            self.telemetry_dropout_ratio,
            self.estimator_uncertainty,
            self.time_in_restricted_s,
        ]


@dataclass(frozen=True, slots=True)
class RiskAssessment:
    """Combined deterministic rules assessment plus optional classifier second opinion."""

    score: float
    level: RiskLevel
    reason_codes: list[str]
    features: RiskFeatures
    classifier_label: str | None = None
    classifier_confidence: float | None = None
    classifier_source: str = "deterministic_only"


class OperationalRiskEngine:
    """Computes observable flight features, deterministic risk score, and optional ML opinion."""

    def __init__(
        self,
        dt: float = 1.0 / 30.0,
        model_path: Path | None = None,
    ) -> None:
        self.dt = dt
        self._speed_window: deque[float] = deque(maxlen=45)
        self._heading_change_window: deque[float] = deque(maxlen=45)
        self._prev_heading: float | None = None
        self._time_in_restricted_s = 0.0
        self._classifier: Any | None = None
        self._model_source = "deterministic_only"
        self._clf_step_counter = 0
        self._last_clf_label: str | None = None
        self._last_clf_conf: float | None = None
        self._prev_zone_entry = False

        if model_path is not None and model_path.exists():
            self.load_classifier(model_path)

    def load_classifier(self, model_path: Path) -> bool:
        """Load trained scikit-learn classifier artifact if available."""
        try:
            bundle = joblib.load(model_path)
            if isinstance(bundle, dict) and "pipeline" in bundle:
                self._classifier = bundle["pipeline"]
                self._model_source = str(bundle.get("dataset_source", "scikit_learn"))
            else:
                self._classifier = bundle
                self._model_source = "scikit_learn"
            return True
        except Exception:
            self._classifier = None
            self._model_source = "deterministic_only"
            return False

    def reset(self) -> None:
        """Clear sliding window kinematics for a fresh scenario run."""
        self._speed_window.clear()
        self._heading_change_window.clear()
        self._prev_heading = None
        self._time_in_restricted_s = 0.0
        self._clf_step_counter = 0
        self._last_clf_label = None
        self._last_clf_conf = None
        self._prev_zone_entry = False

    @property
    def classifier_loaded(self) -> bool:
        """Whether an auxiliary trained ML classifier is active."""
        return self._classifier is not None

    @property
    def classifier_source(self) -> str:
        """Provenance label for the loaded classifier or deterministic fallback."""
        return self._model_source

    def evaluate(
        self,
        estimate: EstimatedState,
        observation: ObservationSample,
        geofence: GeofenceEvaluation,
    ) -> RiskAssessment:
        """Evaluate operational risk from observable track features."""
        vx, vy, vz = estimate.velocity.x, estimate.velocity.y, estimate.velocity.z
        speed = math.sqrt(vx * vx + vy * vy + vz * vz)
        self._speed_window.append(speed)

        horiz_speed = math.hypot(vx, vy)
        if horiz_speed > 0.6:
            heading = math.atan2(-vx, vy)
            if self._prev_heading is not None:
                diff = abs(
                    math.atan2(
                        math.sin(heading - self._prev_heading),
                        math.cos(heading - self._prev_heading),
                    )
                )
                self._heading_change_window.append(diff / self.dt)
            self._prev_heading = heading
        else:
            self._heading_change_window.append(0.0)

        zone_entry = len(geofence.violated_zone_ids) > 0
        if zone_entry:
            self._time_in_restricted_s += self.dt

        speed_var = (
            float(np.std(self._speed_window)) if len(self._speed_window) >= 3 else 0.0
        )
        dir_change_rate = (
            float(np.mean(self._heading_change_window))
            if self._heading_change_window
            else 0.0
        )

        features = RiskFeatures(
            distance_to_protected_zone=round(geofence.min_distance_to_protected_m, 3),
            zone_entry=zone_entry,
            direction_change_rate=round(dir_change_rate, 3),
            speed_variability=round(speed_var, 3),
            telemetry_dropout_ratio=round(observation.dropout_ratio, 4),
            estimator_uncertainty=round(estimate.uncertainty_radius_m, 3),
            time_in_restricted_s=round(self._time_in_restricted_s, 3),
        )

        # Transparent deterministic scoring
        score = 0.05
        if zone_entry:
            score += 0.70 + min(0.2, self._time_in_restricted_s * 0.05)
        elif geofence.approaching_zone_ids:
            proximity_factor = max(
                0.0,
                1.0 - (geofence.min_distance_to_protected_m / 45.0),
            )
            score += 0.32 + 0.25 * proximity_factor

        if geofence.caution_zone_ids:
            score += 0.22
        if "ALTITUDE_BAND_VIOLATION" in geofence.reason_codes:
            score += 0.28
        if "TELEMETRY_LOSS" in geofence.reason_codes:
            score += 0.18
        if "TRACK_UNCERTAINTY_HIGH" in geofence.reason_codes:
            score += 0.15
        if dir_change_rate > 1.2:
            score += 0.08

        score = max(0.0, min(1.0, round(score, 3)))

        if zone_entry or score >= 0.72:
            level = RiskLevel.HIGH_OPERATIONAL_RISK
        elif (
            geofence.approaching_zone_ids
            or geofence.caution_zone_ids
            or score >= 0.35
            or bool(geofence.reason_codes)
        ):
            level = RiskLevel.NEEDS_REVIEW
        else:
            level = RiskLevel.ROUTINE

        if self._classifier is not None:
            if (
                self._clf_step_counter % 5 == 0
                or self._last_clf_label is None
                or zone_entry != self._prev_zone_entry
            ):
                try:
                    row = np.array([features.to_vector()], dtype=np.float64)
                    if hasattr(self._classifier, "predict_proba"):
                        probs = self._classifier.predict_proba(row)[0]
                        best_idx = int(np.argmax(probs))
                        self._last_clf_label = str(self._classifier.classes_[best_idx])
                        self._last_clf_conf = round(float(probs[best_idx]), 3)
                    else:
                        self._last_clf_label = str(self._classifier.predict(row)[0])
                        self._last_clf_conf = None
                except Exception:
                    self._last_clf_label = None
                    self._last_clf_conf = None
            self._prev_zone_entry = zone_entry
            self._clf_step_counter += 1

        return RiskAssessment(
            score=score,
            level=level,
            reason_codes=list(geofence.reason_codes),
            features=features,
            classifier_label=self._last_clf_label,
            classifier_confidence=self._last_clf_conf,
            classifier_source=self._model_source,
        )
