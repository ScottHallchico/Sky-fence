# SkyFence

## Detailed Architecture and Implementation Plan

**Project:** SkyFence --- Autonomous Airspace Safety and
Incident-Response Digital Twin\
**Hackathon target:** 36-hour prototype\
**Demonstration:** An operator controls a simulated drone in a fictional
protected-airspace environment. SkyFence estimates its state, detects a
virtual geofence violation, classifies operational risk, creates an
incident, and presents a non-contact, operator-supervised response.

------------------------------------------------------------------------

## 1. Executive Summary

SkyFence is a simulation-first airspace-safety demonstrator built around
a virtual drone digital twin.

A Python simulation engine generates drone movement. Cyberwave
represents the drone as a digital twin and provides state
synchronization, telemetry interfaces, and alert persistence. SkyFence's
backend processes simulated observations, estimates drone state, checks
geofences, classifies operational risk, and manages incidents. A
React/Three.js frontend presents the airspace, drone tracks, protected
zones, alerts, and event timeline.

Adaption and Prune are supporting integrations:

-   **Cyberwave:** digital-twin representation, state synchronization,
    telemetry interfaces, and alert persistence.
-   **Adaption:** synthetic-data generation support for a
    risk-classification model. Its output must be validated and
    transformed into the structured dataset the model actually consumes.
-   **Prune:** governance and signed audit evidence for supported AI
    requests. It does not replace deterministic safety logic or certify
    physical aviation decisions.

This is a software simulation and decision-support prototype, not a
real-world counter-drone system. It must not control physical drones,
perform physical interception, or claim aviation-grade safety
certification.

### Core design principle

The Python simulation engine owns the authoritative simulated state.
SkyFence publishes state updates to Cyberwave and the frontend.
Cyberwave's twin is a synchronized representation, not a second
independent flight simulator.

------------------------------------------------------------------------

## 2. Goals and Non-Goals

### Goals

1.  Provide an interactive 3D virtual airspace.
2.  Let a judge control a simulated drone using keyboard input.
3.  Generate deterministic drone trajectories and reproducible
    scenarios.
4.  Model noisy position observations and estimate state using a Kalman
    filter or EKF, depending on the selected model.
5.  Detect protected-zone incursions and operationally risky flight
    patterns.
6.  Explain why an incident was raised.
7.  Synchronize the virtual drone's pose with a Cyberwave digital twin.
8.  Create and retrieve Cyberwave alerts for incidents.
9.  Demonstrate a model trained on validated synthetic examples, if time
    permits.
10. Preserve audit records for incidents and supported Prune receipts.

### Non-goals

-   Connecting to or controlling physical drones.
-   Simulating a real DJI flight controller.
-   Physical interception, pursuit, collision, capture, jamming, or
    disabling.
-   Providing operational counter-drone deployment guidance.
-   Claiming synthetic training data proves real-world detection
    performance.
-   Claiming aviation, airport, or regulatory certification.

------------------------------------------------------------------------

## 3. High-Level Architecture

``` mermaid
flowchart TB
    U[Judge / Operator] --> UI[React + Three.js Control Room]
    UI <-->|WebSocket| API[FastAPI Backend]

    subgraph CORE[SkyFence Core]
      API --> SIM[Python Kinematic Simulation]
      SIM --> OBS[Observation and Sensor Noise Model]
      OBS --> EST[State Estimation]
      EST --> RISK[Geofence and Operational Risk Engine]
      RISK --> INCIDENT[Incident and Safety Workflow]
      SIM --> STATE[Authoritative Simulation State]
      STATE --> API
    end

    STATE <-->|Pose synchronization| CW[Cyberwave Digital Twin]
    INCIDENT --> CWALERT[Cyberwave Alert API]
    CW --> UI

    AD[Adaption: Synthetic Data Workflow] --> DATA[Validated Training Dataset]
    DATA --> MODEL[Risk Classifier]
    MODEL --> RISK

    INCIDENT --> LLM[Optional AI Incident Explanation]
    LLM --> PRUNE[Prune Governance / Receipt]
    PRUNE --> AUDIT[Audit Record]
    INCIDENT --> AUDIT
```

### Subsystems

  -----------------------------------------------------------------------
  Subsystem               Responsibility          Technology
  ----------------------- ----------------------- -----------------------
  User interface          3D airspace, controls,  React, TypeScript,
                          alerts, timeline        Three.js

  API and orchestration   REST endpoints,         FastAPI, Pydantic
                          WebSocket events        

  Simulation engine       Authoritative virtual   Python, NumPy
                          movement                

  Observation model       Noisy/incomplete        NumPy
                          measurements            

  State estimation        Estimate position and   NumPy / SciPy
                          velocity                

  Airspace engine         Geofences, zone rules,  Python
                          risk features           

  Incident workflow       Severity,               Python
                          acknowledgement,        
                          resolution              

  Digital-twin adapter    Twin state and alert    Cyberwave SDK / REST /
                          synchronization         MQTT

  Dataset workflow        Generate, validate,     Adaption + Python
                          transform examples      

  Classifier              Optional                scikit-learn / XGBoost
                          operational-risk        
                          classification          

  AI governance           Govern optional LLM     Prune
                          calls and capture       
                          receipts                

  Persistence             Scenarios, events,      SQLite initially
                          metrics, audit metadata 
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 4. Data Ownership and Source of Truth

