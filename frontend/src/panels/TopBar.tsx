import { StatusBadge } from "../components/StatusBadge";
import type {
  CameraMode,
  ConnectionStatus,
  LayerVisibility,
  RiskLevel,
  ScenarioSummary,
  SimulationStatus,
} from "../types/simulation";

interface TopBarProps {
  scenarios: ScenarioSummary[];
  activeScenarioId: string;
  simStatus: SimulationStatus;
  simHz: number | null;
  riskLevel: RiskLevel;
  connectionStatus: ConnectionStatus;
  backendReachable: boolean;
  latencyMs: number | null;
  cameraMode: CameraMode;
  layers: LayerVisibility;
  onSelectScenario: (scenarioId: string) => void;
  onCameraModeChange: (mode: CameraMode) => void;
  onToggleLayer: (layer: keyof LayerVisibility) => void;
  onOpenLanding?: () => void;
}

function getConnectionTone(
  connectionStatus: ConnectionStatus,
  backendReachable: boolean,
): "emerald" | "amber" | "rose" {
  if (!backendReachable || connectionStatus === "error") {
    return "rose";
  }
  if (connectionStatus === "connected") {
    return "emerald";
  }
  return "amber";
}

function getConnectionLabel(
  connectionStatus: ConnectionStatus,
  backendReachable: boolean,
): string {
  if (!backendReachable) {
    return "BACKEND OFFLINE";
  }
  switch (connectionStatus) {
    case "connected":
      return "WS LIVE";
    case "connecting":
      return "CONNECTING";
    case "reconnecting":
      return "RECONNECTING";
    case "disconnected":
      return "DISCONNECTED";
    case "error":
      return "STREAM ERROR";
  }
}

function getRiskTone(level: RiskLevel): "emerald" | "amber" | "rose" {
  if (level === "high_operational_risk") return "rose";
  if (level === "needs_review") return "amber";
  return "emerald";
}

function getRiskLabel(level: RiskLevel): string {
  if (level === "high_operational_risk") return "HIGH RISK";
  if (level === "needs_review") return "NEEDS REVIEW";
  return "ROUTINE";
}

export function TopBar({
  scenarios,
  activeScenarioId,
  simStatus,
  simHz,
  riskLevel,
  connectionStatus,
  backendReachable,
  latencyMs,
  cameraMode,
  layers,
  onSelectScenario,
  onCameraModeChange,
  onToggleLayer,
  onOpenLanding,
}: TopBarProps) {
  const connTone = getConnectionTone(connectionStatus, backendReachable);
  const connLabel = getConnectionLabel(connectionStatus, backendReachable);
  const connSub =
    connectionStatus === "connected"
      ? `${simHz ?? 30} Hz${latencyMs !== null ? ` · ${latencyMs} ms` : ""}`
      : undefined;

  return (
    <header className="top-bar glass-panel">
      <div className="top-bar__brand">
        {onOpenLanding && (
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenLanding();
            }}
            title="Return to overview landing page"
          >
            ← Overview
          </button>
        )}
        <div className="brand-emblem" aria-hidden="true">
          <span className="brand-emblem__ring" />
          <span className="brand-emblem__core" />
        </div>
        <div>
          <div className="brand-title">SKYFENCE</div>
          <div className="brand-subtitle">
            AIRSPACE SAFETY & INCIDENT-RESPONSE DIGITAL TWIN
          </div>
        </div>
      </div>

      <div className="top-bar__controls">
        <label className="field-group">
          <span className="field-label">SCENARIO</span>
          <select
            className="select-control"
            aria-label="Scenario selector"
            value={activeScenarioId}
            onChange={(e) => {
              const value = e.target.value;
              e.currentTarget.blur();
              onSelectScenario(value);
            }}
            disabled={scenarios.length === 0}
          >
            {scenarios.length === 0 ? (
              <option value={activeScenarioId}>{activeScenarioId}</option>
            ) : (
              scenarios.map((scenario) => (
                <option key={scenario.scenario_id} value={scenario.scenario_id}>
                  {scenario.name}
                </option>
              ))
            )}
          </select>
        </label>

        <div className="field-group">
          <span className="field-label">CAMERA</span>
          <div className="segmented-control" role="group" aria-label="Camera mode">
            {(["chase", "orbit", "tower"] as CameraMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`segmented-btn ${cameraMode === mode ? "is-active" : ""}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onCameraModeChange(mode);
                }}
              >
                {mode.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="field-group">
          <span className="field-label">LAYERS</span>
          <div className="segmented-control" role="group" aria-label="3D layers">
            {(
              [
                ["zones", "ZONES"],
                ["groundTruth", "TRUTH"],
                ["observations", "OBS"],
                ["estimate", "EST"],
              ] as [keyof LayerVisibility, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`segmented-btn ${layers[key] ? "is-active" : ""}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onToggleLayer(key);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="top-bar__status">
        <StatusBadge
          tone={getRiskTone(riskLevel)}
          label={getRiskLabel(riskLevel)}
          pulse={riskLevel !== "routine"}
        />
        <StatusBadge
          tone={simStatus === "running" ? "sky" : "amber"}
          label={simStatus.toUpperCase()}
          pulse={simStatus === "running"}
        />
        <StatusBadge
          tone={connTone}
          label={connLabel}
          sublabel={connSub}
          pulse={connectionStatus === "connected"}
        />
      </div>
    </header>
  );
}
