import { useState } from "react";
import {
  compassCardinal,
  radToDeg,
  yawToCompassDeg,
} from "../scene/coordinates";
import type {
  DroneStateMessage,
  IncidentRecord,
  IntegrationsStatus,
  MetricsResponse,
  TimelineEvent,
} from "../types/simulation";

interface OperationsPanelProps {
  simState: DroneStateMessage | null;
  incidents: IncidentRecord[];
  timeline: TimelineEvent[];
  integrations: IntegrationsStatus | null;
  metricsReport: MetricsResponse | null;
  onAcknowledgeIncident: (incidentId: string) => Promise<void>;
  onResolveIncident: (incidentId: string) => Promise<void>;
  onExplainIncident: (incidentId: string) => Promise<void>;
}

type OpsTab = "telemetry" | "incidents" | "timeline" | "integrations";

function fmt(value: number | undefined, decimals = 2): string {
  if (value === undefined || Number.isNaN(value)) {
    return "—";
  }
  return value.toFixed(decimals);
}

export function OperationsPanel({
  simState,
  incidents,
  timeline,
  integrations,
  metricsReport,
  onAcknowledgeIncident,
  onResolveIncident,
  onExplainIncident,
}: OperationsPanelProps) {
  const [activeTab, setActiveTab] = useState<OpsTab>("telemetry");
  const [explainingId, setExplainingId] = useState<string | null>(null);
  const [explainFeedback, setExplainFeedback] = useState<Record<string, string>>({});

  const pos = simState?.ground_truth.position;
  const est = simState?.estimate;
  const vel = simState?.ground_truth.velocity;
  const ori = simState?.ground_truth.orientation;
  const risk = simState?.risk;
  const geofence = simState?.geofence;
  const metrics = simState?.metrics;

  const headingDeg = ori ? yawToCompassDeg(ori.yaw) : 0;
  const headingCard = compassCardinal(headingDeg);
  const unresolvedCount = incidents.filter((i) => i.status !== "resolved").length;

  const handleExplain = async (incidentId: string) => {
    setExplainingId(incidentId);
    try {
      await onExplainIncident(incidentId);
      setExplainFeedback((prev) => ({
        ...prev,
        [incidentId]: `Updated at ${new Date().toLocaleTimeString()}`,
      }));
    } finally {
      setExplainingId(null);
    }
  };

  return (
    <aside className="ops-panel glass-panel" aria-label="Operations and Telemetry">
      {/* Always-visible Risk & Geofence Summary */}
      <div className={`risk-banner risk-banner--${risk?.level ?? "routine"}`}>
        <div className="risk-banner__top">
          <div>
            <span className="metric-key">OPERATIONAL RISK</span>
            <div className="risk-banner__score">
              <strong>
                {risk
                  ? `${risk.level.replace(/_/g, " ").toUpperCase()} (${(risk.score * 100).toFixed(0)}%)`
                  : "ROUTINE"}
              </strong>
            </div>
          </div>
          <div className="risk-banner__dist">
            <span className="metric-key">ZONE DIST</span>
            <strong>
              {geofence
                ? `${geofence.min_distance_to_protected_m.toFixed(1)} m`
                : "—"}
            </strong>
          </div>
        </div>

        {risk && risk.reason_codes.length > 0 && (
          <div className="reason-chip-row">
            {risk.reason_codes.map((code) => (
              <span key={code} className="reason-chip">
                {code}
              </span>
            ))}
          </div>
        )}

        {risk?.classifier_label && (
          <div className="classifier-opinion">
            ML 2nd opinion: <strong>{risk.classifier_label}</strong> (
            {((risk.classifier_confidence ?? 0) * 100).toFixed(0)}% ·{" "}
            {risk.classifier_source})
          </div>
        )}
      </div>

      {/* Panel Tabs */}
      <div className="ops-tabs" role="tablist">
        {(
          [
            ["telemetry", "Telemetry"],
            ["incidents", `Incidents (${unresolvedCount})`],
            ["timeline", "Timeline"],
            ["integrations", "Integrations"],
          ] as [OpsTab, string][]
        ).map(([tabKey, label]) => (
          <button
            key={tabKey}
            type="button"
            role="tab"
            aria-selected={activeTab === tabKey}
            className={`ops-tab ${activeTab === tabKey ? "is-active" : ""}`}
            onClick={(e) => {
              e.currentTarget.blur();
              setActiveTab(tabKey);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab Body */}
      <div className="ops-body">
        {activeTab === "telemetry" && (
          <div className="telemetry-tab">
            <div className="panel-header">
              <div>
                <h2 className="panel-title">TELEMETRY</h2>
                <span className="panel-caption">
                  AUTHORITATIVE ENGINE · {simState?.drone_id ?? "rogue-01"}
                </span>
              </div>
              <span className="frame-pill">
                FRM {simState ? String(simState.frame).padStart(5, "0") : "00000"}
              </span>
            </div>

            <section className="telemetry-section">
              <div className="section-heading">
                <span>POSITION (LOCAL ENU)</span>
                <span className="unit-tag">meters</span>
              </div>
              <div className="metric-grid-3">
                <div className="metric-tile">
                  <span className="metric-key">X · EAST</span>
                  <span className="metric-val">{fmt(pos?.x)}</span>
                </div>
                <div className="metric-tile">
                  <span className="metric-key">Y · NORTH</span>
                  <span className="metric-val">{fmt(pos?.y)}</span>
                </div>
                <div className="metric-tile metric-tile--accent">
                  <span className="metric-key">Z · ALT</span>
                  <span className="metric-val">{fmt(pos?.z)}</span>
                </div>
              </div>
            </section>

            <section className="telemetry-section">
              <div className="section-heading">
                <span>KALMAN ESTIMATE & UNCERTAINTY</span>
                <span className="unit-tag">
                  ±{fmt(est?.uncertainty_radius_m)} m
                </span>
              </div>
              <div className="metric-grid-3">
                <div className="metric-tile">
                  <span className="metric-key">EST X</span>
                  <span className="metric-val">{fmt(est?.position.x)}</span>
                </div>
                <div className="metric-tile">
                  <span className="metric-key">EST Y</span>
                  <span className="metric-val">{fmt(est?.position.y)}</span>
                </div>
                <div className="metric-tile">
                  <span className="metric-key">EST Z</span>
                  <span className="metric-val">{fmt(est?.position.z)}</span>
                </div>
              </div>
              <div className="rmse-strip">
                <div>
                  <span className="metric-key">EST RMSE</span>
                  <strong>{fmt(metrics?.estimation_rmse_m)} m</strong>
                </div>
                <div>
                  <span className="metric-key">RAW OBS RMSE</span>
                  <strong>{fmt(metrics?.raw_observation_rmse_m)} m</strong>
                </div>
                <div>
                  <span className="metric-key">GAIN</span>
                  <strong className="gain-val">
                    {metrics ? `${metrics.rmse_improvement_pct.toFixed(0)}%` : "—"}
                  </strong>
                </div>
              </div>
            </section>

            <section className="telemetry-section">
              <div className="section-heading">
                <span>KINEMATICS & ATTITUDE</span>
                <span className="unit-tag">
                  {simState ? `${simState.timestamp.toFixed(1)} s` : "0.0 s"}
                </span>
              </div>
              <div className="metric-grid-3">
                <div className="metric-tile">
                  <span className="metric-key">SPEED</span>
                  <span className="metric-val">
                    {fmt(simState?.ground_truth.speed)} m/s
                  </span>
                </div>
                <div className="metric-tile">
                  <span className="metric-key">Vz CLIMB</span>
                  <span className="metric-val">{fmt(vel?.z)} m/s</span>
                </div>
                <div className="metric-tile">
                  <span className="metric-key">HEADING</span>
                  <span className="metric-val">
                    {simState
                      ? `${Math.round(headingDeg).toString().padStart(3, "0")}° ${headingCard}`
                      : "—"}
                  </span>
                </div>
              </div>
              <div className="meta-row">
                <span>
                  Pitch {ori ? `${fmt(radToDeg(ori.pitch), 1)}°` : "—"} · Roll{" "}
                  {ori ? `${fmt(radToDeg(ori.roll), 1)}°` : "—"}
                </span>
                <strong>
                  Drops:{" "}
                  {metrics
                    ? `${(metrics.dropout_ratio * 100).toFixed(1)}%`
                    : "0.0%"}
                </strong>
              </div>
            </section>
          </div>
        )}

        {activeTab === "incidents" && (
          <div className="scroll-list">
            {incidents.length === 0 ? (
              <div className="empty-state">
                No incidents raised yet. Fly toward the Runway 36 corridor or ATC
                Tower zone to trigger a virtual geofence incident.
              </div>
            ) : (
              incidents.map((inc) => (
                <div
                  key={inc.incident_id}
                  className={`incident-card incident-card--${inc.severity}`}
                >
                  <div className="incident-card__head">
                    <strong>
                      {inc.incident_id} · {inc.title}
                    </strong>
                    <span className={`pill pill--${inc.status}`}>
                      {inc.status.replace("_", " ").toUpperCase()}
                    </span>
                  </div>
                  <div className="reason-chip-row">
                    {inc.reason_codes.map((c) => (
                      <span key={c} className="reason-chip">
                        {c}
                      </span>
                    ))}
                  </div>
                  <div className="explanation-box">
                    <div className="explanation-box__header">
                      <span
                        className={`pill ${
                          inc.explanation_source === "prune_governed_ai"
                            ? "pill--verified"
                            : ""
                        }`}
                      >
                        {inc.explanation_source === "prune_governed_ai"
                          ? "PRUNE AI EXPLANATION"
                          : "RULE EXPLANATION"}
                      </span>
                      {explainFeedback[inc.incident_id] && (
                        <span className="explain-feedback">
                          ✓ {explainFeedback[inc.incident_id]}
                        </span>
                      )}
                    </div>
                    <p className="incident-summary">
                      {inc.explanation_text ?? inc.summary}
                    </p>
                  </div>
                  <div className="incident-meta">
                    <span>
                      Response: Hold in{" "}
                      <code>{inc.response.recommended_holding_zone_id}</code>
                    </span>
                    <span>
                      Cyberwave: <strong>{inc.cyberwave_sync_status}</strong>
                    </span>
                  </div>
                  {inc.prune_receipt_id && (
                    <div className="incident-meta">
                      <span>
                        Prune Receipt:{" "}
                        <code>{inc.prune_receipt_id.slice(0, 14)}...</code>
                      </span>
                      <strong className="gain-val">
                        {inc.prune_verification_status}
                      </strong>
                    </div>
                  )}
                  <div className="incident-actions">
                    {inc.status === "needs_review" && (
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        onClick={() => void onAcknowledgeIncident(inc.incident_id)}
                      >
                        Acknowledge
                      </button>
                    )}
                    {inc.status !== "resolved" && (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        onClick={() => void onResolveIncident(inc.incident_id)}
                      >
                        Resolve
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      disabled={explainingId === inc.incident_id}
                      onClick={() => void handleExplain(inc.incident_id)}
                    >
                      {explainingId === inc.incident_id
                        ? "Explaining..."
                        : inc.explanation_source === "prune_governed_ai"
                          ? "Refresh AI Explain"
                          : "AI Explain"}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === "timeline" && (
          <div className="scroll-list">
            {timeline.length === 0 ? (
              <div className="empty-state">No timeline events recorded yet.</div>
            ) : (
              timeline.map((evt) => (
                <div key={evt.event_id} className="timeline-item">
                  <div className="timeline-item__head">
                    <span className="timeline-type">{evt.event_type}</span>
                    <span className="timeline-time">
                      t={evt.timestamp.toFixed(1)}s · f{evt.frame}
                    </span>
                  </div>
                  <div className="timeline-msg">{evt.message}</div>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === "integrations" && (
          <div className="scroll-list">
            {/* Cyberwave Card */}
            <div className="integration-card">
              <div className="integration-card__head">
                <strong>Cyberwave Digital Twin</strong>
                <span className="pill">
                  {integrations?.cyberwave.status.toUpperCase() ?? "UNKNOWN"}
                </span>
              </div>
              <div className="meta-row">
                <span>Mode (Cost Guard)</span>
                <strong>{integrations?.cyberwave.mode ?? "playground"}</strong>
              </div>
              <div className="meta-row">
                <span>Twin</span>
                <strong>
                  {integrations?.cyberwave.twin_uuid
                    ? `${integrations.cyberwave.twin_uuid.slice(0, 12)}... (${integrations.cyberwave.twin_class ?? "Twin"})`
                    : "Pending"}
                </strong>
              </div>
              <div className="meta-row">
                <span>Pose / Alert Syncs</span>
                <strong>
                  {integrations
                    ? `${integrations.cyberwave.pose_sync_count} poses · ${integrations.cyberwave.alert_sync_count} alerts`
                    : "—"}
                </strong>
              </div>
              <div className="meta-row">
                <span>Sync Lag</span>
                <strong>
                  {integrations?.cyberwave.sync_lag_s !== null &&
                  integrations?.cyberwave.sync_lag_s !== undefined
                    ? `${integrations.cyberwave.sync_lag_s.toFixed(2)} s`
                    : "—"}
                </strong>
              </div>
              {integrations?.cyberwave.last_error && (
                <div className="integration-warn">
                  {integrations.cyberwave.last_error}
                </div>
              )}
            </div>

            {/* Adaption & Classifier Card */}
            <div className="integration-card">
              <div className="integration-card__head">
                <strong>Adaption & Risk Classifier</strong>
                <span className="pill">
                  {integrations?.adaption.status.toUpperCase() ?? "FALLBACK"}
                </span>
              </div>
              <div className="meta-row">
                <span>Dataset Provenance</span>
                <strong>
                  {integrations?.adaption.dataset_source ?? "simulator_structured"}
                </strong>
              </div>
              <div className="meta-row">
                <span>Classifier Active</span>
                <strong>
                  {integrations?.adaption.model_loaded ? "RandomForest Loaded" : "No"}
                </strong>
              </div>
              {metricsReport?.classifier_evaluation && (
                <>
                  <div className="meta-row">
                    <span>Unseen Test Macro-F1</span>
                    <strong>
                      {metricsReport.classifier_evaluation.macro_f1.toFixed(3)} (n=
                      {metricsReport.classifier_evaluation.test_samples})
                    </strong>
                  </div>
                  <div className="meta-row">
                    <span>Routine False Positive Rate</span>
                    <strong>
                      {(
                        metricsReport.classifier_evaluation.routine_false_positive_rate *
                        100
                      ).toFixed(2)}
                      %
                    </strong>
                  </div>
                </>
              )}
            </div>

            {/* Prune Card */}
            <div className="integration-card">
              <div className="integration-card__head">
                <strong>Prune AI Governance</strong>
                <span className="pill">
                  {integrations?.prune.status.toUpperCase() ?? "FALLBACK"}
                </span>
              </div>
              <div className="meta-row">
                <span>Provider / Model</span>
                <strong>
                  {integrations
                    ? `${integrations.prune.provider} / ${integrations.prune.model}`
                    : "—"}
                </strong>
              </div>
              <div className="meta-row">
                <span>Receipts (Verified)</span>
                <strong>
                  {integrations
                    ? `${integrations.prune.receipt_count} (${integrations.prune.verified_receipt_count})`
                    : "0"}
                </strong>
              </div>
              {integrations?.prune.last_error && (
                <div className="integration-warn">
                  {integrations.prune.last_error}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