This is a critical architectural decision.

### 4.1 Authoritative state

The Python simulation engine owns the authoritative simulated state:

-   Position
-   Velocity
-   Orientation
-   Simulation timestamp
-   Scenario identifier
-   Drone identifier
-   Control input and scenario mode

Cyberwave receives pose updates so its digital twin reflects the
SkyFence simulation. Cyberwave is not responsible for calculating the
drone's flight dynamics.

### 4.2 Keep five representations separate

1.  **Ground-truth simulation state:** exact state generated by the
    Python simulator.
2.  **Observed state:** noisy or incomplete measurements generated by
    the sensor model.
3.  **Estimated state:** filter output based on observations.
4.  **Digital-twin state:** state last synchronized to Cyberwave.
5.  **Rendered state:** state displayed by the browser.

Do not feed ground truth directly into the estimator. That would
invalidate the state-estimation demonstration.

### 4.3 Example state object

``` json
{
  "scenario_id": "airport-demo-01",
  "drone_id": "rogue-01",
  "timestamp": 12.4,
  "frame": 372,
  "ground_truth": {
    "position": {"x": 120.0, "y": 45.0, "z": 30.0},
    "velocity": {"x": 4.0, "y": 0.5, "z": 0.0}
  },
  "observation": {
    "position": {"x": 120.8, "y": 44.6, "z": 30.3},
    "valid": true
  },
  "estimate": {
    "position": {"x": 120.2, "y": 44.9, "z": 30.1},
    "velocity": {"x": 3.8, "y": 0.6, "z": -0.1}
  }
}
```

Values are illustrative, not measured flight data.

------------------------------------------------------------------------

## 5. Detailed Component Design

## 5.1 Frontend: 3D Airspace Control Room

**Stack:** React, TypeScript, Three.js or React Three Fiber, WebSocket
client.

### Responsibilities

-   Render a simplified fictional airport or protected facility.
-   Display runway/building geometry and protected-airspace zones.
-   Render the simulated drone and its estimated track.
-   Provide keyboard controls for the judge.
-   Show ground-truth, observed, and estimated tracks as distinct visual
    layers.
-   Display operational risk, geofence events, alerts, and event
    history.
-   Provide pause, resume, reset, and scenario selection.
-   Display a concise explanation of why an incident was triggered.
-   Show Cyberwave synchronization and integration health.

### Suggested screen layout

1.  **Main 3D viewport:** airspace, protected zones, drone, estimated
    path.
2.  **Scenario controls:** start, pause, reset, scenario selector.
3.  **Telemetry panel:** position, estimated velocity, uncertainty,
    timestamp.
4.  **Incident panel:** severity, reason codes, status, acknowledgement.
5.  **Event timeline:** observations, geofence events, alert creation,
    response actions.
6.  **Integration status:** Cyberwave connection, last pose sync,
    Adaption model status, Prune receipt status.

### Keyboard controls

-   W/S: move forward/backward in the virtual scene.
-   A/D: move left/right.
-   Q/E: decrease/increase virtual altitude.
-   Space: pause/resume.
-   R: reset the scenario.

These controls only change the virtual scenario. They must never connect
to real hardware.

### Example WebSocket event

``` json
{
  "type": "drone.state",
  "scenario_id": "airport-demo-01",
  "drone_id": "rogue-01",
  "timestamp": 12.4,
  "ground_truth": {},
  "observation": {},
  "estimate": {},
  "risk": {
    "score": 0.82,
    "level": "high",
    "reason_codes": ["PROTECTED_ZONE_APPROACH"]
  }
}
```

------------------------------------------------------------------------

## 5.2 Backend: FastAPI Orchestrator

**Stack:** Python, FastAPI, Pydantic, asyncio.

### Responsibilities

-   Start, pause, resume, and reset scenarios.
-   Accept operator control input.
-   Maintain the authoritative simulation state.
-   Run simulation and estimation steps.
-   Invoke geofence and risk checks.
-   Create incident records.
-   Coordinate Cyberwave synchronization.
-   Broadcast state and incident events to the frontend.
-   Expose health and integration-status endpoints.

