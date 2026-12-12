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
import { BlueDotFieldCanvas } from "../components/BlueDotFieldCanvas";
import type {
  HealthResponse,
  IntegrationsStatus,
  MetricsResponse,
} from "../types/simulation";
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
    capability: "enforce deterministic kinematics",
    name: "Ground Truth",
    detail: "30 Hz NumPy ENU kinematics & bounds",
    tag: "Authoritative",
  },
  {
    step: "02",
    capability: "model noisy radar & dropouts",
    name: "Observation Model",
    detail: "Gaussian noise, dropouts & frame delay",
    tag: "Sensor Layer",
  },
  {
    step: "03",
    capability: "recover tracks via 6-DOF Kalman",
    name: "6-DOF Kalman Filter",
    detail: "Joseph covariance & track smoothing",
    tag: "56.3% Gain",
  },
  {
    step: "04",
    capability: "score risk without data leakage",
    name: "Geofence & Risk",
    detail: "3D rules + RandomForest 2nd opinion",
    tag: "0.990 F1",
  },
  {
    step: "05",
    capability: "verify Ed25519 audit receipts",
    name: "Incident & Audit",
    detail: "SQLite, Cyberwave alerts, Prune receipts",
    tag: "Ed25519",
  },
];

function DotGrid3x3({ className }: { className?: string }) {
  return (
    <span className={`dot-grid-3x3 ${className ?? ""}`} aria-hidden="true">
      <span />
      <span />
      <span />
      <span />
      <span />
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}

export function LandingPage({ onLaunchControlRoom }: LandingPageProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const scopeRef = useRef<ReturnType<typeof createScope> | null>(null);
  const heroLoopRef = useRef<ReturnType<typeof createTimeline> | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [radarPaused, setRadarPaused] = useState(false);
  const [radarPhase, setRadarPhase] = useState<"approach" | "incursion" | "holding">("approach");
  const [activeStageIdx, setActiveStageIdx] = useState<number>(2);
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

      // 0. Floating Header Scroll Progress Track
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
          target: ".boon-hero",
          enter: "top top",
          leave: "top bottom",
          sync: 0.68,
        }),
      })
        .add(
          ".hero-copy",
          {
            translateY: [0, -26],
            opacity: [1, 0.35],
            ease: "linear",
          },
          0,
        )
        .add(
          ".hero-radar-stage",
          {
            translateY: [0, 32],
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

      // 3. Narrative Section Statement + Opposite Parallax Callout Boxes
      createTimeline({
        autoplay: onScroll({
          target: "#narrative-section",
          enter: "92% top",
          leave: "20% bottom",
          sync: 0.68,
        }),
      })
        .add(
          ".narrative-statement",
          {
            opacity: [0.25, 1, 0.85],
            translateY: [28, 0, -18],
            ease: "linear",
          },
          0,
        )
        .add(
          ".boon-callout--tr",
          {
            translateY: [38, -28],
            opacity: [0.1, 1],
            ease: "linear",
          },
          0,
        )
        .add(
          ".boon-callout--bl",
          {
            translateY: [54, -22],
            opacity: [0.1, 1],
            ease: "linear",
          },
          0,
        );

      // 4. Capabilities Stem + 5-Stage Pipeline Cascade & SVG Wires
      const wires = svg.createDrawable(".pipeline-wire");
      createTimeline({
        autoplay: onScroll({
          target: "#pipeline-section",
          enter: "90% top",
          leave: "48% top",
          sync: 0.68,
        }),
      })
        .add(
          ".cap-stem-left",
          {
            translateY: [26, 0],
            opacity: [0, 1],
            duration: 360,
            ease: "outCubic",
          },
          0,
        )
        .add(
          ".cap-item",
          {
            translateX: [24, 0],
            opacity: [0, 1],
            duration: 360,
            delay: stagger(65),
            ease: "outCubic",
          },
          60,
        )
        .add(
          ".pipeline-card",
          {
            translateY: [34, 0],
            scale: [0.95, 1],
            opacity: [0, 1],
            duration: 420,
            delay: stagger(90),
            ease: "outCubic",
          },
          180,
        )
        .add(
          wires,
          {
            draw: ["0 0", "0 1"],
            duration: 420,
            delay: stagger(90),
            ease: "outCubic",
          },
          260,
        );

      animate(".pipeline-pulse", {
        translateX: [0, 22],
        opacity: [0.2, 1, 0.2],
        duration: 1800,
        delay: stagger(220),
        loop: true,
        ease: "inOutSine",
      });

      // 5. Difference Architecture Cards + Dotted Emblems
      const diffEmblemLines = svg.createDrawable(".diff-emblem-draw");
      createTimeline({
        autoplay: onScroll({
          target: "#architecture-section",
          enter: "90% top",
          leave: "46% top",
          sync: 0.68,
        }),
      })
        .add(
          ".difference-header",
          {
            translateY: [24, 0],
            opacity: [0, 1],
            duration: 360,
            ease: "outCubic",
          },
          0,
        )
        .add(
          ".diff-card",
          {
            translateY: [34, 0],
            scale: [0.96, 1],
            opacity: [0, 1],
            duration: 440,
            delay: stagger(95),
            ease: "outCubic",
          },
          90,
        )
        .add(
          diffEmblemLines,
          {
            draw: ["0 0", "0 1"],
            rotate: [-18, 0],
            duration: 480,
            delay: stagger(80),
            ease: "outCubic",
          },
          160,
        );

      // 6. Verification Metrics Band (scroll-scrubbed bars + live RMSE counter)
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
          leave: "60% top",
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

      // 7. Monumental Display Statement Band
      createTimeline({
        autoplay: onScroll({
          target: "#statement-section",
          enter: "90% top",
          leave: "48% top",
          sync: 0.68,
        }),
      }).add(".statement-line", {
        translateY: [42, 0],
        opacity: [0.15, 1],
        duration: 480,
        delay: stagger(110),
        ease: "outCubic",
      });

      // 8. Airspace Zones Scroll Reveal & SVG Blueprint Draw
      const zoneDrawables = svg.createDrawable(".zone-blueprint-draw");
      createTimeline({
        autoplay: onScroll({
          target: "#zones-section",
          enter: "90% top",
          leave: "48% top",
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

      // 9. Integrations Cards & Top Trace Sweep on Scroll
      createTimeline({
        autoplay: onScroll({
          target: "#integrations-section",
          enter: "90% top",
          leave: "52% top",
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

      // 10. Closing CTA Radar Ring Draw & Rise on Scroll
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
      <BlueDotFieldCanvas />

      {/* Centered Floating Glass Navigation Pill */}
      <header className="boon-header">
        <div className="boon-header__bar">
          <a href="#top" className="boon-brand">
            <span className="boon-brand__mark">
              <span className="boon-brand__pulse" aria-hidden="true" />
              SKYFENCE
            </span>
            <span className="boon-brand__ver">v0.2.0</span>
          </a>

          <div className="boon-header__actions">
            <button
              type="button"
              className="boon-menu-btn"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <span>{menuOpen ? "CLOSE" : "MENU"}</span>
              <DotGrid3x3 />
            </button>

            <button
              type="button"
              className="lp-btn lp-btn--primary lp-btn--sm"
              onClick={onLaunchControlRoom}
            >
              Control Room →
            </button>
          </div>

          <div className="nav-scroll-track" aria-hidden="true">
            <div className="nav-scroll-progress" />
          </div>
        </div>

        {menuOpen && (
          <nav className="boon-drawer" aria-label="Landing sections">
            <a href="#narrative-section" onClick={() => setMenuOpen(false)}>
              01 · Doctrine
            </a>
            <a href="#pipeline-section" onClick={() => setMenuOpen(false)}>
              02 · 5-Layer Stack
            </a>
            <a href="#architecture-section" onClick={() => setMenuOpen(false)}>
              03 · Metrics &amp; Kalman
            </a>
            <a href="#zones-section" onClick={() => setMenuOpen(false)}>
              04 · Airspace Zones
            </a>
            <a href="#integrations-section" onClick={() => setMenuOpen(false)}>
              05 · Integrations
            </a>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onLaunchControlRoom();
              }}
            >
              → Launch 3D Simulator
            </button>
          </nav>
        )}
      </header>

      <main id="top">
        {/* SECTION 1: HERO */}
        <section className="boon-hero">
          <div className="landing-wrap hero-grid">
            <div className="hero-copy">
              <div className="hero-eyebrow hero-enter">
                <span>30 HZ PYTHON ENU ENGINE</span>
                <span className="hero-dot">·</span>
                <span>6-DOF KALMAN</span>
                <span className="hero-dot">·</span>
                <span>PRUNE ED25519</span>
              </div>

              <h1 className="hero-display-title hero-enter">
                Own the
                <span>Airspace.</span>
              </h1>

              <p className="hero-lead hero-enter">
                Fly a rogue drone over a deterministic 3D airport while Python
                isolates ground truth from noisy radar observations, estimates
                position with a 6-DOF Kalman filter, enforces geofence corridors,
                and seals cryptographically verified audit receipts.
              </p>

              <div className="hero-actions hero-enter">
                <button
                  type="button"
                  className="lp-btn lp-btn--primary lp-btn--lg"
                  onClick={onLaunchControlRoom}
                >
                  Launch 3D Control Room →
                </button>
                <a href="#pipeline-section" className="lp-btn lp-btn--outline lp-btn--lg">
                  Explore Capabilities
                </a>
              </div>

              <div className="hero-facts hero-enter">
                <div className="fact-pill">
                  <span className="fact-key">ENGINE TICK</span>
                  <strong className="fact-val">
                    {health ? `Live · ${health.sim_hz} Hz` : "30 Hz Authoritative"}
                  </strong>
                </div>
                <div className="fact-pill">
                  <span className="fact-key">KALMAN GAIN</span>
                  <strong className="fact-val">56.3% Lower RMSE</strong>
                </div>
                <div className="fact-pill">
                  <span className="fact-key">AUDIT LEDGER</span>
                  <strong className="fact-val">
                    {integrations?.prune.status === "connected"
                      ? "Prune Ed25519 Live"
                      : "Ed25519 Receipts"}
                  </strong>
                </div>
              </div>
            </div>

            <div className="hero-radar-stage">
              <div className="hero-radar-card">
                <div className="radar-card__header">
                  <span className={`radar-phase-pill radar-phase-pill--${radarPhase}`}>
                    {radarPhase === "approach"
                      ? "APPROACHING CORRIDOR"
                      : radarPhase === "incursion"
                        ? "PROTECTED_ZONE_ENTRY"
                        : "HOLDING · zone-holding-sw"}
                  </span>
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
                        stroke="rgba(56,189,248,0.08)"
                        strokeWidth="1"
                      />
                    </pattern>
                  </defs>

                  <rect width="560" height="400" fill="#040a14" rx="10" />
                  <rect width="560" height="400" fill="url(#enu-grid)" rx="10" />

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
                    fill="#111d2f"
                    stroke="rgba(125,211,252,0.28)"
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

                  <path
                    id="hero-flight-path"
                    d="M 110 315 C 165 265, 225 220, 278 188 C 326 158, 305 110, 240 132 C 185 150, 145 225, 104 288"
                    fill="none"
                    stroke="rgba(56, 189, 248, 0.18)"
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

                  <g id="hero-drone">
                    <circle
                      r="16"
                      fill="rgba(56, 189, 248, 0.16)"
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

          <a href="#narrative-section" className="hero-scroll-cue">
            <span>SCROLL TO EXPLORE</span>
            <span className="hero-scroll-arrow" aria-hidden="true">
              ↓
            </span>
          </a>
        </section>

        {/* SECTION 2: NARRATIVE STATEMENT & PARALLAX CALLOUTS */}
        <section id="narrative-section" className="boon-narrative">
          <div className="landing-wrap narrative-stage">
            <div className="boon-callout boon-callout--tr">
              <span className="boon-callout__tag">AUTHORITATIVE ENU ENGINE</span>
              <p>
                Browser frame drops never distort physics. Python owns every
                kinematic step at 30 Hz and broadcasts immutable snapshots.
              </p>
            </div>

            <h2 className="narrative-statement">
              Track continuously and separate sensor noise from truth.{" "}
              <span>Own every protected corridor.</span>
            </h2>

            <div className="boon-callout boon-callout--bl">
              <span className="boon-callout__tag">BAYESIAN OBSERVATION FILTER</span>
              <p>
                Degraded observations with Gaussian noise and 12% dropout test
                state recovery long before a runway breach completes.
              </p>
            </div>
          </div>
        </section>

        {/* SECTION 3: INTERACTIVE CAPABILITIES & 5-STAGE PIPELINE */}
        <section id="pipeline-section" className="boon-capabilities">
          <div className="landing-wrap">
            <div className="cap-stem-grid">
              <div className="cap-stem-left">
                <span className="section-kicker">WHAT SKYFENCE DOES</span>
                <p className="cap-stem-copy">
                  Our decoupled airspace safety architecture pairs physical ENU
                  bounds with Bayesian estimation to
                </p>
                <a href="#zones-section" className="lp-btn lp-btn--outline">
                  Inspect Protected Volumes →
                </a>
              </div>

              <div className="cap-list" role="tablist" aria-label="Pipeline capabilities">
                {PIPELINE_STAGES.map((stage, idx) => (
                  <button
                    key={stage.step}
                    type="button"
                    role="tab"
                    aria-selected={activeStageIdx === idx}
                    className={`cap-item ${activeStageIdx === idx ? "is-active" : ""}`}
                    onClick={() => setActiveStageIdx(idx)}
                  >
                    <span className="cap-item__index">{stage.step}</span>
                    <span>{stage.capability}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="pipeline-grid">
              {PIPELINE_STAGES.map((stage, idx) => (
                <div key={stage.step} className="pipeline-item">
                  <div
                    className={`pipeline-card ${
                      activeStageIdx === idx ? "is-highlighted" : ""
                    }`}
                  >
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
                          fill="#7dd3fc"
                        />
                      </svg>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* SECTION 4: THE SKYFENCE ARCHITECTURE (GLASS CARDS + METRICS) */}
        <section id="architecture-section" className="boon-difference">
          <div className="landing-wrap">
            <div className="difference-header">
              <span className="section-kicker">THE SKYFENCE DIFFERENCE</span>
              <h2>Built for operator clarity, not opaque black-box alerts.</h2>
            </div>

            <div className="diff-grid">
              <article className="diff-card">
                <svg className="diff-emblem" viewBox="0 0 72 72" aria-hidden="true">
                  <circle
                    className="diff-emblem-draw"
                    cx="36"
                    cy="36"
                    r="28"
                    fill="none"
                    stroke="rgba(56, 189, 248, 0.38)"
                    strokeWidth="1.3"
                  />
                  <circle
                    className="diff-emblem-draw"
                    cx="36"
                    cy="42"
                    r="16"
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="1.5"
                  />
                  <circle cx="36" cy="42" r="4" fill="#7dd3fc" />
                </svg>
                <h3>Strict Truth Isolation</h3>
                <p>
                  The React Three Fiber viewport never computes authoritative
                  position. Python streams verified states over WebSockets so the
                  filter never peeks at hidden kinematics.
                </p>
              </article>

              <article className="diff-card">
                <svg className="diff-emblem" viewBox="0 0 72 72" aria-hidden="true">
                  <circle
                    className="diff-emblem-draw"
                    cx="36"
                    cy="36"
                    r="26"
                    fill="none"
                    stroke="rgba(125, 211, 252, 0.45)"
                    strokeWidth="1.2"
                  />
                  <circle
                    className="diff-emblem-draw"
                    cx="36"
                    cy="36"
                    r="14"
                    fill="none"
                    stroke="#7dd3fc"
                    strokeWidth="1.8"
                  />
                  <path
                    className="diff-emblem-draw"
                    d="M 36 6 V 18 M 36 54 V 66 M 6 36 H 18 M 54 36 H 66"
                    stroke="#38bdf8"
                    strokeWidth="1.4"
                  />
                </svg>
                <h3>6-DOF Bayesian Continuity</h3>
                <p>
                  A Joseph-stabilized Constant-Velocity Kalman estimator smooths
                  velocity and 3D coordinates across measurement dropouts,
                  reducing error RMSE by 56.3%.
                </p>
              </article>

              <article className="diff-card">
                <svg className="diff-emblem" viewBox="0 0 72 72" aria-hidden="true">
                  <ellipse
                    className="diff-emblem-draw"
                    cx="36"
                    cy="36"
                    rx="28"
                    ry="16"
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="1.4"
                  />
                  <ellipse
                    className="diff-emblem-draw"
                    cx="36"
                    cy="36"
                    rx="16"
                    ry="28"
                    fill="none"
                    stroke="rgba(16, 185, 129, 0.7)"
                    strokeWidth="1.4"
                  />
                  <circle cx="36" cy="36" r="3.5" fill="#10b981" />
                </svg>
                <h3>Non-Contact Verified Audit</h3>
                <p>
                  Explicit 3D geofence rules decide protected-corridor responses
                  while Adaption-validated RandomForest risk scoring and Prune
                  Ed25519 receipts preserve an immutable record.
                </p>
              </article>
            </div>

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

        {/* SECTION 5: MONUMENTAL DISPLAY STATEMENT */}
        <section id="statement-section" className="boon-statement">
          <div className="landing-wrap">
            <h2 className="statement-display">
              <span className="statement-line">An airspace is only safe</span>
              <span className="statement-line statement-accent">when every layer is proven</span>
              <span className="statement-line">before first contact.</span>
            </h2>
          </div>
        </section>

        {/* SECTION 6: AIRSPACE ZONES & SPONSORS */}
        <section id="zones-section" className="lp-section lp-section--glass">
          <div className="landing-wrap">
            <div className="section-head">
              <span className="section-kicker">EXPLAINABLE GEOFENCE &amp; RESPONSE</span>
              <h2>Inspect every protected volume and non-contact rule.</h2>
              <p>
                Select an airport sector to inspect exact Local ENU coordinates,
                reason codes, and supervised holding actions.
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
                  <rect width="460" height="320" fill="#040a14" rx="8" />
                  <rect
                    x="194"
                    y="45"
                    width="32"
                    height="240"
                    fill="#111d2f"
                    stroke="rgba(125,211,252,0.2)"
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
                    stroke="rgba(125,211,252,0.48)"
                    strokeWidth="1.2"
                  />
                  <path
                    className="zone-blueprint-draw"
                    d="M 22 24 H 438 V 296 H 22 Z"
                    fill="none"
                    stroke="rgba(56,189,248,0.24)"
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

        <section id="integrations-section" className="lp-section">
          <div className="landing-wrap">
            <div className="section-head">
              <span className="section-kicker">SPONSOR PLATFORM ADAPTERS</span>
              <h2>Isolated adapters with graceful local fallbacks.</h2>
              <p>
                External telemetry twins, synthetic risk validators, and receipt
                verifiers run strictly outside the 30 Hz kinematic loop.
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

        {/* SECTION 7: PANORAMIC LAUNCH BAND */}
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
              stroke="rgba(56, 189, 248, 0.32)"
              strokeWidth="1.2"
            />
            <path
              className="closing-ring"
              d="M 140 220 A 140 140 0 0 1 420 220"
              fill="none"
              stroke="rgba(125, 211, 252, 0.28)"
              strokeWidth="1.2"
            />
          </svg>
          <div className="landing-wrap closing-box">
            <span className="section-kicker">LIVE 3D AIRPORT SIMULATOR</span>
            <h2>Step into the 3D Control Room.</h2>
            <p>
              Fly with WASD + Q/E over Runway 36, inject observation noise and
              dropouts, trigger deterministic incidents, and inspect Ed25519
              verified explanations live.
            </p>
            <div className="closing-actions">
              <button
                type="button"
                className="lp-btn lp-btn--primary lp-btn--lg"
                onClick={onLaunchControlRoom}
              >
                Launch 3D Control Room →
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

      {/* Corner-Dot Architectural Bento Footer */}
      <footer className="boon-footer">
        <div className="landing-wrap">
          <div className="boon-footer__frame">
            <DotGrid3x3 className="footer-corner footer-corner--tl" />
            <DotGrid3x3 className="footer-corner footer-corner--tr" />
            <DotGrid3x3 className="footer-corner footer-corner--bl" />
            <DotGrid3x3 className="footer-corner footer-corner--br" />

            <div className="boon-footer__bento">
              <div className="footer-cell footer-nav-cell">
                <a href="#narrative-section" className="footer-nav-link">
                  01 · Airspace Doctrine
                </a>
                <a href="#pipeline-section" className="footer-nav-link">
                  02 · 5-Layer Pipeline
                </a>
                <a href="#architecture-section" className="footer-nav-link">
                  03 · Verification Metrics
                </a>
                <a href="#zones-section" className="footer-nav-link">
                  04 · Geofence Volumes
                </a>
                <a href="#integrations-section" className="footer-nav-link">
                  05 · Platform Adapters
                </a>
              </div>

              <div className="footer-center-col">
                <div className="footer-cell footer-cta-cell">
                  <button
                    type="button"
                    className="footer-cta-btn"
                    onClick={onLaunchControlRoom}
                  >
                    → LAUNCH 3D CONTROL ROOM
                  </button>
                </div>

                <div className="footer-cell footer-meta-split">
                  <a
                    href="https://github.com/ScottHallchico/Sky-fence"
                    target="_blank"
                    rel="noreferrer"
                    className="footer-meta-item"
                  >
                    GitHub Repository
                  </a>
                  <a href="#top" className="footer-meta-item">
                    30 Hz ENU Telemetry ↑
                  </a>
                </div>
              </div>

              <div className="footer-cell footer-brand-cell">
                <div className="footer-wordmark">SKYFENCE</div>
                <p>
                  Civilian Airspace Safety &amp; Incident-Response Digital Twin
                  Simulation (v0.2.0)
                </p>
              </div>
            </div>

            <div className="footer-subbar">
              <span>Local ENU Coordinates · Authoritative Python State</span>
              <span>Non-contact operator-supervised responses only</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
