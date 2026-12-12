import { useCallback, useEffect, useRef, useState } from "react";
import { skyfenceApi } from "../api/client";
import { SimulationWebSocketClient } from "../api/websocket";
import type {
  AirspaceZone,
  ConnectionStatus,
  ControlInput,
  DroneStateMessage,
  IncidentRecord,
  IntegrationsStatus,
  MetricsResponse,
  ScenarioSummary,
  SensorConfig,
  TimelineEvent,
} from "../types/simulation";

export interface UseSimulationSocketResult {
  simState: DroneStateMessage | null;
  latestStateRef: React.MutableRefObject<DroneStateMessage | null>;
  scenarios: ScenarioSummary[];
  zones: AirspaceZone[];
  incidents: IncidentRecord[];
  timeline: TimelineEvent[];
  integrations: IntegrationsStatus | null;
  metricsReport: MetricsResponse | null;
  activeScenarioId: string;
  connectionStatus: ConnectionStatus;
  connectionDetail: string | null;
  backendReachable: boolean;
  latencyMs: number | null;
  errorMessage: string | null;
  trailResetNonce: number;
  sendControl: (input: ControlInput) => void;
  updateSensorConfig: (config: SensorConfig) => Promise<void>;
  togglePause: () => Promise<void>;
  resetScenario: () => Promise<void>;
  selectScenario: (scenarioId: string) => Promise<void>;
  acknowledgeIncident: (incidentId: string) => Promise<void>;
  resolveIncident: (incidentId: string) => Promise<void>;
  explainIncident: (incidentId: string) => Promise<void>;
  retryConnection: () => void;
  clearError: () => void;
}

const DEFAULT_SCENARIO_ID = "airport-demo-01";
const BACKEND_POLL_INTERVAL_MS = 3000;
const AUX_POLL_INTERVAL_MS = 2500;