### Suggested REST endpoints

  Method   Endpoint                        Purpose
  -------- ------------------------------- -----------------------------------
  GET      `/health`                       Backend health
  GET      `/integrations/status`          Cyberwave, Adaption, Prune status
  GET      `/scenarios`                    List scenarios
  POST     `/scenarios/{id}/start`         Start scenario
  POST     `/scenarios/{id}/pause`         Pause scenario
  POST     `/scenarios/{id}/reset`         Reset scenario
  POST     `/drones/{id}/control`          Apply virtual control input
  GET      `/drones/{id}/state`            Get current state
  GET      `/incidents`                    List incidents
  POST     `/incidents/{id}/acknowledge`   Acknowledge incident
  POST     `/incidents/{id}/resolve`       Resolve incident
  GET      `/metrics`                      Scenario and evaluation metrics
  WS       `/ws/scenario/{id}`             Stream live state and events

### Backend design rules

-   Keep the simulation loop independent of HTTP request handling.
-   Use bounded queues for telemetry and UI events.
-   Do not let a slow Cyberwave request block the simulation loop.
-   Add timeouts and retry/backoff to external API calls.
-   Make alert creation idempotent where possible, using an incident ID
    to prevent duplicate alerts.
-   Log integration failures without logging credentials.

------------------------------------------------------------------------

## 5.3 Python Kinematic Simulation Engine

**Stack:** Python, NumPy.

The simulator generates virtual movement. It is a simplified kinematic
model, not a DJI flight-controller or aerodynamic model.

### State vector

\[ x_t =
```{=tex}
\begin{bmatrix}
p_x & p_y & p_z & v_x & v_y & v_z
\end{bmatrix}
```
\^{T} \]

where (p) is position and (v) is velocity in the virtual world
coordinate system.

### Discrete-time update

For a constant-velocity model:

\[ p\_{t+`\Delta `{=tex}t}=p_t+v_t`\Delta `{=tex}t \]

For a simple bounded acceleration model:

\[
v\_{t+`\Delta `{=tex}t}=`\operatorname{clip}`{=tex}(v_t+a_t`\Delta `{=tex}t)
\]

\[
p\_{t+`\Delta `{=tex}t}=p_t+v_t`\Delta `{=tex}t+`\frac{1}{2}`{=tex}a_t`\Delta `{=tex}t\^2
\]

Bound virtual speed, acceleration, altitude, and world coordinates to
keep scenarios predictable.

### Simulation loop

At each fixed time step:

1.  Read the latest virtual control input.
2.  Update ground-truth state.
3.  Generate an observation from the sensor model.
4.  Update the state estimator.
5.  Evaluate geofence and risk rules.
6.  Update the incident workflow if required.
7.  Publish state to the frontend.
8.  Queue the pose for Cyberwave synchronization.

Use a fixed simulation timestep (for example, 20--50 Hz locally). Do not
assume external API calls can sustain that frequency. Synchronize the
digital twin at a lower configurable rate and coalesce intermediate pose
updates if needed.

### Determinism

Support a random seed per scenario so the same noise and dropout pattern
can be reproduced.

------------------------------------------------------------------------

## 5.4 Observation and Sensor-Noise Model

The simulator knows ground truth, but the estimator should receive only
observations.

A simple position observation model is:

\[ z_t = Hx_t + v_t \]

where (z_t) is observed position, (H) selects position components, and
(v_t) is measurement noise.

Add configurable scenarios for:

-   Gaussian position noise.
-   Missing observations.
-   Delayed observations.
-   Short telemetry dropouts.

Keep ground truth separate for evaluation.

------------------------------------------------------------------------

## 5.5 State Estimation: Kalman Filter / EKF

For the initial constant-velocity model, a standard linear Kalman filter
is sufficient. Use an EKF only if the selected transition or observation
model is nonlinear; do not use an EKF merely for presentation.

### State

\[ x_t=\[p_x,p_y,p_z,v_x,v_y,v_z\]\^T \]

### Constant-velocity transition matrix

\[ F =
```{=tex}
\begin{bmatrix}
1&0&0&\Delta t&0&0\\
0&1&0&0&\Delta t&0\\
0&0&1&0&0&\Delta t\\
0&0&0&1&0&0\\
0&0&0&0&1&0\\
0&0&0&0&0&1
\end{bmatrix}
```
\]

### Position observation matrix

\[ H =
```{=tex}
\begin{bmatrix}
1&0&0&0&0&0\\
0&1&0&0&0&0\\
0&0&1&0&0&0
\end{bmatrix}
```
\]

The filter performs prediction and measurement-update steps. Track
covariance (P) so the UI can show uncertainty rather than presenting the
estimate as exact.

### Evaluation

Compare estimated position with simulator ground truth:

\[ RMSE = `\sqrt{\frac{1}{N}\sum_{i=1}^{N}\|\hat p_i-p_i\|^2}`{=tex} \]

Report noise level, dropout conditions, and sample count with the RMSE.

------------------------------------------------------------------------

## 5.6 Airspace and Geofence Engine

The airspace engine is deterministic and independent of any LLM.

### Zone model

