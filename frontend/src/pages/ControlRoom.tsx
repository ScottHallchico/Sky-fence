import { useCallback, useState } from "react";
import { useKeyboardControls } from "../hooks/useKeyboardControls";
import { useSimulationSocket } from "../hooks/useSimulationSocket";
import { ControlsPanel } from "../panels/ControlsPanel";
import { OperationsPanel } from "../panels/OperationsPanel";
import { TopBar } from "../panels/TopBar";
import { AirspaceCanvas } from "../scene/AirspaceCanvas";
import type { CameraMode, LayerVisibility } from "../types/simulation";

interface ControlRoomProps {
  onOpenLanding: () => void;
}

export function ControlRoom({ onOpenLanding }: ControlRoomProps) {
  const {
    simState,
    latestStateRef,
    scenarios,
    zones,
    incidents,
    timeline,
    integrations,
    metricsReport,
    activeScenarioId,
    connectionStatus,
    connectionDetail,
    backendReachable,
    latencyMs,
    errorMessage,
    trailResetNonce,
    sendControl,
    updateSensorConfig,
    togglePause,
    resetScenario,
    selectScenario,
    acknowledgeIncident,
    resolveIncident,
    explainIncident,
    retryConnection,
    clearError,
  } = useSimulationSocket();

  const [cameraMode, setCameraMode] = useState<CameraMode>("chase");
  const [recenterNonce, setRecenterNonce] = useState(0);
  const [layers, setLayers] = useState<LayerVisibility>({
    zones: true,
    groundTruth: true,
    observations: true,
    estimate: true,
  });

  const handleRecenter = useCallback(() => {
    setRecenterNonce((n) => n + 1);
  }, []);

  const handleReset = useCallback(() => {
    void resetScenario().then(() => {
      setRecenterNonce((n) => n + 1);
    });
  }, [resetScenario]);

  const handleScenarioChange = useCallback(
    (scenarioId: string) => {
      void selectScenario(scenarioId).then(() => {
        setRecenterNonce((n) => n + 1);
      });
    },
    [selectScenario],
  );

  const handleToggleLayer = useCallback((layer: keyof LayerVisibility) => {
    setLayers((prev) => ({ ...prev, [layer]: !prev[layer] }));
  }, []);

  const { activeKeys, setVirtualKey } = useKeyboardControls({
    onControlChange: sendControl,
    onTogglePause: () => void togglePause(),
    onReset: handleReset,
  });

  const simStatus = simState?.status ?? "running";
  const riskLevel = simState?.risk.level ?? "routine";

  return (
    <div className="app-shell">
      <AirspaceCanvas
        latestStateRef={latestStateRef}
        zones={zones}
        layers={layers}
        cameraMode={cameraMode}
        trailResetNonce={trailResetNonce}
        recenterNonce={recenterNonce}
      />

      <div className="hud-layer">
        <TopBar
          scenarios={scenarios}
          activeScenarioId={activeScenarioId}
          simStatus={simStatus}
          simHz={simState?.sim_hz ?? null}
          riskLevel={riskLevel}
          connectionStatus={connectionStatus}
          backendReachable={backendReachable}
          latencyMs={latencyMs}
          cameraMode={cameraMode}
          layers={layers}
          onSelectScenario={handleScenarioChange}
          onCameraModeChange={setCameraMode}
          onToggleLayer={handleToggleLayer}
          onOpenLanding={onOpenLanding}
        />

        {(!backendReachable || connectionStatus === "reconnecting" || errorMessage) && (
          <div className="alert-banner glass-panel" role="status">
            <div className="alert-banner__text">
              <strong>
                {!backendReachable
                  ? "Backend Simulation Unavailable"
                  : errorMessage
                    ? "Simulation Notice"
                    : "WebSocket Reconnecting"}
              </strong>
              <span>
                {errorMessage ??
                  connectionDetail ??
                  "Waiting for Python FastAPI simulation server..."}
              </span>
            </div>
            <div className="alert-banner__actions">
              {(!backendReachable || connectionStatus !== "connected") && (
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={retryConnection}
                >
                  Retry Now
                </button>
              )}
              {errorMessage && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={clearError}
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
        )}

        <div className="hud-bottom-grid">
          <ControlsPanel
            simStatus={simStatus}
            activeKeys={activeKeys}
            acknowledgedInput={simState?.control_input}
            sensorConfig={simState?.sensors}
            onTogglePause={() => void togglePause()}
            onReset={handleReset}
            onRecenterCamera={handleRecenter}
            onVirtualKey={setVirtualKey}
            onSensorChange={(cfg) => void updateSensorConfig(cfg)}
          />

          <OperationsPanel
            simState={simState}
            incidents={incidents}
            timeline={timeline}
            integrations={integrations}
            metricsReport={metricsReport}
            onAcknowledgeIncident={acknowledgeIncident}
            onResolveIncident={resolveIncident}
            onExplainIncident={explainIncident}
          />
        </div>
      </div>
    </div>
  );
}