export function useSimulationSocket(): UseSimulationSocketResult {
  const [simState, setSimState] = useState<DroneStateMessage | null>(null);
  const latestStateRef = useRef<DroneStateMessage | null>(null);
  const lastFrameRef = useRef<number>(-1);

  const [scenarios, setScenarios] = useState<ScenarioSummary[]>([]);
  const [zones, setZones] = useState<AirspaceZone[]>([]);
  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationsStatus | null>(null);
  const [metricsReport, setMetricsReport] = useState<MetricsResponse | null>(null);

  const [activeScenarioId, setActiveScenarioId] = useState<string>(DEFAULT_SCENARIO_ID);
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("connecting");
  const [connectionDetail, setConnectionDetail] = useState<string | null>(
    "Connecting to simulation backend",
  );
  const [backendReachable, setBackendReachable] = useState<boolean>(true);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [trailResetNonce, setTrailResetNonce] = useState<number>(0);

  const wsClientRef = useRef<SimulationWebSocketClient | null>(null);
  const simStateRef = useRef<DroneStateMessage | null>(null);

  const refreshAuxData = useCallback(async (scenarioId?: string) => {
    try {
      const [incList, evtList, intStatus, metrics] = await Promise.all([
        skyfenceApi.listIncidents(),
        skyfenceApi.getTimeline(scenarioId, 60),
        skyfenceApi.getIntegrationsStatus(),
        skyfenceApi.getMetrics(),
      ]);
      setIncidents(incList);
      setTimeline(evtList);
      setIntegrations(intStatus);
      setMetricsReport(metrics);
    } catch {
      // Transient failures handled by primary backendReachable state
    }
  }, []);

  const bootstrapBackend = useCallback(async () => {
    try {
      const [health, scenarioList, zoneList] = await Promise.all([
        skyfenceApi.getHealth(),
        skyfenceApi.listScenarios(),
        skyfenceApi.listZones(),
      ]);
      setBackendReachable(true);
      setScenarios(scenarioList);
      setZones(zoneList);
      setActiveScenarioId(health.active_scenario_id);
      setErrorMessage(null);

      try {
        const activePreset = scenarioList.find(
          (item) => item.scenario_id === health.active_scenario_id,
        );
        const droneId = activePreset?.drone_id ?? "rogue-01";
        const snapshot = await skyfenceApi.getDroneState(droneId);
        latestStateRef.current = snapshot;
        simStateRef.current = snapshot;
        setSimState(snapshot);
      } catch {
        // Ignore if scenario switched concurrently
      }
      void refreshAuxData(health.active_scenario_id);
    } catch (err) {
      setBackendReachable(false);
      setConnectionDetail(
        err instanceof Error
          ? `Backend unreachable (${err.message})`
          : "Backend unreachable",
      );
    }
  }, [refreshAuxData]);

  useEffect(() => {
    void bootstrapBackend();
  }, [bootstrapBackend]);

  useEffect(() => {
    if (backendReachable) {
      return;
    }
    const timer = window.setInterval(() => {
      void bootstrapBackend();
    }, BACKEND_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [backendReachable, bootstrapBackend]);

  // Periodic polling for timeline, integration lag, and offline metrics
  useEffect(() => {
    if (!backendReachable) {
      return;
    }
    const timer = window.setInterval(() => {
      void refreshAuxData(activeScenarioId);
    }, AUX_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [activeScenarioId, backendReachable, refreshAuxData]);

  useEffect(() => {
    const client = new SimulationWebSocketClient(activeScenarioId, {
      onState: (nextState) => {
        if (nextState.frame < lastFrameRef.current) {
          setTrailResetNonce((n) => n + 1);
        }
        lastFrameRef.current = nextState.frame;
        latestStateRef.current = nextState;
        simStateRef.current = nextState;
        setSimState(nextState);
        setBackendReachable(true);
      },
      onIncidentEvent: (_action, incident) => {
        setIncidents((prev) => {
          const exists = prev.some((item) => item.incident_id === incident.incident_id);
          if (exists) {
            return prev.map((item) =>
              item.incident_id === incident.incident_id ? incident : item,
            );
          }
          return [incident, ...prev];
        });
        void refreshAuxData(incident.scenario_id);
      },
      onStatusChange: (status, detail) => {
        setConnectionStatus(status);
        setConnectionDetail(detail ?? null);
        if (status === "reconnecting") {
          void skyfenceApi
            .getHealth()
            .then(() => setBackendReachable(true))
            .catch(() => setBackendReachable(false));
        }
      },
      onServerError: (code, message) => {
        setErrorMessage(`${code}: ${message}`);
      },
      onLatencySample: (rttMs) => {
        setLatencyMs(rttMs);
      },
    });

    wsClientRef.current = client;
    client.connect();

    return () => {
      client.disconnect();
      if (wsClientRef.current === client) {
        wsClientRef.current = null;
      }
    };
  }, [activeScenarioId, refreshAuxData]);

  const sendControl = useCallback((input: ControlInput) => {
    const droneId = simStateRef.current?.drone_id ?? "rogue-01";
    wsClientRef.current?.sendControlInput(droneId, input);
  }, []);

  const updateSensorConfig = useCallback(
    async (config: SensorConfig) => {
      try {
        await skyfenceApi.updateSensorConfig(config);
        void refreshAuxData(activeScenarioId);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to update sensor settings",
        );
      }
    },
    [activeScenarioId, refreshAuxData],
  );

  const togglePause = useCallback(async () => {
    const currentStatus = simStateRef.current?.status ?? "running";
    try {
      const res =
        currentStatus === "running"
          ? await skyfenceApi.pauseScenario(activeScenarioId)
          : await skyfenceApi.startScenario(activeScenarioId);
      latestStateRef.current = res.state;
      simStateRef.current = res.state;
      setSimState(res.state);
      setErrorMessage(null);
      void refreshAuxData(activeScenarioId);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to toggle pause state",
      );
    }
  }, [activeScenarioId, refreshAuxData]);

  const resetScenario = useCallback(async () => {
    try {
      const res = await skyfenceApi.resetScenario(activeScenarioId, false);
      lastFrameRef.current = res.state.frame;
      latestStateRef.current = res.state;
      simStateRef.current = res.state;
      setSimState(res.state);
      setTrailResetNonce((n) => n + 1);
      setErrorMessage(null);
      void refreshAuxData(activeScenarioId);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to reset scenario",
      );
    }
  }, [activeScenarioId, refreshAuxData]);

  const selectScenario = useCallback(
    async (scenarioId: string) => {
      try {
        const res = await skyfenceApi.startScenario(scenarioId);
        lastFrameRef.current = res.state.frame;
        latestStateRef.current = res.state;
        simStateRef.current = res.state;
        setSimState(res.state);
        setActiveScenarioId(scenarioId);
        setTrailResetNonce((n) => n + 1);
        setScenarios((prev) =>
          prev.map((item) => ({
            ...item,
            active: item.scenario_id === scenarioId,
          })),
        );
        setErrorMessage(null);
        void refreshAuxData(scenarioId);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to switch scenario",
        );
      }
    },
    [refreshAuxData],
  );

  const acknowledgeIncident = useCallback(
    async (incidentId: string) => {
      try {
        const updated = await skyfenceApi.acknowledgeIncident(incidentId);
        setIncidents((prev) =>
          prev.map((item) => (item.incident_id === incidentId ? updated : item)),
        );
        void refreshAuxData(activeScenarioId);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to acknowledge incident",
        );
      }
    },
    [activeScenarioId, refreshAuxData],
  );

  const resolveIncident = useCallback(
    async (incidentId: string) => {
      try {
        const updated = await skyfenceApi.resolveIncident(incidentId);
        setIncidents((prev) =>
          prev.map((item) => (item.incident_id === incidentId ? updated : item)),
        );
        void refreshAuxData(activeScenarioId);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to resolve incident",
        );
      }
    },
    [activeScenarioId, refreshAuxData],
  );

  const explainIncident = useCallback(
    async (incidentId: string) => {
      try {
        const res = await skyfenceApi.explainIncident(incidentId);
        setIncidents((prev) =>
          prev.map((item) =>
            item.incident_id === incidentId ? res.incident : item,
          ),
        );
        void refreshAuxData(activeScenarioId);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to generate explanation",
        );
      }
    },
    [activeScenarioId, refreshAuxData],
  );

  const retryConnection = useCallback(() => {
    setErrorMessage(null);
    void bootstrapBackend();
    wsClientRef.current?.reconnectNow();
  }, [bootstrapBackend]);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  return {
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
  };
}