Represent each protected zone as a named 3D region. For the MVP, use
simple axis-aligned boxes or cylinders in a local Cartesian coordinate
system.

A zone definition contains:

-   Zone ID and display name.
-   Geometry and bounds.
-   Zone type: protected, caution, or virtual holding area.
-   Active/inactive state.
-   Rule configuration.
-   Display style and explanatory text.

### Geofence checks

At each simulation step:

1.  Check whether the estimated drone position is inside a protected
    zone.
2.  Check whether the estimated path approaches a zone boundary.
3.  Account for state-estimation uncertainty.
4.  Emit a geofence event with a reason code.
5.  Apply a configurable incident-severity rule.

Use a small fictional airport layout and local coordinates. Do not
present it as an operational airport map or use the prototype to make
real-world flight decisions.

### Example reason codes

-   `PROTECTED_ZONE_ENTRY`
-   `PROTECTED_ZONE_APPROACH`
-   `ALTITUDE_BAND_VIOLATION`
-   `TELEMETRY_LOSS`
-   `TRACK_UNCERTAINTY_HIGH`

------------------------------------------------------------------------

## 5.7 Operational Risk Classification

Use observable operational behaviour rather than claiming to infer
intent or criminal motive.

### Candidate features

-   Distance to a protected zone.
-   Whether the estimated path intersects a virtual zone.
-   Time spent inside a restricted virtual region.
-   Change in direction or speed.
-   Telemetry quality and missing-data rate.
-   State-estimation uncertainty.
-   Repeated boundary approaches.

### MVP strategy

Start with transparent deterministic rules. This ensures the demo works
even if the trained classifier or sponsor integration is unavailable.

Then add a trained classifier as a second opinion with classes such as:

-   `routine`
-   `needs_review`
-   `high_operational_risk`

Do not label a drone a smuggler, attacker, or criminal based solely on a
flight pattern. Show observable evidence and uncertainty.

### Model evaluation

Use separate scenario seeds and scenario families for training and
testing. Avoid randomly splitting adjacent frames from the same
trajectory across train and test sets; that causes leakage.

Report precision, recall, F1 by class, confusion matrix, false-positive
rate, detection latency, and performance under telemetry dropout and
measurement noise.

------------------------------------------------------------------------

## 5.8 Incident and Safe-Response Workflow

When a rule or classifier raises a concern, create an incident record.

### Incident lifecycle

``` mermaid
stateDiagram-v2
    [*] --> Observed
    Observed --> Flagged: Rule / model threshold
    Flagged --> NeedsReview: Incident created
    NeedsReview --> Acknowledged: Operator action
    Acknowledged --> Resolved: Scenario resolved
    NeedsReview --> Resolved: Operator closes incident
    Resolved --> [*]
```

### Non-contact virtual responses

-   Display an operator warning.
-   Highlight the affected virtual zone.
-   Mark a virtual holding area as a recommended scenario outcome.
-   Pause or reset the simulation under operator control.
-   Record the reason, timestamp, and operator action.

Do not implement physical interception, pursuit, targeting, capture,
jamming, or disabling behaviour.

### Example incident record

``` json
{
  "incident_id": "inc-00017",
  "scenario_id": "airport-demo-01",
  "drone_id": "rogue-01",
  "severity": "high",
  "status": "needs_review",
  "reason_codes": ["PROTECTED_ZONE_APPROACH"],
  "evidence": {
    "estimated_distance_to_zone": 18.5,
    "estimator_uncertainty": 2.1,
    "telemetry_quality": "good"
  },
  "response": {
    "type": "operator_warning",
    "human_authorization_required": true
  }
}
```

Values are illustrative.

------------------------------------------------------------------------

## 6. Cyberwave Integration

### 6.1 Role and reported test results

According to the feasibility-test report supplied in the conversation,
the following were reported as working:

-   Public catalog entry for DJI Mini 4 Pro, with identifier
    `dji/mini-4-pro` and slug `dji/catalog/dji-mini-4-pro`.
-   Twin instantiation as a `FlyingCameraTwin`.
-   Pose read/write interfaces (`pose.set`, `pose.get`, and
    `subscribe_twin`).
-   REST scene-state operations such as position/rotation editing and
    refresh.
-   Alert create, get, list, acknowledge, resolve, and delete using
    `source_type="simulation"`.
-   MQTT access to richer raw packets, including `qpos`, `qvel`, and
    timestamp in the tested MuJoCo path.

These are results reported by the project's feasibility test, not
independently reproduced in this document. Re-run a minimal integration
test in the target hackathon account before relying on them.

### 6.2 Important limitations reported

-   Do not assume Cyberwave simulates DJI flight-controller behaviour.
-   `hover()` was reported absent from the asset's MQTT command catalog.
-   Simulated GPS returned `NotSimulatedError`.
-   The first command after twin creation may be lost while a controller
    policy attaches.
