import type {
  AirspaceZone,
  ControlInput,
  ControlResponse,
  DroneStateMessage,
  HealthResponse,
  IncidentRecord,
  IntegrationsStatus,
  MetricsResponse,
  ScenarioActionResponse,
  ScenarioSummary,
  SensorConfig,
  TimelineEvent,
} from "../types/simulation";

const DEFAULT_API_BASE = "http://127.0.0.1:8000";

export function getApiBaseUrl(): string {
  return (import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE).replace(/\/+$/, "");
}

export function getWsBaseUrl(): string {
  if (import.meta.env.VITE_WS_BASE_URL) {
    return import.meta.env.VITE_WS_BASE_URL.replace(/\/+$/, "");
  }
  const api = getApiBaseUrl();
  return api.replace(/^http/, "ws");
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${getApiBaseUrl()}${path}`;
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (body?.detail) {
        detail = body.detail;
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(detail);
  }

  return (await response.json()) as T;
}

export const skyfenceApi = {
  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>("/health");
  },

  listScenarios(): Promise<ScenarioSummary[]> {
    return requestJson<ScenarioSummary[]>("/scenarios");
  },

  startScenario(scenarioId: string): Promise<ScenarioActionResponse> {
    return requestJson<ScenarioActionResponse>(`/scenarios/${scenarioId}/start`, {
      method: "POST",
    });
  },

  pauseScenario(scenarioId: string): Promise<ScenarioActionResponse> {
    return requestJson<ScenarioActionResponse>(`/scenarios/${scenarioId}/pause`, {
      method: "POST",
    });
  },

  resetScenario(scenarioId: string, paused = false): Promise<ScenarioActionResponse> {
    return requestJson<ScenarioActionResponse>(`/scenarios/${scenarioId}/reset`, {
      method: "POST",
      body: JSON.stringify({ paused }),
    });
  },

  getDroneState(droneId: string): Promise<DroneStateMessage> {
    return requestJson<DroneStateMessage>(`/drones/${droneId}/state`);
  },

  sendControl(droneId: string, control: ControlInput): Promise<ControlResponse> {
    return requestJson<ControlResponse>(`/drones/${droneId}/control`, {
      method: "POST",
      body: JSON.stringify(control),
    });
  },

  listZones(): Promise<AirspaceZone[]> {
    return requestJson<AirspaceZone[]>("/airspace/zones");
  },

  updateSensorConfig(config: SensorConfig): Promise<SensorConfig> {
    return requestJson<SensorConfig>("/simulation/sensors", {
      method: "POST",
      body: JSON.stringify(config),
    });
  },

  listIncidents(scenarioId?: string): Promise<IncidentRecord[]> {
    const q = scenarioId ? `?scenario_id=${encodeURIComponent(scenarioId)}` : "";
    return requestJson<IncidentRecord[]>(`/incidents${q}`);
  },

  acknowledgeIncident(incidentId: string): Promise<IncidentRecord> {
    return requestJson<IncidentRecord>(`/incidents/${incidentId}/acknowledge`, {
      method: "POST",
    });
  },

  resolveIncident(incidentId: string): Promise<IncidentRecord> {
    return requestJson<IncidentRecord>(`/incidents/${incidentId}/resolve`, {
      method: "POST",
    });
  },

  explainIncident(
    incidentId: string,
  ): Promise<{ incident: IncidentRecord; governance: Record<string, unknown> }> {
    return requestJson(`/incidents/${incidentId}/explain`, { method: "POST" });
  },

  getTimeline(scenarioId?: string, limit = 60): Promise<TimelineEvent[]> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (scenarioId) {
      params.set("scenario_id", scenarioId);
    }
    return requestJson<TimelineEvent[]>(`/timeline?${params.toString()}`);
  },

  getIntegrationsStatus(): Promise<IntegrationsStatus> {
    return requestJson<IntegrationsStatus>("/integrations/status");
  },

  getMetrics(): Promise<MetricsResponse> {
    return requestJson<MetricsResponse>("/metrics");
  },
};
