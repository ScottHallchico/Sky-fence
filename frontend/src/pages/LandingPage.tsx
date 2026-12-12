import {
  animate,
  createScope,
  createTimeline,
  onScroll,
  stagger,
  svg,
} from "animejs";
import { useEffect, useRef, useState } from "react";
import { skyfenceApi } from "../api/client";
import type { HealthResponse, IntegrationsStatus, MetricsResponse } from "../types/simulation";
import "./LandingPage.css";

interface LandingPageProps {
  onLaunchControlRoom: () => void;
}

interface ZoneSpec {
  id: string;
  name: string;
  type: "protected" | "caution" | "holding";
  shape: string;
  bounds: string;
  rule: string;
  reasonCode: string;
  cx: number;
  cy: number;
  r?: number;
  rect?: { x: number; y: number; w: number; h: number };
}

const AIRSPACE_ZONES: ZoneSpec[] = [
  {
    id: "zone-runway-core",
    name: "Runway 36/18 Protected Corridor",
    type: "protected",
    shape: "3D Box",
    bounds: "X [-36, 36] · Y [-235, 235] · Z [0, 85] m",
    rule: "Immediate critical incident on entry; warning inside 30 m buffer.",
    reasonCode: "PROTECTED_ZONE_ENTRY",
    cx: 210,
    cy: 165,
    rect: { x: 175, y: 35, w: 70, h: 260 },
  },
  {
    id: "zone-atc-tower",
    name: "ATC Tower Control Buffer",
    type: "protected",
    shape: "3D Cylinder",
    bounds: "Center (125, 75) · Radius 48 m · Z [0, 95] m",
    rule: "Protects primary surveillance radar and observation deck line-of-sight.",
    reasonCode: "PROTECTED_ZONE_APPROACH",
    cx: 345,
    cy: 95,
    r: 44,
  },
  {
    id: "zone-terminal-apron",
    name: "Terminal & Apron Caution Sector",
    type: "caution",
    shape: "3D Box",
    bounds: "X [65, 190] · Y [-85, 65] · Z [0, 65] m",
    rule: "Flags ground-operations caution over stands and jetbridges.",
    reasonCode: "CAUTION_ZONE_ENTRY",
    cx: 355,
    cy: 190,
    rect: { x: 295, y: 148, w: 120, h: 86 },
  },
  {
    id: "zone-holding-sw",
    name: "Safe Holding Area (SW)",
    type: "holding",
    shape: "3D Cylinder",
    bounds: "Center (-150, -140) · Radius 42 m · Z [10, 80] m",
    rule: "Designated non-contact holding cylinder clear of active runway corridors.",
    reasonCode: "RECOMMENDED_HOLDING",
    cx: 85,
    cy: 255,
    r: 40,
  },
];

const PIPELINE_STAGES = [
  {
    step: "01",
    name: "Ground Truth",
    detail: "30 Hz NumPy ENU kinematics & bounds",
    tag: "Authoritative",
  },
  {
    step: "02",
    name: "Observation Model",
    detail: "Gaussian noise, dropouts & frame delay",
    tag: "Sensor Layer",
  },
  {
    step: "03",
    name: "6-DOF Kalman Filter",
    detail: "Joseph covariance & track smoothing",
    tag: "56.3% Gain",
  },
  {
    step: "04",
    name: "Geofence & Risk",
    detail: "3D rules + RandomForest 2nd opinion",
    tag: "0.990 F1",
  },
  {
    step: "05",
    name: "Incident & Audit",
    detail: "SQLite, Cyberwave alerts, Prune receipts",
    tag: "Ed25519",
  },
];