-   Setting `workspace_id` reportedly caused public catalog lookup to
    hide the public asset.
-   `cw.affect("simulation")` reportedly started a billable MuJoCo
    instance in the tested configuration. The free playground mode was
    reported as `cw.affect("playground")`.
-   Cloud MuJoCo was reported as billable at 0.01 credits/minute in the
    tested account. Confirm current pricing and account behaviour before
    use.

**Cost-safety rule:** explicitly select the intended environment, verify
it in a preflight check, and do not start a billable environment during
routine development unless deliberately approved.

### 6.3 Adapter boundary

Create a dedicated adapter so the rest of SkyFence does not depend on
Cyberwave SDK details.

``` python
class DigitalTwinAdapter:
    async def connect(self) -> None: ...
    async def create_or_get_twin(self, asset_id: str, drone_id: str): ...
    async def publish_pose(self, drone_id: str, pose: dict) -> None: ...
    async def get_pose(self, drone_id: str) -> dict: ...
    async def create_alert(self, incident: dict) -> str: ...
    async def get_alert(self, alert_id: str) -> dict: ...
    async def close(self) -> None: ...
```

This is an internal SkyFence interface. Implement each method using
exact SDK signatures confirmed by the feasibility test. The pseudocode
is not asserted to be directly callable against Cyberwave.

### 6.4 Synchronization strategy

-   Python simulator remains authoritative.
-   Publish only the latest pose at a configurable rate.
-   Attach scenario ID, drone ID, and monotonically increasing frame
    number to internal events.
-   Retry transient failures with bounded exponential backoff.
-   Track `last_successful_sync_at` and synchronization lag.
-   Coalesce queued poses so a slow external API does not create an
    unbounded backlog.
-   On disconnect, continue local simulation and show Cyberwave as
    degraded.
-   Reconnect and publish the latest state; do not replay stale
    intermediate poses unless the API requires it.

### 6.5 Alert mapping

When SkyFence creates an incident:

1.  Persist the local incident first.
2.  Attempt to create a Cyberwave alert with simulation source type.
3.  Store the returned Cyberwave alert ID against the local incident.
4.  Reflect acknowledgement/resolution changes in both systems where
    supported.
5.  If Cyberwave is unavailable, retain the local incident and retry
    synchronization.

Local incident persistence must not depend on Cyberwave being online.

------------------------------------------------------------------------

## 7. Adaption Integration

### 7.1 Role

Adaption is an optional synthetic-data workflow for the
risk-classification component.

The documented `datasets.invent()` workflow should not be assumed to
output a ready-made numerical telemetry dataset. Its documented output
forms include instruction/completion-style data and preference pairs.
Use Adaption to generate scenario descriptions, labels, or structured
examples only after verifying the actual output schema.

### 7.2 Recommended data pipeline

``` mermaid
flowchart LR
    S[Scenario specifications] --> A[Adaption dataset generation]
    A --> V[Schema and quality validation]
    V --> T[Transform into numeric feature rows]
    T --> D[Deduplicate and audit labels]
    D --> SPLIT[Scenario-level train/validation/test split]
    SPLIT --> M[Train classifier]
    M --> E[Evaluate on unseen scenarios]
    E --> R[Risk engine]
```

### 7.3 Example dataset row

``` json
{
  "scenario_id": "scenario-042",
  "seed": 42,
  "distance_to_protected_zone": 24.0,
  "zone_entry": false,
  "direction_change_rate": 0.18,
  "speed_variability": 0.12,
  "telemetry_dropout_ratio": 0.05,
  "estimator_uncertainty": 1.8,
  "label": "needs_review"
}
```

Values are illustrative.

### 7.4 Validation requirements

-   Validate every generated record against a strict schema.
-   Reject malformed or contradictory examples.
-   Tie labels to explicit scenario rules.
-   Remove duplicates and near-duplicates.
-   Split by scenario or seed, not individual time-series rows.
-   Keep a deterministic rules baseline for comparison.
-   Record dataset version, generation prompt/version, and validation
    results.

### 7.5 Fallback

If Adaption output cannot be transformed reliably within the hackathon
timeframe, generate structured scenarios directly from the Python
simulator and use Adaption only for a small, documented supplementary
dataset. Do not claim the classifier was trained on Adaption-generated
telemetry if it was not.

------------------------------------------------------------------------

## 8. Prune Integration

### 8.1 Role

Prune is used for governance and auditability around optional
AI-assisted incident explanations or other supported LLM calls.

Prune should not sit in the deterministic simulation loop and should not
be required for geofence detection.

### 8.2 Recommended workflow

1.  The deterministic engine creates an incident with evidence and
    reason codes.
2.  The application prepares a bounded, non-sensitive incident summary.
3.  An optional LLM request generates a human-readable explanation.
4.  The request is routed through Prune where supported.
5.  Store the resulting receipt and relevant request metadata with the
    incident.
