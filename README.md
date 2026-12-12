# SkyFence — Autonomous Airspace Safety & Incident-Response Digital Twin

[![Version](https://img.shields.io/badge/version-0.2.0--full-0ea5e9?style=for-the-badge)](https://github.com/ScottHallchico/Sky-fence)
[![Status](https://img.shields.io/badge/tests-32%20passed-22c55e?style=for-the-badge&logo=pytest&logoColor=white)](#testing--verification)
[![Mode](https://img.shields.io/badge/simulation-software--only-64748b?style=for-the-badge)](#safety--certification-disclaimer)

### Tech Stack

**Backend & ML**  
![Python](https://img.shields.io/badge/Python-3.14.7_(3.12%2B)-3776AB?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.168.0-009688?style=flat-square&logo=fastapi&logoColor=white)
![Uvicorn](https://img.shields.io/badge/Uvicorn-0.56.0-1e293b?style=flat-square)
![Pydantic](https://img.shields.io/badge/Pydantic-2.14.4-E92063?style=flat-square&logo=pydantic&logoColor=white)
![NumPy](https://img.shields.io/badge/NumPy-2.5.5-013243?style=flat-square&logo=numpy&logoColor=white)
![SciPy](https://img.shields.io/badge/SciPy-1.18.1-8CAAE6?style=flat-square&logo=scipy&logoColor=white)
![scikit-learn](https://img.shields.io/badge/scikit--learn-1.10.0-F7931E?style=flat-square&logo=scikitlearn&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-3-003B57?style=flat-square&logo=sqlite&logoColor=white)
![Pytest](https://img.shields.io/badge/Pytest-9.2.0-0A9EDC?style=flat-square&logo=pytest&logoColor=white)

**Frontend & 3D**  
![React](https://img.shields.io/badge/React-19.3.1-61DAFB?style=flat-square&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9.3-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8.4.2-646CFF?style=flat-square&logo=vite&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-0.174.0-000000?style=flat-square&logo=threedotjs&logoColor=white)
![React Three Fiber](https://img.shields.io/badge/R3F-9.8.2-0f172a?style=flat-square)
![Drei](https://img.shields.io/badge/Drei-10.7.9-334155?style=flat-square)
![Anime.js](https://img.shields.io/badge/Anime.js-5.0.1-F74F4D?style=flat-square)

**Sponsor Platforms**  
![Cyberwave](https://img.shields.io/badge/Cyberwave-0.7.6_(playground)-0EA5E9?style=flat-square)
![Adaption](https://img.shields.io/badge/Adaption-0.21.0-8B5CF6?style=flat-square)
![Prune](https://img.shields.io/badge/Prune_SDK-0.3.6_(Ed25519)-10B981?style=flat-square)

SkyFence is a local-first, simulation-first civilian airspace safety and incident-response digital twin. An authoritative Python simulation engine generates virtual drone flight kinematics over a fictional regional airport, feeds noisy/incomplete position observations into a 6-DOF Kalman filter, evaluates deterministic 3D geofence rules and operational risk, synchronizes pose & alerts to a Cyberwave digital twin, and optionally enriches operator incident explanations through Prune AI governance with cryptographically verified Ed25519 receipts.

> **Safety & Certification Disclaimer:** SkyFence is strictly a software simulation and operator decision-support prototype. It does not connect to or control physical drones, perform physical interception/jamming, or claim aviation or regulatory certification.

---

## Tech Stack & Tested Versions

### Runtime & Toolchain
| Component | Version (Tested) | Requirement |
| :--- | :--- | :--- |
| **Python** | `3.14.7` | `3.12+` |
| **Node.js** | `20.20.2` | `20+` |
| **npm** | `10.8.2` | `10+` |
| **SQLite** | Built-in (`sqlite3`) | Local persistence |

### Backend Dependencies (`backend/requirements.txt`)
| Package | Tested Version | Purpose |
| :--- | :--- | :--- |
| `fastapi` | `0.168.0` | REST & WebSocket API framework |
| `uvicorn[standard]` | `0.56.0` | ASGI server (`uvloop`, `websockets`) |
| `pydantic` | `2.14.4` | Strict schema validation |
| `pydantic-settings` | `2.16.4` | `.env` configuration loader |
| `numpy` | `2.5.5` | Kinematic & matrix math |
| `scipy` | `1.18.1` | Scientific primitives |
| `scikit-learn` | `1.10.0` | Auxiliary operational-risk classifier |
| `joblib` | `1.6.0` | Model artifact serialization |
| `websockets` | `17.4` | WebSocket transport |
| `python-dotenv` | `1.2.4` | Environment file loading |
| `cyberwave` | `0.7.6` | Digital-twin pose & alert sync (`playground`) |
| `adaption` | `0.21.0` | Synthetic scenario dataset SDK |
| `prune-sdk` | `0.3.6` | AI governance proxy & Ed25519 receipt verification |
| `openai` | `3.68.0` | Optional Prune OpenAI client compatibility |
| `pytest` | `9.2.0` | Backend automated test runner |
| `httpx` / `httpx2` | `0.29.0` / `2.18.1` | ASGI test client & Prune HTTP transport |

### Frontend Dependencies (`frontend/package.json`)
| Package | Tested Version | Purpose |
| :--- | :--- | :--- |
| `react` / `react-dom` | `19.3.1` | Control room UI |
| `three` | `0.174.0` | WebGL 3D engine |
| `@react-three/fiber` | `9.8.2` | Declarative React Three.js renderer |
| `@react-three/drei` | `10.7.9` | `OrbitControls` & 3D helpers |
| `animejs` | `5.0.1` | Landing page timeline, SVG path & scroll animations |
| `typescript` | `5.9.3` | Strict static typing |
| `vite` | `8.4.2` | Dev server & production bundler |
| `@vitejs/plugin-react` | `6.3.1` | React fast refresh & build plugin |

---

## Architecture Overview

```mermaid
flowchart TB
    U["Operator (Browser)"] --> UI["React + Three.js 3D Control Room"]
    UI <-->|"WebSocket + REST"| API["FastAPI Orchestrator"]

    subgraph CORE["SkyFence Core (Python Authoritative)"]
      API --> SIM["Kinematic Simulator (30 Hz)"]
      SIM --> OBS["Sensor Noise & Dropout Model"]
      OBS --> EST["6-DOF Kalman Filter"]
      EST --> GF["Deterministic 3D Geofence Engine"]
      GF --> RISK["Risk Rules + ML 2nd Opinion"]
      RISK --> INC["Incident Lifecycle & SQLite Audit"]
    end

    SIM -->|"Throttled 2 Hz Coalesced Pose (playground)"| CW["Cyberwave Digital Twin"]
    INC -->|"Idempotent Simulation Alerts"| CW
    INC -->|"Bounded Non-Sensitive Evidence"| PRUNE["Prune Proxy -> Gemini"]
    PRUNE -->|"Verified Ed25519 Receipt"| INC
```

### Five Separated State Representations
1. **Ground-truth state** (`ground_truth`): Exact pose/velocity/orientation integrated by `SimulationEngine` (`backend/app/simulation/engine.py`).
2. **Observed state** (`observation`): Gaussian position noise, random/burst dropouts, and frame delay generated by `SensorModel` (`backend/app/simulation/sensors.py`).
3. **Estimated state** (`estimate`): 6-DOF constant-velocity `ConstantVelocityKalmanFilter` output + covariance uncertainty radius (`backend/app/estimation/kalman.py`). Ground truth is never fed into the estimator.
4. **Digital-twin state**: Coalesced pose and simulation alerts synchronized asynchronously to Cyberwave (`backend/app/integrations/cyberwave.py`).
5. **Rendered state**: Smooth frame-interpolated 3D aircraft, amber observation dots, violet Kalman track + uncertainty sphere, and protected zones in the browser (`frontend/src/scene/`).

---

## Coordinate System & Airspace Zones

SkyFence uses a **Local ENU (East-North-Up) Cartesian coordinate system** in meters on the Python backend, mapped rigidly to Three.js right-handed Y-up rendering coordinates:

| Axis / Angle | Backend ENU Definition | Three.js Scene Mapping | Control |
| :--- | :--- | :--- | :--- |
| **X (Lateral)** | East (`+x`) / West (`-x`), m | `three.x = enu.x` | `D` (`+1`) / `A` (`-1`) |
| **Y (Longitudinal)** | North (`+y`) / South (`-y`), m | `three.z = -enu.y` | `W` (`+1`) / `S` (`-1`) |
| **Z (Vertical)** | Altitude Up (`+z >= 0.0`), m | `three.y = enu.z` | `E` (`+1`) / `Q` (`-1`) |
| **Yaw** | Heading CCW from North (`0 = +y`), rad | `rotation.y = yaw` (`YXZ`) | Follows travel vector |
| **Pitch / Roll** | Nose-up `+` / Right-bank `+`, rad | `rot.x = pitch`, `rot.z = -roll` | Dynamic thrust tilt |

Default world bounds: `x in [-300, 300] m`, `y in [-300, 300] m`, `z in [0, 150] m`.

### Configured Fictional Airport Airspace Zones (`backend/app/airspace/zones.py`)
| Zone ID | Type | Geometry | Bounds (Local ENU, m) |
| :--- | :--- | :--- | :--- |
| `zone-runway-core` | `protected` | Box | `x: [-36, 36]`, `y: [-235, 235]`, `z: [0, 85]` |
| `zone-atc-tower` | `protected` | Cylinder | `center: (125, 75)`, `r: 48`, `z: [0, 95]` |
| `zone-terminal-apron` | `caution` | Box | `x: [65, 190]`, `y: [-85, 65]`, `z: [0, 65]` |
| `zone-holding-sw` | `holding` | Cylinder | `center: (-150, -140)`, `r: 42`, `z: [10, 80]` |

---

## Repository Structure

```text
skyfence/
├── README.md
├── IMPLEMENTATION_STATUS.md
├── SkyFence_Architecture_Implementation.md   # Primary technical specification
├── start.sh                                  # One-command launcher (backend + frontend)
├── .env.example
├── .gitignore
├── backend/
│   ├── requirements.txt
│   ├── pyproject.toml
│   ├── app/
│   │   ├── main.py                           # FastAPI app factory & lifespan
│   │   ├── config.py                         # Typed Pydantic Settings (.env)
│   │   ├── api/                              # health, scenarios, drones, airspace, incidents, integrations, websocket
│   │   ├── simulation/                       # engine, runtime, state, controls, scenarios, sensors
│   │   ├── estimation/                       # 6-DOF Kalman filter & online RMSE metrics
│   │   ├── airspace/                         # 3D zones, geofence engine, deterministic + ML risk engine
│   │   ├── incidents/                        # Incident lifecycle manager, rule explanations, timeline
│   │   ├── integrations/                     # Cyberwave adapter, Adaption validator/wrapper, Prune adapter
│   │   ├── persistence/                      # SQLite schema & repository layer
│   │   └── schemas/                          # Pydantic state & WebSocket event models
│   └── tests/                                # 32 unit, API, WebSocket, estimation, geofence & integration tests
├── frontend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   └── src/
│       ├── App.tsx
│       ├── pages/                            # LandingPage (Anime.js) & ControlRoom (3D R3F)
│       ├── types/simulation.ts
│       ├── api/                              # Typed REST & auto-reconnecting WS clients
│       ├── hooks/                            # useSimulationSocket & useKeyboardControls
│       ├── scene/                            # AirportEnvironment, DroneModel, ProtectedZones, TrackLayers, FlightTrail
│       ├── panels/                           # TopBar, ControlsPanel, OperationsPanel (Telemetry/Incidents/Timeline/Integrations)
│       └── components/
├── data/
│   ├── generated/scenarios_dataset.jsonl     # Validated scenario-split dataset
│   └── processed/                            # Dataset summary & classifier evaluation metrics
├── models/
│   └── risk_classifier.joblib                # Trained auxiliary RandomForest risk model
└── scripts/
    ├── cyberwave_smoke_test.py               # Phase 0 cost-safe playground preflight
    ├── generate_scenarios.py                 # Scenario-split dataset generator & validator
    └── evaluate_model.py                     # Classifier training & unseen-seed evaluation
```

---

## Quick Start

### 1. Configure Environment

```bash
cp .env.example .env
```

Edit `.env` to provide any sponsor API keys (never commit `.env`):
- `CYBERWAVE_API_KEY` — optional; uses `CYBERWAVE_MODE=playground` cost guard (refuses billable cloud simulation backends).
- `ADAPTION_API_KEY` — optional; Adaption dataset generation falls back honestly to simulator-structured data if unset.
- `PRUNE_API_KEY` — optional; routes AI incident explanations through `https://api.withprune.com` (`PRUNE_PROVIDER=gemini`, `PRUNE_MODEL=gemini-3.5-flash-lite`) with vaulted provider keys and verifies Ed25519 receipts, falling back to deterministic explanations if unset.

### 2. Install Dependencies

**Backend (Python 3.12+):**
```bash
cd backend
python3 -m venv .venv    # or: uv venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

**Frontend (Node 20+):**
```bash
cd frontend
npm install
```

### 3. Launch Full Stack

From the repository root:

```bash
./start.sh
```

Or manually in two terminals:

```bash
# Terminal 1 — Backend
cd backend && .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 2 — Frontend
cd frontend && npm run dev
```

Open:
- **3D Control Room:** `http://127.0.0.1:5173`
- **Backend Health:** `http://127.0.0.1:8000/health`
- **Interactive API Docs:** `http://127.0.0.1:8000/docs`

---

## Controls & Operations UI

| Input | Action |
| :--- | :--- |
| `W` / `S` | Move Forward (`+y` North) / Backward (`-y` South) |
| `A` / `D` | Strafe Left (`-x` West) / Right (`+x` East) |
| `Q` / `E` | Decrease / Increase Altitude (`-z` / `+z`) |
| `Space` | Pause / Resume Simulation |
| `R` | Reset Active Scenario to Frame `0` |
| Mouse Drag / Scroll | Orbit and zoom camera (`CHASE`, `ORBIT`, or `TOWER` views) |

- **Top Bar Layers:** Toggle **`ZONES`**, **`TRUTH`** (cyan drone path), **`OBS`** (amber noisy sensor pings), and **`EST`** (violet Kalman track & uncertainty sphere).
- **Sensor Noise Sliders:** Adjust Gaussian position noise (`0.0–6.0 m`) and telemetry dropout (`0%–50%`) live to observe Kalman smoothing and uncertainty growth.
- **Operations Tabs (`Telemetry` / `Incidents` / `Timeline` / `Integrations`):** Inspect real-time RMSE gains, acknowledge/resolve incidents, trigger **AI Explain** / **Refresh AI Explain** for Prune Ed25519-verified summaries, and monitor Cyberwave sync lag.

---

## API Reference

### REST Endpoints
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | Service health, active scenario, tick rate, client count |
| `GET` | `/integrations/status` | Live Cyberwave, Adaption, and Prune status |
| `GET` | `/scenarios` | List preset scenarios (`airport-demo-01`, `runway-centerline-02`, `tower-overwatch-03`) |
| `POST` | `/scenarios/{id}/start` | Start, switch to, or resume scenario |
| `POST` | `/scenarios/{id}/pause` | Pause active scenario |
| `POST` | `/scenarios/{id}/reset` | Reset scenario to spawn pose and `frame = 0` |
| `POST` | `/drones/{id}/control` | Submit validated `forward` / `strafe` / `vertical` (`[-1, 1]`) |
| `GET` | `/drones/{id}/state` | Read latest full authoritative + estimated snapshot |
| `GET` | `/airspace/zones` | Fetch 3D protected, caution, and holding zone definitions |
| `GET` / `POST` | `/simulation/sensors` | Inspect or update live sensor noise/dropout configuration |
| `GET` | `/incidents` | List recorded incidents |
| `POST` | `/incidents/{id}/acknowledge` | Transition incident to `acknowledged` |
| `POST` | `/incidents/{id}/resolve` | Transition incident to `resolved` |
| `POST` | `/incidents/{id}/explain` | Generate/refresh Prune-governed explanation & verified receipt |
| `GET` | `/timeline` | Chronological simulation, geofence, incident, and sync events |
| `GET` | `/metrics` | Live tracking RMSE, detection latency, and offline classifier report |

### WebSocket Stream
- `WS /ws/scenario/{scenario_id}` — Pushes `drone.state` at `SIMULATION_HZ` (coalesced per client via bounded queues) and `incident.event` notifications; accepts `control.input`, `simulation.command`, `sensors.config`, and `ping`.

---

## Testing & Verification

```bash
# Run all 32 backend unit, API, WebSocket, estimation, geofence & integration tests
cd backend && .venv/bin/pytest -v

# Typecheck and build frontend production bundle
cd frontend && npm run build

# Regenerate validated scenario-split dataset & re-evaluate classifier
backend/.venv/bin/python scripts/generate_scenarios.py
backend/.venv/bin/python scripts/evaluate_model.py

# Run Cyberwave playground preflight smoke test (requires CYBERWAVE_API_KEY)
backend/.venv/bin/python scripts/cyberwave_smoke_test.py
```

### Observed Evaluation Metrics (`data/processed/model_evaluation.json`)
- **Dataset Split:** `450` train rows (`seeds 100–103`), `232` unseen test rows (`seeds 200–201`) — scenario-level split with zero frame leakage.
- **Unseen Test Classifier Performance:** `Macro-F1 = 0.9897`, `Weighted-F1 = 0.9914`, `Routine False Positive Rate = 0.0` (`0.00%`).
- **Kalman Tracking vs Raw Noisy Observations (`seed=999`, `σ=2.2 m`, `dropout=12%`):** Estimation `RMSE = 1.6407 m` vs raw observation `RMSE = 3.7561 m` (**56.32%** error reduction), `detection_latency_s = 0.0`.
