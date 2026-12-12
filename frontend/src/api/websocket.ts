import type {
  ConnectionStatus,
  ControlInput,
  DroneStateMessage,
  IncidentRecord,
  SensorConfig,
  WSInboundMessage,
} from "../types/simulation";
import { getWsBaseUrl } from "./client";

export interface SimulationSocketCallbacks {
  onState: (state: DroneStateMessage) => void;
  onIncidentEvent: (
    action: "created" | "acknowledged" | "resolved" | "updated",
    incident: IncidentRecord,
  ) => void;
  onStatusChange: (status: ConnectionStatus, detail?: string) => void;
  onServerError: (code: string, message: string) => void;
  onLatencySample: (rttMs: number) => void;
}

const INITIAL_BACKOFF_MS = 400;
const MAX_BACKOFF_MS = 6000;
const PING_INTERVAL_MS = 2000;

export class SimulationWebSocketClient {
  private readonly scenarioId: string;
  private readonly callbacks: SimulationSocketCallbacks;
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private reconnectAttempt = 0;
  private closedManually = false;

  constructor(scenarioId: string, callbacks: SimulationSocketCallbacks) {
    this.scenarioId = scenarioId;
    this.callbacks = callbacks;
  }

  public connect(): void {
    this.closedManually = false;
    this.clearTimers();
    this.openSocket();
  }

  public reconnectNow(): void {
    this.reconnectAttempt = 0;
    this.clearTimers();
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.close();
      this.socket = null;
    }
    this.openSocket();
  }

  public disconnect(): void {
    this.closedManually = true;
    this.clearTimers();
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.onerror = null;
      this.socket.onmessage = null;
      this.socket.close();
      this.socket = null;
    }
    this.callbacks.onStatusChange("disconnected");
  }

  public sendControlInput(droneId: string, input: ControlInput): boolean {
    return this.sendJson({
      type: "control.input",
      drone_id: droneId,
      forward: input.forward,
      strafe: input.strafe,
      vertical: input.vertical,
    });
  }

  public sendSensorConfig(config: SensorConfig): boolean {
    return this.sendJson({
      type: "sensors.config",
      config,
    });
  }

  public sendSimulationCommand(
    command: "start" | "pause" | "resume" | "reset",
    paused = false,
  ): boolean {
    return this.sendJson({
      type: "simulation.command",
      command,
      paused,
    });
  }

  private sendJson(payload: unknown): boolean {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.socket.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  private openSocket(): void {
    const wsUrl = `${getWsBaseUrl()}/ws/scenario/${encodeURIComponent(this.scenarioId)}`;
    this.callbacks.onStatusChange(
      this.reconnectAttempt > 0 ? "reconnecting" : "connecting",
      this.reconnectAttempt > 0
        ? `Attempt ${this.reconnectAttempt}`
        : "Opening WebSocket stream",
    );

    try {
      const ws = new WebSocket(wsUrl);
      this.socket = ws;

      ws.onopen = () => {
        this.reconnectAttempt = 0;
        this.callbacks.onStatusChange("connected");
        this.startHeartbeat();
      };

      ws.onmessage = (event: MessageEvent<string>) => {
        try {
          const parsed = JSON.parse(event.data) as WSInboundMessage;
          if (parsed.type === "drone.state") {
            this.callbacks.onState(parsed);
          } else if (parsed.type === "incident.event") {
            this.callbacks.onIncidentEvent(parsed.action, parsed.incident);
          } else if (parsed.type === "error") {
            this.callbacks.onServerError(parsed.code, parsed.message);
          } else if (parsed.type === "pong" && parsed.client_time !== null) {
            const rtt = Math.max(0, Math.round(performance.now() - parsed.client_time));
            this.callbacks.onLatencySample(rtt);
          }
        } catch {
          this.callbacks.onServerError(
            "PARSE_ERROR",
            "Received malformed telemetry frame from backend.",
          );
        }
      };

      ws.onerror = () => {};

      ws.onclose = () => {
        this.stopHeartbeat();
        this.socket = null;
        if (this.closedManually) {
          this.callbacks.onStatusChange("disconnected");
          return;
        }
        this.scheduleReconnect();
      };
    } catch (err) {
      this.scheduleReconnect(
        err instanceof Error ? err.message : "Failed to initialize WebSocket",
      );
    }
  }

  private scheduleReconnect(reason?: string): void {
    this.reconnectAttempt += 1;
    const delay = Math.min(
      MAX_BACKOFF_MS,
      Math.round(INITIAL_BACKOFF_MS * Math.pow(1.6, this.reconnectAttempt - 1)),
    );
    const label = reason
      ? `${reason} — retrying in ${(delay / 1000).toFixed(1)}s`
      : `Retry #${this.reconnectAttempt} in ${(delay / 1000).toFixed(1)}s`;
    this.callbacks.onStatusChange("reconnecting", label);

    this.reconnectTimer = window.setTimeout(() => {
      this.openSocket();
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.sendJson({ type: "ping", client_time: performance.now() });
    this.pingTimer = window.setInterval(() => {
      this.sendJson({ type: "ping", client_time: performance.now() });
    }, PING_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearTimers(): void {
    this.stopHeartbeat();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