6.  Display the explanation as an aid, not as the source of the safety
    decision.

### 8.3 What the receipt does and does not prove

A Prune receipt can provide verifiable evidence about supported AI
request metadata and policy execution. Depending on the documented
receipt type, this may include model, token counts, cost, request hash,
or run-level tool/fence metadata.

It does not automatically prove that the drone state was physically
accurate, the classification was correct, the geofence policy was safe,
an aviation decision was authorized, or the system is certified.

Keep the local incident audit record separate from the Prune receipt.
Link them using incident and receipt identifiers.

### 8.4 Fallback

If Prune is unavailable, SkyFence must still detect incidents and
display rule-based explanations. Mark the integration as unavailable and
retain the local audit event.

------------------------------------------------------------------------

## 9. Persistence and Data Model

SQLite is sufficient for a 36-hour prototype. PostgreSQL is optional if
already configured.

  -----------------------------------------------------------------------
  Table                               Important fields
  ----------------------------------- -----------------------------------
  `scenarios`                         `id`, `name`, `seed`, `status`,
                                      `created_at`

  `drones`                            `id`, `scenario_id`, `twin_id`,
                                      `asset_id`

  `state_samples`                     `id`, `drone_id`, `timestamp`,
                                      `ground_truth_json`,
                                      `observation_json`, `estimate_json`

  `incidents`                         `id`, `drone_id`, `severity`,
                                      `status`, `reason_codes_json`,
                                      `evidence_json`

  `cyberwave_alerts`                  `incident_id`, `alert_id`,
                                      `sync_status`, `last_error`

  `model_versions`                    `id`, `dataset_version`,
                                      `model_path`, `metrics_json`

  `audit_events`                      `id`, `incident_id`, `event_type`,
                                      `payload_json`, `created_at`

  `prune_receipts`                    `incident_id`, `receipt_id`,
                                      `receipt_json`,
                                      `verification_status`
  -----------------------------------------------------------------------

Never store API credentials in the database.

------------------------------------------------------------------------

## 10. Suggested Repository Structure

``` text
skyfence/
├── README.md
├── .env.example
├── .gitignore
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── config.py
│   │   ├── api/
│   │   │   ├── scenarios.py
│   │   │   ├── drones.py
│   │   │   ├── incidents.py
│   │   │   └── websocket.py
│   │   ├── simulation/
│   │   │   ├── engine.py
│   │   │   ├── state.py
│   │   │   ├── controls.py
│   │   │   ├── scenarios.py
│   │   │   └── sensors.py
│   │   ├── estimation/
│   │   │   ├── kalman.py
│   │   │   └── metrics.py
│   │   ├── airspace/
│   │   │   ├── zones.py
│   │   │   ├── geofence.py
│   │   │   └── risk.py
│   │   ├── incidents/
│   │   │   ├── manager.py
│   │   │   └── models.py
│   │   ├── integrations/
│   │   │   ├── cyberwave.py
│   │   │   ├── adaption.py
│   │   │   └── prune.py
│   │   ├── persistence/
│   │   │   ├── database.py
│   │   │   └── repositories.py
│   │   └── schemas/
│   │       ├── state.py
│   │       └── events.py
│   ├── tests/
│   │   ├── test_simulation.py
│   │   ├── test_estimation.py
│   │   ├── test_geofence.py
│   │   ├── test_incidents.py
│   │   └── test_integrations.py
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── scene/
│   │   ├── panels/
│   │   ├── hooks/
│   │   ├── api/
│   │   └── types/
│   └── package.json
├── data/
│   ├── generated/
│   └── processed/
├── models/
├── scripts/
│   ├── cyberwave_smoke_test.py
│   ├── generate_scenarios.py
│   └── evaluate_model.py
└── docs/
    ├── architecture.md
    └── demo-script.md
```

------------------------------------------------------------------------

## 11. Configuration and Secrets

Use environment variables. Never commit real API keys.

Example `.env.example`:

``` dotenv
CYBERWAVE_API_KEY=
ADAPTION_API_KEY=
PRUNE_API_KEY=

DATABASE_URL=sqlite:///./skyfence.db
SIMULATION_HZ=30
CYBERWAVE_SYNC_HZ=2
RANDOM_SEED=42
```

Use a local `.env` file for development and add it to `.gitignore`. For
AGY, export credentials in the terminal environment or use the project's
secure secret mechanism. Do not paste secrets into prompts, source
files, screenshots, or logs.

**Cyberwave cost guard:** explicitly select the intended environment and
fail closed if it is not the intended free playground. Do not start
MuJoCo or another billable environment by default. Confirm current
pricing and environment semantics in the account before running.

------------------------------------------------------------------------

## 12. 36-Hour Implementation Plan

The core demo must work without Adaption or Prune. Add those
integrations only after the local end-to-end path is stable.

### Phase 0 --- Integration preflight (Hours 0--2)