export function LandingPage({ onLaunchControlRoom }: LandingPageProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const scopeRef = useRef<ReturnType<typeof createScope> | null>(null);
  const heroLoopRef = useRef<ReturnType<typeof createTimeline> | null>(null);
  const [radarPaused, setRadarPaused] = useState(false);
  const [radarPhase, setRadarPhase] = useState<"approach" | "incursion" | "holding">("approach");
  const [selectedZoneId, setSelectedZoneId] = useState<string>("zone-runway-core");

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationsStatus | null>(null);
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);

  const [statDisplay, setStatDisplay] = useState({
    rawRmse: "3.76",
    kalmanRmse: "1.64",
    gainPct: "56.3",
    macroF1: "0.990",
  });
  const macroF1TargetRef = useRef<number>(0.99);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      skyfenceApi.getHealth(),
      skyfenceApi.getIntegrationsStatus(),
      skyfenceApi.getMetrics(),
    ]).then(([h, intg, met]) => {
      if (!active) return;
      if (h.status === "fulfilled") setHealth(h.value);
      if (intg.status === "fulfilled") setIntegrations(intg.value);
      if (met.status === "fulfilled") {
        setMetrics(met.value);
        if (met.value.classifier_evaluation?.macro_f1) {
          macroF1TargetRef.current = met.value.classifier_evaluation.macro_f1;
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!rootRef.current) {
      return;
    }

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    const scope = createScope({ root: rootRef }).add((self) => {
      if (reducedMotion) {
        return;
      }

      // Reset metric counters so scrolling into #metrics-band reveals a clean count-up
      setStatDisplay({
        rawRmse: "0.00",
        kalmanRmse: "0.00",
        gainPct: "0.0",
        macroF1: "0.000",
      });

      // 0. Global Header Scroll Progress Track
      if (rootRef.current) {
        animate(".nav-scroll-progress", {
          scaleX: [0, 1],
          ease: "linear",
          autoplay: onScroll({
            target: rootRef.current,
            enter: "top top",
            leave: "bottom bottom",
            sync: 0.72,
          }),
        });
      }

      // 1. Hero Entrance + Idle Scroll Arrow + Hero Depth Parallax on Scroll
      createTimeline({
        defaults: { ease: "outExpo", duration: 520 },
      })
        .add(".hero-enter", {
          opacity: [0, 1],
          translateY: [18, 0],
          delay: stagger(50),
        })
        .add(
          ".hero-radar-card",
          {
            opacity: [0, 1],
            scale: [0.97, 1],
            duration: 540,
          },
          "-=320",
        );

      animate(".hero-scroll-arrow", {
        translateY: [0, 5, 0],
        duration: 1600,
        loop: true,
        ease: "inOutSine",
      });

      createTimeline({
        autoplay: onScroll({
          target: ".hero-section",
          enter: "top top",
          leave: "top bottom",
          sync: 0.68,
        }),
      })
        .add(
          ".hero-copy",
          {
            translateY: [0, -24],
            opacity: [1, 0.35],
            ease: "linear",
          },
          0,
        )
        .add(
          ".hero-radar-stage",
          {
            translateY: [0, 28],
            scale: [1, 0.96],
            ease: "linear",
          },
          0,
        )
        .add(
          ".hero-scroll-cue",
          {
            translateY: [0, -14],
            opacity: [1, 0],
            ease: "linear",
          },
          0,
        );

      // 2. Hero Radar Motion-Path + Drawable Trajectory Loop
      const motionPath = svg.createMotionPath("#hero-flight-path");
      const [trailDrawable] = svg.createDrawable("#hero-flight-trail");

      const radarTl = createTimeline({
        loop: true,
        defaults: { ease: "inOutSine" },
      });

      radarTl
        .call(() => setRadarPhase("approach"), 0)
        .add(
          "#hero-drone",
          {
            ...motionPath,
            duration: 6400,
          },
          0,
        )
        .add(
          trailDrawable,
          {
            draw: ["0 0", "0 1"],
            duration: 6400,
          },
          0,
        )
        .call(() => setRadarPhase("incursion"), 2100)
        .add(
          "#hero-runway-alert",
          {
            opacity: [0.25, 0.9, 0.35],
            strokeWidth: [1.5, 3.2, 1.5],
            duration: 1800,
          },
          2100,
        )
        .call(() => setRadarPhase("holding"), 4300)
        .add(
          "#hero-holding-ring",
          {
            scale: [1, 1.12, 1],
            opacity: [0.55, 1, 0.55],
            duration: 1600,
          },
          4300,
        );

      heroLoopRef.current = radarTl;

      // 3. Pipeline Section Scroll Choreography (cards + SVG wires synced to scroll)
      const wires = svg.createDrawable(".pipeline-wire");
      createTimeline({
        autoplay: onScroll({
          target: "#pipeline-section",
          enter: "88% top",
          leave: "44% top",
          sync: 0.68,
        }),
      })
        .add("#pipeline-section .section-head", {
          translateY: [28, 0],
          opacity: [0, 1],
          duration: 360,
          ease: "outCubic",
        })
        .add(
          ".pipeline-card",
          {
            translateY: [34, 0],
            scale: [0.95, 1],
            opacity: [0, 1],
            duration: 420,
            delay: stagger(95),
            ease: "outCubic",
          },
          120,
        )
        .add(
          wires,
          {
            draw: ["0 0", "0 1"],
            duration: 420,
            delay: stagger(95),
            ease: "outCubic",
          },
          220,
        );

      animate(".pipeline-pulse", {
        translateX: [0, 22],
        opacity: [0.2, 1, 0.2],
        duration: 1800,
        delay: stagger(220),
        loop: true,
        ease: "inOutSine",
      });

      // 4. Verification Metrics Band (scroll-scrubbed bars + live RMSE counter)
      const counterState = {
        rawRmse: 0,
        kalmanRmse: 0,
        gainPct: 0,
        progress: 0,
      };
      createTimeline({
        autoplay: onScroll({
          target: "#metrics-band",
          enter: "92% top",
          leave: "58% top",
          sync: 0.68,
        }),
      })
        .add(
          ".metric-card",
          {
            translateY: [26, 0],
            opacity: [0, 1],
            duration: 420,
            delay: stagger(75),
            ease: "outCubic",
          },
          0,
        )
        .add(
          ".metric-bar-fill",
          {
            scaleX: [0, 1],
            duration: 520,
            delay: stagger(80),
            ease: "outCubic",
          },
          140,
        )
        .add(
          counterState,
          {
            rawRmse: 3.76,
            kalmanRmse: 1.64,
            gainPct: 56.3,
            progress: 1,
            duration: 600,
            ease: "outCubic",
            onUpdate: () => {
              const f1 = counterState.progress * macroF1TargetRef.current;
              setStatDisplay({
                rawRmse: counterState.rawRmse.toFixed(2),
                kalmanRmse: counterState.kalmanRmse.toFixed(2),
                gainPct: counterState.gainPct.toFixed(1),
                macroF1: f1.toFixed(3),
              });
            },
          },
          80,
        );

      // 5. Airspace Zones Scroll Reveal & SVG Blueprint Draw
      const zoneDrawables = svg.createDrawable(".zone-blueprint-draw");
      createTimeline({
        autoplay: onScroll({
          target: "#zones-section",
          enter: "90% top",
          leave: "44% top",
          sync: 0.68,
        }),
      })
        .add("#zones-section .section-head", {
          translateY: [26, 0],
          opacity: [0, 1],
          duration: 360,
          ease: "outCubic",
        })
        .add(
          ".zone-selector",
          {
            translateX: [-26, 0],
            opacity: [0, 1],
            duration: 400,
            delay: stagger(75),
            ease: "outCubic",
          },
          100,
        )
        .add(
          ".zone-detail-card",
          {
            translateX: [26, 0],
            scale: [0.97, 1],
            opacity: [0, 1],
            duration: 460,
            ease: "outCubic",
          },
          120,
        )
        .add(
          zoneDrawables,
          {
            draw: ["0 0", "0 1"],
            duration: 500,
            delay: stagger(80),
            ease: "outCubic",
          },
          220,
        );

      // 6. Integrations Cards & Top Trace Sweep on Scroll
      createTimeline({
        autoplay: onScroll({
          target: "#integrations-section",
          enter: "90% top",
          leave: "48% top",
          sync: 0.68,
        }),
      })
        .add("#integrations-section .section-head", {
          translateY: [26, 0],
          opacity: [0, 1],
          duration: 360,
          ease: "outCubic",
        })
        .add(
          ".lp-card",
          {
            translateY: [32, 0],
            scale: [0.96, 1],
            opacity: [0, 1],
            duration: 440,
            delay: stagger(95),
            ease: "outCubic",
          },
          100,
        )
        .add(
          ".lp-card__trace",
          {
            scaleX: [0, 1],
            duration: 420,
            delay: stagger(95),
            ease: "outCubic",
          },
          200,
        );

      // 7. Closing CTA Radar Ring Draw & Rise on Scroll
      const closingRings = svg.createDrawable(".closing-ring");
      createTimeline({
        autoplay: onScroll({
          target: ".closing-section",
          enter: "94% top",
          leave: "66% top",
          sync: 0.68,
        }),
      })
        .add(
          closingRings,
          {
            draw: ["0 0", "0 1"],
            duration: 550,
            delay: stagger(110),
            ease: "outCubic",
          },
          0,
        )
        .add(
          ".closing-box",
          {
            translateY: [28, 0],
            opacity: [0, 1],
            duration: 480,
            ease: "outCubic",
          },
          80,
        );

      self?.add("pulseZoneFocus", () => {
        animate("#zone-blueprint-active", {
          scale: [0.95, 1.04, 1],
          opacity: [0.45, 1],
          duration: 380,
          ease: "outBack",
        });
      });
    });

    scopeRef.current = scope;
    return () => {
      heroLoopRef.current = null;
      scopeRef.current = null;
      scope.revert();
    };
  }, []);

  const handleToggleRadar = () => {
    const tl = heroLoopRef.current;
    if (!tl) return;
    if (radarPaused) {
      tl.play();
      setRadarPaused(false);
    } else {
      tl.pause();
      setRadarPaused(true);
    }
  };

  const handleZoneSelect = (zoneId: string) => {
    setSelectedZoneId(zoneId);
    window.requestAnimationFrame(() => {
      scopeRef.current?.methods.pulseZoneFocus?.();
    });
  };

  const selectedZone =
    AIRSPACE_ZONES.find((z) => z.id === selectedZoneId) ?? AIRSPACE_ZONES[0];

  const evalReport = metrics?.classifier_evaluation;

  return (
    <div ref={rootRef} className="landing-root">
      {/* Sticky Top Navigation */}
      <header className="landing-nav">
        <div className="landing-wrap landing-nav__inner">
          <a href="#top" className="landing-brand">
            <span className="landing-brand__dot" aria-hidden="true" />
            <span>SKYFENCE</span>
            <span className="landing-version">v0.2.0</span>
          </a>

          <nav className="landing-links" aria-label="Primary sections">
            <a href="#pipeline-section">Pipeline</a>
            <a href="#zones-section">Airspace Zones</a>
            <a href="#integrations-section">Integrations</a>
            <a href="#metrics-band">Verification</a>
          </nav>

          <button
            type="button"
            className="lp-btn lp-btn--primary"
            onClick={onLaunchControlRoom}
          >
            Launch 3D Control Room
          </button>
        </div>
        <div className="nav-scroll-track" aria-hidden="true">
          <div className="nav-scroll-progress" />
        </div>
      </header>

      <main id="top">
        {/* HERO SECTION */}
        <section className="hero-section">
          <div className="landing-wrap hero-grid">
            <div className="hero-copy">
              <div className="hero-eyebrow hero-enter">
                <span>30 HZ AUTHORITATIVE PYTHON ENGINE</span>
                <span className="hero-dot">·</span>
                <span>6-DOF KALMAN</span>
                <span className="hero-dot">·</span>
                <span>PLAYGROUND TWIN</span>
              </div>

              <h1 className="hero-title hero-enter">
                Deterministic airspace safety for simulated drone operations.
              </h1>

              <p className="hero-lead hero-enter">
                Control a virtual drone over a 3D airport while Python enforces
                ground-truth kinematics, filters noisy observations with a 6-DOF
                Kalman estimator, flags protected-corridor entries, and captures
                verified Prune audit receipts.
              </p>

              <div className="hero-actions hero-enter">
                <button
                  type="button"
                  className="lp-btn lp-btn--primary lp-btn--lg"
                  onClick={onLaunchControlRoom}
                >
                  Launch 3D Control Room
                </button>
                <a href="#pipeline-section" className="lp-btn lp-btn--outline lp-btn--lg">
                  Inspect Architecture
                </a>
              </div>

              <div className="hero-facts hero-enter">
                <div className="fact-pill">
                  <span className="fact-key">BACKEND</span>
                  <strong className="fact-val">
                    {health ? `Live · ${health.sim_hz} Hz` : "30 Hz Fixed Step"}
                  </strong>
                </div>
                <div className="fact-pill">
                  <span className="fact-key">KALMAN GAIN</span>
                  <strong className="fact-val">56.3% Lower RMSE</strong>
                </div>
                <div className="fact-pill">
                  <span className="fact-key">AUDIT</span>
                  <strong className="fact-val">
                    {integrations?.prune.status === "connected"
                      ? "Prune Ed25519 Live"
                      : "Ed25519 Receipts"}
                  </strong>
                </div>
              </div>
            </div>

            {/* Hero Dealt Visual: Anime.js SVG Airspace Radar & Motion Path */}
            <div className="hero-radar-stage">
              <div className="hero-radar-card">
              <div className="radar-card__header">
                <div className="radar-status-group">
                  <span
                    className={`radar-phase-pill radar-phase-pill--${radarPhase}`}
                  >
                    {radarPhase === "approach"
                      ? "APPROACHING CORRIDOR"
                      : radarPhase === "incursion"
                        ? "PROTECTED_ZONE_ENTRY"
                        : "HOLDING · zone-holding-sw"}
                  </span>
                </div>
                <button
                  type="button"
                  className="lp-btn lp-btn--ghost lp-btn--xs"
                  onClick={handleToggleRadar}
                >
                  {radarPaused ? "Play Radar" : "Pause Radar"}
                </button>
              </div>

              <svg
                className="hero-radar-svg"
                viewBox="0 0 560 400"
                role="img"
                aria-label="Simulated airport airspace trajectory schematic"
              >
                <defs>
                  <pattern
                    id="enu-grid"
                    width="40"
                    height="40"
                    patternUnits="userSpaceOnUse"
                  >
                    <path
                      d="M 40 0 L 0 0 0 40"
                      fill="none"
                      stroke="rgba(148,163,184,0.09)"
                      strokeWidth="1"
                    />
                  </pattern>
                </defs>

                <rect width="560" height="400" fill="#070e19" rx="10" />
                <rect width="560" height="400" fill="url(#enu-grid)" rx="10" />

                {/* Runway 36/18 Corridor & Protected Box */}
                <rect
                  id="hero-runway-alert"
                  x="230"
                  y="34"
                  width="96"
                  height="332"
                  rx="4"
                  fill="rgba(244, 63, 94, 0.08)"
                  stroke="#f43f5e"
                  strokeWidth="1.5"
                  strokeDasharray="6 4"
                />
                <rect
                  x="262"
                  y="54"
                  width="32"
                  height="292"
                  fill="#182232"
                  stroke="rgba(226,232,240,0.35)"
                  strokeWidth="1"
                />
                <line
                  x1="278"
                  y1="66"
                  x2="278"
                  y2="334"
                  stroke="#e2e8f0"
                  strokeWidth="1.5"
                  strokeDasharray="12 10"
                />
                <text x="278" y="340" textAnchor="middle" className="svg-rwy-num">
                  36
                </text>
                <text x="278" y="75" textAnchor="middle" className="svg-rwy-num">
                  18
                </text>

                {/* ATC Tower Protected Cylinder */}
                <circle
                  cx="435"
                  cy="118"
                  r="48"
                  fill="rgba(244, 63, 94, 0.07)"
                  stroke="rgba(244, 63, 94, 0.65)"
                  strokeWidth="1.2"
                  strokeDasharray="4 4"
                />
                <circle cx="435" cy="118" r="6" fill="#94a3b8" />
                <text x="435" y="180" textAnchor="middle" className="svg-label">
                  ATC TOWER
                </text>

                {/* Terminal Caution Box */}
                <rect
                  x="388"
                  y="196"
                  width="112"
                  height="92"
                  rx="4"
                  fill="rgba(245, 158, 11, 0.07)"
                  stroke="rgba(245, 158, 11, 0.55)"
                  strokeWidth="1.2"
                />
                <text x="444" y="246" textAnchor="middle" className="svg-label">
                  APRON CAUTION
                </text>

                {/* SW Safe Holding Area */}
                <circle
                  id="hero-holding-ring"
                  cx="104"
                  cy="288"
                  r="46"
                  fill="rgba(16, 185, 129, 0.09)"
                  stroke="#10b981"
                  strokeWidth="1.5"
                  style={{ transformOrigin: "104px 288px" }}
                />
                <text x="104" y="348" textAnchor="middle" className="svg-label svg-label--safe">
                  SAFE HOLD (SW)
                </text>

                {/* Motion Path Guide + Drawable Cyan Trail */}
                <path
                  id="hero-flight-path"
                  d="M 110 315 C 165 265, 225 220, 278 188 C 326 158, 305 110, 240 132 C 185 150, 145 225, 104 288"
                  fill="none"
                  stroke="rgba(56, 189, 248, 0.16)"
                  strokeWidth="1.5"
                />
                <path
                  id="hero-flight-trail"
                  d="M 110 315 C 165 265, 225 220, 278 188 C 326 158, 305 110, 240 132 C 185 150, 145 225, 104 288"
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />

                {/* Animated Rogue Drone Group */}
                <g id="hero-drone">
                  <circle
                    r="16"
                    fill="rgba(56, 189, 248, 0.14)"
                    stroke="#38bdf8"
                    strokeWidth="1"
                  />
                  <line x1="-10" y1="-10" x2="10" y2="10" stroke="#e2e8f0" strokeWidth="2" />
                  <line x1="10" y1="-10" x2="-10" y2="10" stroke="#e2e8f0" strokeWidth="2" />
                  <circle cx="-10" cy="-10" r="3" fill="#f43f5e" />
                  <circle cx="10" cy="-10" r="3" fill="#22c55e" />
                  <circle cx="-10" cy="10" r="3" fill="#f43f5e" />
                  <circle cx="10" cy="10" r="3" fill="#22c55e" />
                  <polygon points="0,-7 4,4 -4,4" fill="#38bdf8" />
                </g>

                {/* ENU Axis Indicator */}
                <text x="20" y="382" className="svg-axis">
                  LOCAL ENU (m) · X EAST · Y NORTH · Z UP
                </text>
              </svg>

              <div className="radar-card__footer">
                <span>
                  Track: <code>rogue-01</code>
                </span>
                <span>
                  Twin: <code>dji/mini-4-pro</code>
                </span>
                <span>
                  Filter: <code>Kalman 6-DOF</code>
                </span>
              </div>
            </div>
            </div>
          </div>
          <a href="#pipeline-section" className="hero-scroll-cue">
            <span>SCROLL TO INSPECT ENGINE</span>
            <span className="hero-scroll-arrow" aria-hidden="true">
              ↓
            </span>
          </a>
        </section>

        {/* SECTION 2: 5-LAYER PIPELINE & ESTIMATION */}
        <section id="pipeline-section" className="lp-section lp-section--alt">
          <div className="landing-wrap">
            <div className="section-head">
              <span className="section-kicker">FIVE SEPARATE REPRESENTATIONS</span>
              <h2>Ground truth never leaks into state estimation.</h2>
              <p>
                Python computes exact kinematics, degrades them through a seeded
                sensor model, and feeds only noisy observations into the Kalman
                filter before geofence and risk checks run.
              </p>
            </div>

            <div className="pipeline-grid">
              {PIPELINE_STAGES.map((stage, idx) => (
                <div key={stage.step} className="pipeline-item">
                  <div className="pipeline-card">
                    <div className="pipeline-card__top">
                      <span className="pipeline-step">{stage.step}</span>
                      <span className="pipeline-tag">{stage.tag}</span>
                    </div>
                    <h3>{stage.name}</h3>
                    <p>{stage.detail}</p>
                  </div>

                  {idx < PIPELINE_STAGES.length - 1 && (
                    <div className="pipeline-connector" aria-hidden="true">
                      <svg viewBox="0 0 36 20" width="36" height="20">
                        <path
                          className="pipeline-wire"
                          d="M 2 10 L 32 10"
                          stroke="#38bdf8"
                          strokeWidth="2"
                          fill="none"
                        />
                        <circle
                          className="pipeline-pulse"
                          cx="4"
                          cy="10"
                          r="3"
                          fill="#38bdf8"
                        />
                      </svg>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Verified Evaluation Metrics Band */}
            <div id="metrics-band" className="metrics-band">
              <div className="metric-card">
                <span className="metric-card__label">RAW OBSERVATION RMSE</span>
                <strong className="metric-card__num">{statDisplay.rawRmse} m</strong>
                <div className="metric-bar-track">
                  <div className="metric-bar-fill metric-bar-fill--amber" style={{ width: "86%" }} />
                </div>
                <span className="metric-card__sub">
                  Under σ=2.2 m noise &amp; 12% dropout
                </span>
              </div>

              <div className="metric-card">
                <span className="metric-card__label">KALMAN ESTIMATION RMSE</span>
                <strong className="metric-card__num metric-card__num--sky">
                  {statDisplay.kalmanRmse} m
                </strong>
                <div className="metric-bar-track">
                  <div className="metric-bar-fill metric-bar-fill--sky" style={{ width: "38%" }} />
                </div>
                <span className="metric-card__sub">
                  {statDisplay.gainPct}% error reduction over raw observations
                </span>
              </div>

              <div className="metric-card">
                <span className="metric-card__label">CLASSIFIER MACRO-F1</span>
                <strong className="metric-card__num metric-card__num--emerald">
                  {statDisplay.macroF1}
                </strong>
                <div className="metric-bar-track">
                  <div className="metric-bar-fill metric-bar-fill--emerald" style={{ width: "99%" }} />
                </div>
                <span className="metric-card__sub">
                  Evaluated on {evalReport?.test_samples ?? 232} unseen scenario rows
                </span>
              </div>

              <div className="metric-card">
                <span className="metric-card__label">ROUTINE FALSE POSITIVES</span>
                <strong className="metric-card__num metric-card__num--emerald">
                  {evalReport
                    ? `${(evalReport.routine_false_positive_rate * 100).toFixed(2)}%`
                    : "0.00%"}
                </strong>
                <div className="metric-bar-track">
                  <div className="metric-bar-fill metric-bar-fill--emerald" style={{ width: "4%" }} />
                </div>
                <span className="metric-card__sub">
                  Scenario-level seed splits prevent leakage
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 3: AIRSPACE ZONES & INCIDENT RESPONSE */}
        <section id="zones-section" className="lp-section">
          <div className="landing-wrap">
            <div className="section-head">
              <span className="section-kicker">EXPLAINABLE GEOFENCE &amp; RESPONSE</span>
              <h2>Inspect every protected volume and non-contact action.</h2>
              <p>
                Select an airport volume to inspect its exact ENU geometry,
                deterministic trigger rule, and operator workflow.
              </p>
            </div>

            <div className="zones-layout">
              <div className="zones-list" role="tablist" aria-label="Airspace zones">
                {AIRSPACE_ZONES.map((zone) => {
                  const active = zone.id === selectedZone.id;
                  return (
                    <button
                      key={zone.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`zone-selector ${active ? "is-active" : ""}`}
                      onClick={() => handleZoneSelect(zone.id)}
                    >
                      <div className="zone-selector__head">
                        <strong>{zone.name}</strong>
                        <span className={`zone-badge zone-badge--${zone.type}`}>
                          {zone.type.toUpperCase()}
                        </span>
                      </div>
                      <div className="zone-selector__bounds">{zone.bounds}</div>
                    </button>
                  );
                })}
              </div>

              <div className="zone-detail-card">
                <svg
                  className="zone-blueprint-svg"
                  viewBox="0 0 460 320"
                  role="img"
                  aria-label="Selected airspace zone diagram"
                >
                  <rect width="460" height="320" fill="#070e19" rx="8" />
                  <rect
                    x="194"
                    y="45"
                    width="32"
                    height="240"
                    fill="#162030"
                    stroke="rgba(226,232,240,0.2)"
                  />
                  <line
                    x1="210"
                    y1="56"
                    x2="210"
                    y2="274"
                    stroke="rgba(226,232,240,0.45)"
                    strokeWidth="1.4"
                    strokeDasharray="10 8"
                  />
                  <path
                    className="zone-blueprint-draw"
                    d="M 194 45 H 226 V 285 H 194 Z"
                    fill="none"
                    stroke="rgba(226,232,240,0.55)"
                    strokeWidth="1.2"
                  />
                  <path
                    className="zone-blueprint-draw"
                    d="M 22 24 H 438 V 296 H 22 Z"
                    fill="none"
                    stroke="rgba(56,189,248,0.22)"
                    strokeWidth="1"
                  />

                  {AIRSPACE_ZONES.map((z) => {
                    const isSelected = z.id === selectedZone.id;
                    const color =
                      z.type === "protected"
                        ? "#f43f5e"
                        : z.type === "caution"
                          ? "#f59e0b"
                          : "#10b981";
                    const commonProps = {
                      id: isSelected ? "zone-blueprint-active" : undefined,
                      fill: isSelected ? `${color}30` : `${color}10`,
                      stroke: color,
                      strokeWidth: isSelected ? 2.4 : 1,
                      strokeDasharray: z.type === "holding" ? undefined : "5 4",
                      style: { transformOrigin: `${z.cx}px ${z.cy}px` },
                    };

                    return z.rect ? (
                      <rect
                        key={z.id}
                        x={z.rect.x}
                        y={z.rect.y}
                        width={z.rect.w}
                        height={z.rect.h}
                        rx="4"
                        {...commonProps}
                      />
                    ) : (
                      <circle
                        key={z.id}
                        cx={z.cx}
                        cy={z.cy}
                        r={z.r}
                        {...commonProps}
                      />
                    );
                  })}
                </svg>

                <div className="zone-spec-panel">
                  <div className="zone-spec-panel__head">
                    <code>{selectedZone.id}</code>
                    <span className="reason-chip-lp">{selectedZone.reasonCode}</span>
                  </div>
                  <h3>{selectedZone.name}</h3>
                  <p>{selectedZone.rule}</p>
                  <div className="zone-spec-meta">
                    <span>
                      Geometry: <strong>{selectedZone.shape}</strong>
                    </span>
                    <span>
                      Response: <strong>Non-contact holding / operator review</strong>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 4: INTEGRATIONS & VERIFICATION */}
        <section id="integrations-section" className="lp-section lp-section--alt">
          <div className="landing-wrap">
            <div className="section-head">
              <span className="section-kicker">SPONSOR PLATFORM ADAPTERS</span>
              <h2>Isolated adapters with graceful local fallbacks.</h2>
              <p>
                External services never block the 30 Hz kinematic loop or
                replace deterministic geofence decisions.
              </p>
            </div>

            <div className="integrations-grid">
              <article className="lp-card">
                <span className="lp-card__trace" aria-hidden="true" />
                <div className="lp-card__head">
                  <span className="lp-card__tag">Cyberwave v0.7.6</span>
                  <span className="lp-status">
                    {integrations?.cyberwave.status === "connected"
                      ? "Connected · Playground"
                      : "Playground Guarded"}
                  </span>
                </div>
                <h3>Digital Twin Synchronization</h3>
                <p>
                  Mirrors authoritative drone pose at 2 Hz using a single-slot
                  coalescer and syncs idempotent simulation alerts to{" "}
                  <code>dji/mini-4-pro</code> without triggering billable cloud
                  backends.
                </p>
              </article>

              <article className="lp-card">
                <span className="lp-card__trace" aria-hidden="true" />
                <div className="lp-card__head">
                  <span className="lp-card__tag">Adaption v0.21.0</span>
                  <span className="lp-status">Schema Validated</span>
                </div>
                <h3>Synthetic Dataset &amp; Risk Model</h3>
                <p>
                  Validates synthetic scenarios against strict bounds and label
                  consistency rules, deduplicates rows, and trains an auxiliary{" "}
                  <code>RandomForestClassifier</code> split strictly by scenario
                  seed.
                </p>
              </article>

              <article className="lp-card">
                <span className="lp-card__trace" aria-hidden="true" />
                <div className="lp-card__head">
                  <span className="lp-card__tag">Prune SDK v0.3.6</span>
                  <span className="lp-status">
                    {integrations?.prune.status === "connected"
                      ? `Verified (${integrations.prune.verified_receipt_count})`
                      : "Ed25519 Verified"}
                  </span>
                </div>
                <h3>Governed AI Incident Explanations</h3>
                <p>
                  Routes bounded incident metrics through{" "}
                  <code>prune.Gemini</code> (<code>gemini-3.5-flash-lite</code>)
                  and verifies Ed25519 cryptographic receipts persisted to
                  SQLite.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* CLOSING CTA */}
        <section className="closing-section">
          <svg
            className="closing-radar-bg"
            viewBox="0 0 560 240"
            aria-hidden="true"
          >
            <path
              className="closing-ring"
              d="M 80 220 A 200 200 0 0 1 480 220"
              fill="none"
              stroke="rgba(56, 189, 248, 0.28)"
              strokeWidth="1.2"
            />
            <path
              className="closing-ring"
              d="M 140 220 A 140 140 0 0 1 420 220"
              fill="none"
              stroke="rgba(16, 185, 129, 0.28)"
              strokeWidth="1.2"
              strokeDasharray="6 6"
            />
          </svg>
          <div className="landing-wrap closing-box">
            <h2>Fly the virtual rogue drone and watch the stack respond.</h2>
            <p>
              Use WASD and Q/E in the live 3D airport scene, inject observation
              noise and dropouts, cross Runway 36, and review verified incident
              records in real time.
            </p>
            <div className="closing-actions">
              <button
                type="button"
                className="lp-btn lp-btn--primary lp-btn--lg"
                onClick={onLaunchControlRoom}
              >
                Launch 3D Control Room
              </button>
              <a
                href="https://github.com/ScottHallchico/Sky-fence"
                target="_blank"
                rel="noreferrer"
                className="lp-btn lp-btn--outline lp-btn--lg"
              >
                View GitHub Repository
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-wrap landing-footer__inner">
          <span>
            SkyFence v0.2.0 · Software-only civilian airspace safety simulation
          </span>
          <span>
            Local ENU Coordinates · Non-contact operator-supervised responses only
          </span>
        </div>
      </footer>
    </div>
  );
}
