import type { ActiveFlightKeys, FlightKey } from "../hooks/useKeyboardControls";
import type {
  ControlInput,
  SensorConfig,
  SimulationStatus,
} from "../types/simulation";

interface ControlsPanelProps {
  simStatus: SimulationStatus;
  activeKeys: ActiveFlightKeys;
  acknowledgedInput: ControlInput | undefined;
  sensorConfig: SensorConfig | undefined;
  onTogglePause: () => void;
  onReset: () => void;
  onRecenterCamera: () => void;
  onVirtualKey: (key: FlightKey, pressed: boolean) => void;
  onSensorChange: (next: SensorConfig) => void;
}

interface KeyDef {
  key: FlightKey;
  label: string;
  hint: string;
}

const KEY_ROWS: KeyDef[][] = [
  [
    { key: "q", label: "Q", hint: "Down" },
    { key: "w", label: "W", hint: "Fwd" },
    { key: "e", label: "E", hint: "Up" },
  ],
  [
    { key: "a", label: "A", hint: "Left" },
    { key: "s", label: "S", hint: "Back" },
    { key: "d", label: "D", hint: "Right" },
  ],
];

const DEFAULT_SENSOR: SensorConfig = {
  enabled: true,
  position_noise_std_m: 1.6,
  dropout_prob: 0.05,
  burst_dropout_prob: 0.01,
  burst_length_frames: 10,
  delay_frames: 0,
};

export function ControlsPanel({
  simStatus,
  activeKeys,
  acknowledgedInput,
  sensorConfig,
  onTogglePause,
  onReset,
  onRecenterCamera,
  onVirtualKey,
  onSensorChange,
}: ControlsPanelProps) {
  const isPaused = simStatus === "paused";
  const fwd = acknowledgedInput?.forward ?? 0;
  const str = acknowledgedInput?.strafe ?? 0;
  const vrt = acknowledgedInput?.vertical ?? 0;
  const sensors = sensorConfig ?? DEFAULT_SENSOR;

  return (
    <aside className="controls-panel glass-panel" aria-label="Flight controls">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">FLIGHT CONTROLS</h2>
          <span className="panel-caption">WASD HORIZONTAL · Q/E ALTITUDE</span>
        </div>
      </div>

      <div className="action-buttons-row">
        <button
          type="button"
          className={`btn ${isPaused ? "btn--primary" : "btn--amber"}`}
          onClick={(e) => {
            e.currentTarget.blur();
            onTogglePause();
          }}
        >
          {isPaused ? "Resume" : "Pause"}
          <kbd>Space</kbd>
        </button>

        <button
          type="button"
          className="btn btn--secondary"
          onClick={(e) => {
            e.currentTarget.blur();
            onReset();
          }}
        >
          Reset
          <kbd>R</kbd>
        </button>

        <button
          type="button"
          className="btn btn--ghost"
          onClick={(e) => {
            e.currentTarget.blur();
            onRecenterCamera();
          }}
          title="Recenter camera on drone"
        >
          Focus
        </button>
      </div>

      <div className="key-matrix" role="group" aria-label="Drone control keys">
        {KEY_ROWS.map((row, rIdx) => (
          <div key={`row-${rIdx}`} className="key-matrix__row">
            {row.map((item) => {
              const pressed = activeKeys[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`flight-key ${pressed ? "is-pressed" : ""}`}
                  onPointerDown={() => onVirtualKey(item.key, true)}
                  onPointerUp={() => onVirtualKey(item.key, false)}
                  onPointerLeave={() => onVirtualKey(item.key, false)}
                  onPointerCancel={() => onVirtualKey(item.key, false)}
                  aria-pressed={pressed}
                >
                  <span className="flight-key__char">{item.label}</span>
                  <span className="flight-key__hint">{item.hint}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="input-readout-grid">
        <div className="input-pill">
          <span>FWD</span>
          <strong>{fwd >= 0 ? `+${fwd.toFixed(1)}` : fwd.toFixed(1)}</strong>
        </div>
        <div className="input-pill">
          <span>STR</span>
          <strong>{str >= 0 ? `+${str.toFixed(1)}` : str.toFixed(1)}</strong>
        </div>
        <div className="input-pill">
          <span>VRT</span>
          <strong>{vrt >= 0 ? `+${vrt.toFixed(1)}` : vrt.toFixed(1)}</strong>
        </div>
      </div>

      {/* Sensor Noise & Dropout Controls */}
      <div className="sensor-controls-box">
        <div className="section-heading">
          <span>SENSOR NOISE MODEL</span>
          <label className="inline-toggle">
            <input
              type="checkbox"
              checked={sensors.enabled}
              onChange={(e) => {
                e.currentTarget.blur();
                onSensorChange({ ...sensors, enabled: e.target.checked });
              }}
            />
            <span>{sensors.enabled ? "ON" : "OFF"}</span>
          </label>
        </div>

        <label className="slider-row">
          <span>Noise σ: {sensors.position_noise_std_m.toFixed(1)} m</span>
          <input
            type="range"
            min={0}
            max={6}
            step={0.2}
            value={sensors.position_noise_std_m}
            disabled={!sensors.enabled}
            onChange={(e) =>
              onSensorChange({
                ...sensors,
                position_noise_std_m: Number(e.target.value),
              })
            }
          />
        </label>

        <label className="slider-row">
          <span>Dropout: {Math.round(sensors.dropout_prob * 100)}%</span>
          <input
            type="range"
            min={0}
            max={0.5}
            step={0.05}
            value={sensors.dropout_prob}
            disabled={!sensors.enabled}
            onChange={(e) =>
              onSensorChange({
                ...sensors,
                dropout_prob: Number(e.target.value),
              })
            }
          />
        </label>
      </div>
    </aside>
  );
}