-   Confirm Cyberwave API authentication.
-   Confirm public asset lookup and exact DJI asset identifier.
-   Confirm playground environment selection.
-   Create/get one twin.
-   Verify pose read/write and alert create/retrieve.
-   Confirm no billable simulation starts.
-   Record working SDK versions and exact method signatures.

**Exit condition:** a smoke test updates the twin pose and
creates/retrieves a test alert, or a documented fallback is chosen.

### Phase 1 --- Local simulation and API (Hours 2--8)

-   Create FastAPI application.
-   Implement deterministic kinematic simulator.
-   Add keyboard-control endpoint.
-   Add scenario start/pause/reset.
-   Add state schema and WebSocket event stream.
-   Add seeded scenario generation.

**Exit condition:** a test client can move a virtual drone and receive
consistent state updates.

### Phase 2 --- 3D visualization (Hours 8--14)

-   Build a simple fictional airport scene.
-   Render protected zones.
-   Render drone position and track.
-   Add keyboard and scenario controls.
-   Display telemetry values.

**Exit condition:** judge can control the drone and see it move smoothly
in the browser without Cyberwave.

### Phase 3 --- Estimation and geofencing (Hours 14--20)

-   Add observation noise and configurable dropouts.
-   Implement a Kalman filter or EKF as justified by the model.
-   Implement geofence geometry and rule checks.
-   Add reason-coded incident generation.
-   Display estimated path and uncertainty.

**Exit condition:** a repeatable scenario triggers the correct
virtual-zone incident and reports tracking metrics.

### Phase 4 --- Cyberwave integration (Hours 20--25)

-   Implement adapter using verified SDK methods.
-   Synchronize authoritative local pose.
-   Add retry, timeout, and connection status.
-   Create/retrieve Cyberwave alerts for incidents.
-   Verify the twin reflects updates.

**Exit condition:** local scenario movement appears on the Cyberwave
twin and incidents create retrievable alerts.

### Phase 5 --- Adaption and Prune (Hours 25--30)

-   Generate a small synthetic dataset using Adaption if its output can
    be validated.
-   Transform it into structured features.
-   Train and evaluate a baseline classifier.
-   Add optional Prune-governed AI incident explanation.
-   Store receipt metadata and local audit events.

**Exit condition:** demonstrate at least one of these integrations
end-to-end; do not sacrifice the core demo to force both.

### Phase 6 --- Hardening and presentation (Hours 30--36)

-   Test reset and repeated scenarios.
-   Test Cyberwave disconnect/reconnect.
-   Confirm no accidental billable environment usage.
-   Verify evaluation split and metrics.
-   Prepare demo script and architecture slide.
-   Rehearse the complete demonstration.
-   Keep a local-only fallback if sponsor APIs become unavailable.

------------------------------------------------------------------------

## 13. Testing Strategy and Success Metrics

### Unit tests

-   Simulation state updates are deterministic for a fixed seed.
-   Control input bounds are enforced.
-   Sensor noise and dropout configuration works.
-   Estimator covariance remains valid.
-   Geofence boundaries behave as specified.
-   Incident state transitions are valid.
-   Duplicate incident events do not create duplicate remote alerts.

### Integration tests

-   Cyberwave authentication.
-   Asset lookup.
-   Playground selection.
-   Twin creation/retrieval.
-   Pose update and readback.
-   Alert creation and retrieval.
-   Reconnection and synchronization recovery.
-   Adaption output schema validation.
-   Prune receipt capture and verification, if supported.

### Metrics

  -----------------------------------------------------------------------
  Metric                              Definition
  ----------------------------------- -----------------------------------
  Tracking RMSE                       Difference between estimated and
                                      ground-truth position

  Detection latency                   Time from simulated zone entry to
                                      incident event

  Precision                           Fraction of flagged cases
                                      satisfying the defined test
                                      condition

  Recall                              Fraction of defined test violations
                                      detected

  False-positive rate                 Fraction of non-violation cases
                                      incorrectly flagged

  Classification F1                   Harmonic mean of precision and
                                      recall

  Cyberwave sync lag                  Difference between local state time
                                      and last confirmed twin update

  Alert persistence success           Fraction of local incidents
                                      successfully created and retrieved
                                      remotely

  Recovery time                       Time to restore synchronization
                                      after a simulated disconnect
  -----------------------------------------------------------------------

Report test conditions and scenario counts. Do not claim real-world
accuracy from synthetic-only tests.

### Demo acceptance criteria

-   Judge can control a virtual drone in the browser.
-   Drone position updates are visible in the local 3D scene.
-   Cyberwave twin receives and reflects pose updates.
-   Noisy observations differ from ground truth.
-   Estimator reduces position error relative to raw noisy observations
    in the selected test scenario.
