/**
 * Shared TypeScript contracts matching the authoritative Python FastAPI / WebSocket schemas.
 */

export type SimulationStatus = "running" | "paused";

export type CameraMode = "chase" | "orbit" | "tower";

export type ConnectionStatus =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "error";

export type RiskLevel = "routine" | "needs_review" | "high_operational_risk";

export type IncidentStatus = "needs_review" | "acknowledged" | "resolved";

export type IncidentSeverity = "info" | "warning" | "high" | "critical";

export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export interface Orientation {
  roll: number;
  pitch: number;
  yaw: number;
}

export interface WorldBounds {
  x_min: number;
  x_max: number;
  y_min: number;
  y_max: number;
  z_min: number;
  z_max: number;
}

export interface ControlInput {
  forward: number;
  strafe: number;
  vertical: number;
}

export interface GroundTruthState {
  position: Vector3;
  velocity: Vector3;
  orientation: Orientation;
  speed: number;
}

export interface ObservationState {
  position: Vector3 | null;
  valid: boolean;
  delayed_frames: number;
  noise_std_m: number;
  dropout_ratio: number;
}

export interface EstimateState {
  position: Vector3;
  velocity: Vector3;
  position_std: Vector3;
  uncertainty_radius_m: number;
  innovation_norm_m: number;
}

export interface SensorConfig {
  enabled: boolean;
  position_noise_std_m: number;
  dropout_prob: number;
  burst_dropout_prob: number;
  burst_length_frames: number;
  delay_frames: number;
}

export interface GeofenceSnapshot {
  min_distance_to_protected_m: number;
  violated_zone_ids: string[];
  approaching_zone_ids: string[];
  caution_zone_ids: string[];
  reason_codes: string[];
  recommended_holding_zone_id: string;
}

export interface RiskSnapshot {
  score: number;
  level: RiskLevel;
  reason_codes: string[];
  classifier_label: string | null;
  classifier_confidence: number | null;
  classifier_source: string;
}

export interface TrackingMetrics {
  sample_count: number;
  valid_observation_count: number;
  dropped_observation_count: number;
  dropout_ratio: number;
  estimation_rmse_m: number;
  raw_observation_rmse_m: number;
  rmse_improvement_pct: number;
  last_position_error_m: number;
}

export interface DroneStateMessage {
  type: "drone.state";
  scenario_id: string;
  drone_id: string;
  status: SimulationStatus;
  timestamp: number;
  frame: number;
  sim_hz: number;
  bounds: WorldBounds;
  ground_truth: GroundTruthState;
  observation: ObservationState;
  estimate: EstimateState;
  geofence: GeofenceSnapshot;
  risk: RiskSnapshot;
  metrics: TrackingMetrics;
  sensors: SensorConfig;
  control_input: ControlInput;
}

export interface AirspaceZone {
  zone_id: string;
  name: string;
  zone_type: "protected" | "caution" | "holding";
  shape: "box" | "cylinder";
  description: string;
  active: boolean;
  approach_buffer_m: number;
  x_min: number;
  x_max: number;
  y_min: number;
  y_max: number;
  center_x: number;
  center_y: number;
  radius_m: number;
  z_min: number;
  z_max: number;
}

export interface VirtualResponseAction {
  response_type: string;
  human_authorization_required: boolean;
  recommended_holding_zone_id: string;
  highlighted_zone_ids: string[];
}

export interface IncidentRecord {
  incident_id: string;
  scenario_id: string;
  drone_id: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  title: string;
  summary: string;
  reason_codes: string[];
  evidence: Record<string, unknown>;
  response: VirtualResponseAction;
  created_sim_time: number;
  created_frame: number;
  updated_sim_time: number;
  acknowledged_at_sim_time: number | null;
  resolved_at_sim_time: number | null;
  cyberwave_alert_id: string | null;
  cyberwave_sync_status: string;
  explanation_text: string | null;
  explanation_source: string;
  prune_receipt_id: string | null;
  prune_verification_status: string | null;
}

export interface TimelineEvent {
  event_id: string;
  event_type: string;
  scenario_id: string;
  timestamp: number;
  frame: number;
  severity: string;
  message: string;
  metadata: Record<string, unknown>;
}

export interface IntegrationsStatus {
  cyberwave: {
    enabled: boolean;
    configured: boolean;
    status: string;
    mode: string;
    asset_key: string;
    environment_id: string | null;
    twin_uuid: string | null;
    twin_class: string | null;
    last_successful_sync_at: number | null;
    sync_lag_s: number | null;
    pose_sync_count: number;
    alert_sync_count: number;
    last_error: string | null;
  };
  adaption: {
    configured: boolean;
    status: string;
    dataset_source: string;
    model_loaded: boolean;
    last_error: string | null;
  };
  prune: {
    configured: boolean;
    status: string;
    provider: string;
    model: string;
    receipt_count: number;
    verified_receipt_count: number;
    last_receipt_id: string | null;
    last_error: string | null;
  };
}

export interface MetricsResponse {
  scenario_id: string;
  frame: number;
  timestamp: number;
  tracking: TrackingMetrics;
  detection_latency_s: number | null;
  incident_count: number;
  cyberwave_alert_sync_rate: number;
  cyberwave_sync_lag_s: number | null;
  classifier_evaluation: {
    dataset_source: string;
    train_samples: number;
    test_samples: number;
    macro_f1: number;
    weighted_f1: number;
    routine_false_positive_rate: number;
  } | null;
}

export interface WSIncidentMessage {
  type: "incident.event";
  action: "created" | "acknowledged" | "resolved" | "updated";
  incident: IncidentRecord;
}

export interface WSErrorMessage {
  type: "error";
  code: string;
  message: string;
}

export interface WSPongMessage {
  type: "pong";
  server_timestamp: number;
  client_time: number | null;
}

export type WSInboundMessage =
  | DroneStateMessage
  | WSIncidentMessage
  | WSErrorMessage
  | WSPongMessage;

export interface HealthResponse {
  status: "ok";
  service: string;
  version: string;
  active_scenario_id: string;
  simulation_status: SimulationStatus;
  sim_hz: number;
  frame: number;
  timestamp: number;
  connected_clients: number;
}

export interface ScenarioSummary {
  scenario_id: string;
  name: string;
  description: string;
  drone_id: string;
  seed: number;
  initial_position: Vector3;
  bounds: WorldBounds;
  active: boolean;
}

export interface ScenarioActionResponse {
  scenario_id: string;
  action: "start" | "pause" | "reset";
  status: SimulationStatus;
  state: DroneStateMessage;
}

export interface ControlResponse {
  scenario_id: string;
  drone_id: string;
  accepted: boolean;
  control_input: ControlInput;
}

export interface LayerVisibility {
  zones: boolean;
  groundTruth: boolean;
  observations: boolean;
  estimate: boolean;
}