-   Protected-zone violation creates a reason-coded incident.
-   Cyberwave alert can be retrieved.
-   Operator can acknowledge and resolve the incident.
-   UI indicates whether Adaption and Prune are connected or in fallback
    mode.
-   Demo remains functional if an optional sponsor integration is
    unavailable.

------------------------------------------------------------------------

## 14. Demo Walkthrough

1.  Open the SkyFence control room and show the fictional airport
    airspace.
2.  Show the Cyberwave connection and drone digital twin.
3.  Start the simulation.
4.  Use keyboard controls to move the virtual drone.
5.  Show local simulation state and synchronized Cyberwave twin.
6.  Enable sensor noise and show the difference between ground truth and
    observations.
7.  Show the estimated track and uncertainty.
8.  Move the virtual drone into the fictional protected zone.
9.  Show the geofence event and explain its reason code.
10. Show the incident and Cyberwave alert.
11. Acknowledge the incident and demonstrate the non-contact virtual
    response.
12. Show the event timeline and, if implemented, the Prune receipt for
    an AI-assisted explanation.
13. Show classifier evaluation metrics and dataset provenance, if
    Adaption integration is complete.

Keep the narrative focused on airspace awareness, transparent risk
assessment, operator oversight, and auditable incident handling.

------------------------------------------------------------------------

## 15. Risks and Mitigations

  -----------------------------------------------------------------------
  Risk                    Impact                  Mitigation
  ----------------------- ----------------------- -----------------------
  Cyberwave behaviour     Twin integration fails  Preflight against
  differs by account                              target account; isolate
                                                  adapter

  Cyberwave does not      Movement assumptions    Keep local Python
  calculate flight        fail                    simulator authoritative
  dynamics                                        

  Controller attachment   First update may be     Wait for readiness,
  race                    dropped                 verify readback, retry

  Workspace-scoped lookup Asset lookup fails      Follow tested account
  hides public asset                              configuration; use
                                                  verified UUID/slug if
                                                  required

  Simulated GPS           GPS-specific demo fails Use local synthetic
  unavailable                                     observations

  Accidental billable     Credits consumed        Explicit playground
  environment startup                             selection and
                                                  fail-closed cost guard

  MQTT wrapper omits      Incomplete telemetry    Use documented raw
  timestamps/velocity                             packet path only if
                                                  needed; otherwise
                                                  maintain local
                                                  timestamps/state

  Adaption output is not  Dataset unusable        Validate and transform;
  structured telemetry                            use simulator-generated
                                                  structured data as
                                                  fallback

  Synthetic-data leakage  Inflated metrics        Split by scenario/seed
                                                  and test on unseen
                                                  scenario families

  Prune integration takes Governance demo         Keep deterministic
  too long                incomplete              incident workflow
                                                  independent

  External API/network    Demo disruption         Local simulation and
  failure                                         local incident
                                                  persistence continue

  Scope creep             Core demo unfinished    Prioritize local
                                                  end-to-end flow before
                                                  optional integrations
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 16. Recommended Build Priority

### Must-have

1.  Local deterministic simulation.
2.  Browser-based 3D scene and keyboard control.
3.  State observation model and estimator.
4.  Geofence detection and incident workflow.
5.  Cyberwave twin pose synchronization.
6.  Cyberwave alert creation/retrieval.

### Should-have

1.  Tracking uncertainty visualization.
2.  Scenario replay and metrics.
3.  Model-based risk classification using validated data.
4.  Adaption-assisted dataset workflow.
5.  Prune receipt for an optional AI explanation.

### Could-have

1.  Multiple simulated drones.
2.  More complex airport geometry.
3.  Additional scenario templates.
4.  Richer analytics and exportable incident reports.

Do not add multi-drone complexity until the single-drone flow is
reliable.

------------------------------------------------------------------------

## 17. Final Architecture Decision

SkyFence should be implemented as a **local-first simulation and
airspace-safety application integrated with Cyberwave**, rather than as
a flight simulator implemented inside Cyberwave.

-   Python owns simulated movement and ground truth.
-   The observation model produces imperfect measurements.
-   The estimator derives a best estimate and uncertainty.
-   Deterministic geofence rules detect protected-zone events.
-   A classifier may supplement, but never replace, explainable rules.
-   The incident manager creates and tracks operator-facing incidents.
-   Cyberwave mirrors the virtual drone and stores corresponding alerts.
-   Adaption supports synthetic-data preparation if its output is
    suitable.
-   Prune governs optional AI interactions and provides supported audit
    receipts.
-   React/Three.js presents the full scenario.

This division of responsibilities is technically coherent, feasible to
prototype in 36 hours, and explicit about what each sponsor platform
contributes.

**Positioning statement:**\
*SkyFence is a simulation-first airspace safety digital twin that
combines state estimation, explainable geofence monitoring,
operator-controlled incident response, and auditable AI assistance to
demonstrate safer management of unauthorized drone activity in a virtual
protected airspace.*
