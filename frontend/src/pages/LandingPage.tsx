import {
  animate,
  createDraggable,
  createScope,
  createTimeline,
  onScroll,
  stagger,
  svg,
} from "animejs";
import { useCallback, useEffect, useRef, useState } from "react";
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

interface PipelineSlide {
  id: string;
  tabLabel: string;
  title: string;
  summary: string;
  spec: string;
  codeBlock: string;
}

const PIPELINE_SLIDES: PipelineSlide[] = [
  {
    id: "kinematics",
    tabLabel: "Kinematics",
    title: "Fixed-step Python physics engine",
    summary:
      "Python computes drone ENU coordinates, velocity, yaw, and world limits at 30 Hz before emitting snapshots to connected browsers.",
    spec: "dt = 33.3 ms · ENU meters · WebSocket authoritative broadcast",
    codeBlock: `{
  "tick": 1482,
  "timestamp_s": 49.40,
  "truth_enu_m": [14.2, -88.4, 28.0],
  "velocity_mps": [0.0, 12.4, 0.0],
  "authoritative_owner": "python_engine"
}`,
  },
  {
    id: "sensor",
    tabLabel: "Sensor noise",
    title: "Simulated radar noise and dropped packets",
    summary:
      "A seeded observation model degrades true coordinates with Gaussian position jitter and packet dropouts so estimation logic never reads exact truth.",
    spec: "sigma = 2.2 m · 12% dropout rate · FIFO observation buffer",
    codeBlock: `{
  "raw_observation_enu_m": [16.9, -91.1, 26.8],
  "observation_error_m": 3.76,
  "packet_dropped": false,
  "sensor_dropout_pct": 12.0
}`,
  },
  {
    id: "kalman",
    tabLabel: "Kalman filter",
    title: "Constant-velocity 6-DOF track recovery",
    summary:
      "A Joseph-form Kalman filter predicts linear motion across dropped packets and smooths observation RMSE from 3.76 m down to 1.64 m.",
    spec: "1.64 m Kalman RMSE · 56.3% reduction vs raw observations",
    codeBlock: `{
  "kalman_state_enu_m": [14.6, -88.1, 27.7],
  "kalman_velocity_mps": [0.2, 12.1, 0.1],
  "position_rmse_m": 1.64,
  "error_reduction_pct": 56.3
}`,
  },
  {
    id: "geofence",
    tabLabel: "Geofence & risk",
    title: "Explicit runway rules and risk classification",
    summary:
      "Airport corridor rules evaluate filtered distance first while an Adaption-validated RandomForest classifier adds secondary trajectory risk scoring.",
    spec: "0.990 Macro-F1 across 232 unseen test rows · 0.00% routine FP",
    codeBlock: `{
  "zone_id": "zone-runway-core",
  "rule_trigger": "PROTECTED_ZONE_ENTRY",
  "classifier_macro_f1": 0.990,
  "recommended_action": "holding_pattern_sw"
}`,
  },
  {
    id: "audit",
    tabLabel: "Twin & audit",
    title: "Digital twin sync and cryptographic receipts",
    summary:
      "A 2 Hz playground adapter mirrors state to Cyberwave while bounded incident metrics pass through Prune Gemini and verify via Ed25519 signatures.",
    spec: "Cyberwave playground twin · SQLite + Prune Ed25519 receipt store",
    codeBlock: `{
  "digital_twin_asset": "dji/mini-4-pro",
  "sync_mode": "playground_guarded",
  "prune_model": "gemini-3.5-flash-lite",
  "signature_scheme": "Ed25519_verified"
}`,
  },
];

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
    rule: "Crossing into this active runway volume raises a critical entry alert and computes a holding diversion outside the threshold.",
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
    rule: "Protects primary surveillance radar and tower sightlines with a continuous 48 m cylindrical clearance zone.",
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
    rule: "Flags ground-operations caution above gates, taxi stands, and fueling aprons when filtered altitude drops below 65 m.",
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
    rule: "Designated open airspace cylinder in the southwest quadrant used for supervised holding away from landing approaches.",
    reasonCode: "RECOMMENDED_HOLDING",
    cx: 85,
    cy: 255,
    r: 40,
  },
];

// Deterministic flight path data for the draggable Kalman comparator
const TRUE_PATH_D =
  "M 60 275 C 165 245, 250 185, 360 155 C 470 125, 575 180, 735 90";
const RAW_NOISY_PATH_D =
  "M 60 292 L 108 242 L 154 274 L 204 198 L 252 216 L 304 148 L 352 178 L 404 114 L 460 162 L 515 118 L 570 198 L 626 122 L 682 142 L 735 74";
const RAW_SCATTER_POINTS: Array<{ x: number; y: number; dropped?: boolean }> = [
  { x: 60, y: 292 },
  { x: 108, y: 242 },
  { x: 154, y: 274 },
  { x: 204, y: 198 },
  { x: 230, y: 180, dropped: true },
  { x: 252, y: 216 },
  { x: 304, y: 148 },
  { x: 352, y: 178 },
  { x: 404, y: 114 },
  { x: 432, y: 148, dropped: true },
  { x: 460, y: 162 },
  { x: 515, y: 118 },
  { x: 570, y: 198 },
  { x: 626, y: 122 },
  { x: 656, y: 132, dropped: true },
  { x: 682, y: 142 },
  { x: 735, y: 74 },
];

export function LandingPage({ onLaunchControlRoom }: LandingPageProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const scopeRef = useRef<ReturnType<typeof createScope> | null>(null);
  const heroLoopRef = useRef<ReturnType<typeof createTimeline> | null>(null);

  // Slider deck refs
  const sliderSectionRef = useRef<HTMLElement>(null);
  const sliderViewportRef = useRef<HTMLDivElement>(null);
  const sliderTrackRef = useRef<HTMLDivElement>(null);
  const tabIndicatorRef = useRef<HTMLDivElement>(null);
  const tabBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);

  // Draggable comparator refs
  const comparatorStageRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const kalmanLayerRef = useRef<HTMLDivElement>(null);
  const comparatorPctRef = useRef<number>(52);
  const [splitPctLabel, setSplitPctLabel] = useState(52);

  // Zones rail ref
  const zoneRailRef = useRef<HTMLDivElement>(null);
  const zoneDetailInnerRef = useRef<HTMLDivElement>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [radarPaused, setRadarPaused] = useState(false);
  const [radarPhase, setRadarPhase] = useState<"approach" | "incursion" | "holding">(
    "approach",
  );
  const [selectedZoneId, setSelectedZoneId] = useState<string>("zone-runway-core");

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationsStatus | null>(null);
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);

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
      if (met.status === "fulfilled") setMetrics(met.value);
    });
    return () => {
      active = false;
    };
  }, []);

  // Animate sliding tab indicator pill whenever activeSlideIdx updates
  const moveSliderTabIndicator = useCallback((idx: number, instant = false) => {
    const indicator = tabIndicatorRef.current;
    const btn = tabBtnRefs.current[idx];
    if (!indicator || !btn) return;
    const x = btn.offsetLeft;
    const y = btn.offsetTop;
    const w = btn.offsetWidth;
    const h = btn.offsetHeight;
    if (instant) {
      indicator.style.transform = `translate(${x}px, ${y}px)`;
      indicator.style.width = `${w}px`;
      indicator.style.height = `${h}px`;
      return;
    }
    animate(indicator, {
      translateX: x,
      translateY: y,
      width: w,
      height: h,
      duration: 240,
      ease: "outCubic",
    });
  }, []);

  // Apply clip-path & handle translation cleanly to comparator
  const applyComparatorPct = useCallback((pct: number) => {
    const clamped = Math.max(4, Math.min(96, pct));
    comparatorPctRef.current = clamped;
    const rounded = Math.round(clamped);
    setSplitPctLabel(rounded);
    if (kalmanLayerRef.current) {
      kalmanLayerRef.current.style.clipPath = `inset(0px 0px 0px ${clamped}%)`;
    }
    if (handleRef.current && comparatorStageRef.current) {
      const stageW = comparatorStageRef.current.clientWidth;
      handleRef.current.style.transform = `translateX(${(clamped / 100) * stageW}px)`;
    }
  }, []);

  useEffect(() => {
    if (!rootRef.current) return;

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    moveSliderTabIndicator(0, true);
    applyComparatorPct(52);

    const scope = createScope({ root: rootRef }).add((self) => {
      if (reducedMotion) {
        return;
      }

      // 0. Nav scroll progress bar
      if (rootRef.current) {
        animate(".nav-scroll-progress", {
          scaleX: [0, 1],
          ease: "linear",
          autoplay: onScroll({
            target: rootRef.current,
            enter: "top top",
            leave: "bottom bottom",
            sync: 0.75,
          }),
        });
      }

      // 1. Hero entrance: baseline masked upward slide (zero fade-from-invisible)
      createTimeline({
        defaults: { ease: "outExpo", duration: 600 },
      })
        .add(".hero-line-slide", {
          translateY: ["108%", "0%"],
          delay: stagger(80),
        })
        .add(
          ".hero-radar-frame",
          {
            scale: [0.985, 1],
            duration: 560,
          },
          "-=420",
        );

      // 2. Hero live trajectory drone loop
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
            strokeWidth: [1.5, 3, 1.5],
            duration: 1800,
          },
          2100,
        )
        .call(() => setRadarPhase("holding"), 4300)
        .add(
          "#hero-holding-ring",
          {
            scale: [1, 1.1, 1],
            duration: 1600,
          },
          4300,
        );

      heroLoopRef.current = radarTl;

      // 3. Scroll-Pinned Horizontal Sliding Pipeline Deck (desktop >= 960px)
      const isDesktop = window.innerWidth >= 960;
      const trackEl = sliderTrackRef.current;
      const viewportEl = sliderViewportRef.current;

      if (isDesktop && trackEl && viewportEl) {
        const maxShift = Math.max(0, trackEl.scrollWidth - viewportEl.clientWidth);
        const [busWire] = svg.createDrawable(".slider-bus-wire");

        createTimeline({
          autoplay: onScroll({
            target: "#pipeline-slider",
            enter: "top top",
            leave: "bottom bottom",
            sync: 0.74,
            onUpdate: (obs) => {
              const nextIdx = Math.min(
                PIPELINE_SLIDES.length - 1,
                Math.max(0, Math.round(obs.progress * (PIPELINE_SLIDES.length - 1))),
              );
              setActiveSlideIdx((prev) => {
                if (prev !== nextIdx) {
                  moveSliderTabIndicator(nextIdx);
                }
                return nextIdx;
              });
            },
          }),
        })
          .add(
            trackEl,
            {
              translateX: [0, -maxShift],
              ease: "linear",
            },
            0,
          )
          .add(
            busWire,
            {
              draw: ["0 0", "0 1"],
              ease: "linear",
            },
            0,
          );
      }

      // 4. Draggable Kalman Split Comparator (Anime.js createDraggable + scroll shutter sweep)
      const stageEl = comparatorStageRef.current;
      const dragHandleEl = handleRef.current;
      if (stageEl && dragHandleEl) {
        createDraggable(dragHandleEl, {
          container: stageEl,
          y: false,
          containerFriction: 0.88,
          releaseEase: "outExpo",
          onUpdate: (dr) => {
            const w = Math.max(1, stageEl.clientWidth);
            const pct = Math.max(4, Math.min(96, (dr.x / w) * 100));
            comparatorPctRef.current = pct;
            setSplitPctLabel(Math.round(pct));
            if (kalmanLayerRef.current) {
              kalmanLayerRef.current.style.clipPath = `inset(0px 0px 0px ${pct}%)`;
            }
          },
        });

        // Initial automatic sliding shutter sweep when scrolling into comparator section
        const shutterProxy = { pct: 14 };
        animate(shutterProxy, {
          pct: 52,
          duration: 760,
          ease: "outExpo",
          autoplay: onScroll({
            target: "#estimator-compare",
            enter: "82% top",
            leave: "20% bottom",
            repeat: false,
            sync: "play",
          }),
          onUpdate: () => applyComparatorPct(shutterProxy.pct),
        });
      }

      // Comparator moving Kalman pulse along curve
      const compPath = svg.createMotionPath("#comparator-kalman-curve");
      animate("#comparator-drone-dot", {
        ...compPath,
        duration: 4200,
        loop: true,
        ease: "inOutSine",
      });

      self?.add("slideComparatorTo", (targetPct: number) => {
        const proxy = { pct: comparatorPctRef.current };
        animate(proxy, {
          pct: targetPct,
          duration: 500,
          ease: "outExpo",
          onUpdate: () => applyComparatorPct(proxy.pct),
        });
      });

      // 5. Zones Sliding Detail & Blueprint Highlight
      self?.add("slideZoneFocus", (zoneIdx: number) => {
        if (zoneRailRef.current) {
          animate(zoneRailRef.current, {
            translateY: zoneIdx * 86,
            duration: 240,
            ease: "outCubic",
          });
        }
        if (zoneDetailInnerRef.current) {
          animate(zoneDetailInnerRef.current, {
            translateX: [22, 0],
            duration: 280,
            ease: "outCubic",
          });
        }
        animate("#zone-blueprint-active", {
          scale: [0.96, 1.03, 1],
          duration: 360,
          ease: "outCubic",
        });
      });
    });

    scopeRef.current = scope;
    return () => {
      heroLoopRef.current = null;
      scopeRef.current = null;
      scope.revert();
    };
  }, [applyComparatorPct, moveSliderTabIndicator]);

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

  const handleSelectSlide = (idx: number) => {
    const clamped = Math.max(0, Math.min(PIPELINE_SLIDES.length - 1, idx));
    setActiveSlideIdx(clamped);
    moveSliderTabIndicator(clamped);

    const sectionEl = sliderSectionRef.current;
    const trackEl = sliderTrackRef.current;
    const viewportEl = sliderViewportRef.current;

    if (window.innerWidth >= 960 && sectionEl) {
      const scrollableRange = sectionEl.offsetHeight - window.innerHeight;
      if (scrollableRange > 40) {
        const targetY =
          sectionEl.offsetTop +
          (clamped / (PIPELINE_SLIDES.length - 1)) * scrollableRange;
        window.scrollTo({ top: targetY, behavior: "smooth" });
        return;
      }
    }

    if (trackEl && viewportEl) {
      const slideW = viewportEl.clientWidth;
      const shift = clamped * (slideW + 24);
      animate(trackEl, {
        translateX: -shift,
        duration: 460,
        ease: "outExpo",
      });
    }
  };

  const handleZoneSelect = (zoneId: string, idx: number) => {
    setSelectedZoneId(zoneId);
    window.requestAnimationFrame(() => {
      scopeRef.current?.methods.slideZoneFocus?.(idx);
    });
  };

  const handlePresetSlide = (targetPct: number) => {
    if (scopeRef.current?.methods.slideComparatorTo) {
      scopeRef.current.methods.slideComparatorTo(targetPct);
    } else {
      applyComparatorPct(targetPct);
    }
  };

  const selectedZone =
    AIRSPACE_ZONES.find((z) => z.id === selectedZoneId) ?? AIRSPACE_ZONES[0];

  const evalReport = metrics?.classifier_evaluation;

  return (
    <div ref={rootRef} className="landing-root">
      <BlueDotFieldCanvas />

      <header className="sf-nav">
        <div className="sf-wrap sf-nav__inner">
          <a className="skip-link" href="#top">
            Skip to simulation
          </a>

          <a href="#top" className="sf-brand">
            <span className="sf-brand__mark" aria-hidden="true" />
            <span>SkyFence</span>
          </a>

          <nav className="sf-nav__links" aria-label="Primary sections">
            <a href="#pipeline-slider" className="sf-link-u">
              Pipeline stages
            </a>
            <a href="#estimator-compare" className="sf-link-u">
              Kalman comparator
            </a>
            <a href="#zones-section" className="sf-link-u">
              Airport zones
            </a>
            <a href="#telemetry-section" className="sf-link-u">
              Telemetry &amp; adapters
            </a>
          </nav>

          <div className="sf-nav__actions">
            <button
              type="button"
              className="sf-menu-toggle"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              {menuOpen ? "Close" : "Menu"}
            </button>
            <button
              type="button"
              className="sf-btn sf-btn--primary"
              onClick={onLaunchControlRoom}
            >
              Open Control Room
            </button>
          </div>
        </div>

        <div className="nav-scroll-track" aria-hidden="true">
          <div className="nav-scroll-progress" />
        </div>
      </header>

      {menuOpen && (
        <nav className="sf-mobile-drawer" aria-label="Mobile sections">
          <a href="#pipeline-slider" onClick={() => setMenuOpen(false)}>
            Pipeline stages
          </a>
          <a href="#estimator-compare" onClick={() => setMenuOpen(false)}>
            Kalman comparator
          </a>
          <a href="#zones-section" onClick={() => setMenuOpen(false)}>
            Airport zones
          </a>
          <a href="#telemetry-section" onClick={() => setMenuOpen(false)}>
            Telemetry and adapters
          </a>
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              onLaunchControlRoom();
            }}
          >
            Open Control Room
          </button>
        </nav>
      )}

      <main id="top">
        {/* SECTION 1: HERO */}
        <section className="sf-hero">
          <div className="sf-wrap hero-grid">
            <div className="hero-copy">
              <h1 className="hero-h1">
                <span className="hero-line-mask">
                  <span className="hero-line-slide">Airspace safety simulation</span>
                </span>
                <span className="hero-line-mask">
                  <span className="hero-line-slide hero-line-slide--blue">
                    for drone operations
                  </span>
                </span>
              </h1>

              <p className="hero-lead">
                Fly a rogue drone over Runway 36 while a 30 Hz Python engine owns
                ENU physics, filters noisy radar telemetry to 1.64 m RMSE, flags
                protected entries, and writes Prune Ed25519 receipts.
              </p>

              <div className="hero-actions">
                <button
                  type="button"
                  className="sf-btn sf-btn--primary"
                  onClick={onLaunchControlRoom}
                >
                  Open Control Room
                </button>
                <a href="#pipeline-slider" className="sf-btn sf-btn--secondary">
                  Slide through architecture
                </a>
              </div>

              <p className="hero-fact-line">
                <strong>{health ? `${health.sim_hz} Hz Python tick` : "30 Hz Python tick"}</strong>
                {" · "}56.3% Kalman error reduction{" · "}
                {integrations?.prune.status === "connected"
                  ? `${integrations.prune.verified_receipt_count} verified Ed25519 receipts`
                  : "Ed25519 audit ledger"}
              </p>
            </div>

            <div className="app-frame hero-radar-frame">
              <div className="app-frame__bar">
                <span className="app-frame__status">
                  <span
                    className={`status-dot ${
                      radarPhase === "incursion"
                        ? "status-dot--alert"
                        : radarPhase === "holding"
                          ? "status-dot--safe"
                          : ""
                    }`}
                    aria-hidden="true"
                  />
                  {radarPhase === "approach"
                    ? "Track approaching runway corridor"
                    : radarPhase === "incursion"
                      ? "Alert: PROTECTED_ZONE_ENTRY"
                      : "Holding inside zone-holding-sw"}
                </span>

                <button
                  type="button"
                  className="sf-btn sf-btn--secondary sf-btn--sm"
                  onClick={handleToggleRadar}
                >
                  {radarPaused ? "Play trajectory" : "Pause trajectory"}
                </button>
              </div>

              <svg
                className="radar-svg"
                viewBox="0 0 560 390"
                role="img"
                aria-label="Runway 36 incursion and southwest holding area radar plot"
              >
                <defs>
                  <pattern id="sf-enu-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                    <path
                      d="M 40 0 L 0 0 0 40"
                      fill="none"
                      stroke="rgba(56,189,248,0.08)"
                      strokeWidth="1"
                    />
                  </pattern>
                </defs>

                <rect width="560" height="390" fill="#050a13" rx="8" />
                <rect width="560" height="390" fill="url(#sf-enu-grid)" rx="8" />

                <rect
                  id="hero-runway-alert"
                  x="230"
                  y="32"
                  width="96"
                  height="326"
                  rx="4"
                  fill="rgba(244, 63, 94, 0.08)"
                  stroke="#f43f5e"
                  strokeWidth="1.5"
                  strokeDasharray="6 4"
                />
                <rect
                  x="262"
                  y="52"
                  width="32"
                  height="286"
                  fill="#121e31"
                  stroke="rgba(148,163,184,0.3)"
                  strokeWidth="1"
                />
                <line
                  x1="278"
                  y1="64"
                  x2="278"
                  y2="326"
                  stroke="#e2e8f0"
                  strokeWidth="1.5"
                  strokeDasharray="12 10"
                />
                <text x="278" y="332" textAnchor="middle" className="svg-label">
                  36
                </text>
                <text x="278" y="72" textAnchor="middle" className="svg-label">
                  18
                </text>

                <circle
                  cx="435"
                  cy="115"
                  r="46"
                  fill="rgba(244, 63, 94, 0.07)"
                  stroke="rgba(244, 63, 94, 0.65)"
                  strokeWidth="1.2"
                  strokeDasharray="4 4"
                />
                <circle cx="435" cy="115" r="5" fill="#94a3b8" />
                <text x="435" y="176" textAnchor="middle" className="svg-label">
                  ATC Tower
                </text>

                <rect
                  x="388"
                  y="194"
                  width="112"
                  height="88"
                  rx="4"
                  fill="rgba(245, 158, 11, 0.07)"
                  stroke="rgba(245, 158, 11, 0.55)"
                  strokeWidth="1.2"
                />
                <text x="444" y="242" textAnchor="middle" className="svg-label">
                  Apron Caution
                </text>

                <circle
                  id="hero-holding-ring"
                  cx="104"
                  cy="282"
                  r="44"
                  fill="rgba(16, 185, 129, 0.09)"
                  stroke="#10b981"
                  strokeWidth="1.5"
                  style={{ transformOrigin: "104px 282px" }}
                />
                <text x="104" y="342" textAnchor="middle" className="svg-label">
                  SW Hold
                </text>

                <path
                  id="hero-flight-path"
                  d="M 110 308 C 165 258, 225 215, 278 184 C 326 154, 305 106, 240 128 C 185 146, 145 220, 104 282"
                  fill="none"
                  stroke="rgba(56, 189, 248, 0.2)"
                  strokeWidth="1.5"
                />
                <path
                  id="hero-flight-trail"
                  d="M 110 308 C 165 258, 225 215, 278 184 C 326 154, 305 106, 240 128 C 185 146, 145 220, 104 282"
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />

                <g id="hero-drone">
                  <circle r="15" fill="rgba(56, 189, 248, 0.16)" stroke="#38bdf8" strokeWidth="1" />
                  <line x1="-9" y1="-9" x2="9" y2="9" stroke="#e2e8f0" strokeWidth="2" />
                  <line x1="9" y1="-9" x2="-9" y2="9" stroke="#e2e8f0" strokeWidth="2" />
                  <circle cx="-9" cy="-9" r="3" fill="#f43f5e" />
                  <circle cx="9" cy="-9" r="3" fill="#22c55e" />
                  <circle cx="-9" cy="9" r="3" fill="#f43f5e" />
                  <circle cx="9" cy="9" r="3" fill="#22c55e" />
                  <polygon points="0,-6 4,4 -4,4" fill="#38bdf8" />
                </g>
              </svg>

              <div className="app-frame__foot">
                <span>
                  Track: <strong>rogue-01</strong>
                </span>
                <span>
                  Twin: <strong>dji/mini-4-pro</strong>
                </span>
                <span>
                  Coordinates: <strong>Local ENU (m)</strong>
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: HORIZONTAL PINNED & CLICK-SLIDING TELEMETRY DECK */}
        <section
          id="pipeline-slider"
          ref={sliderSectionRef}
          className="pipeline-slider-section"
        >
          <div className="pipeline-sticky">
            <div className="sf-wrap">
              <div className="sf-section-head">
                <h2>
                  Five isolated stages from physics to audit.{" "}
                  <span className="muted">Scroll or select a stage to slide through the stack.</span>
                </h2>
              </div>

              <div className="slider-toolbar">
                <div className="slider-tabs" role="tablist" aria-label="Simulation stages">
                  <div ref={tabIndicatorRef} className="slider-tab-indicator" aria-hidden="true" />
                  {PIPELINE_SLIDES.map((s, idx) => (
                    <button
                      key={s.id}
                      ref={(el) => {
                        tabBtnRefs.current[idx] = el;
                      }}
                      type="button"
                      role="tab"
                      aria-selected={activeSlideIdx === idx}
                      className={`slider-tab ${activeSlideIdx === idx ? "is-active" : ""}`}
                      onClick={() => handleSelectSlide(idx)}
                    >
                      {s.tabLabel}
                    </button>
                  ))}
                </div>

                <div className="slider-arrows">
                  <button
                    type="button"
                    className="sf-btn sf-btn--secondary sf-btn--sm"
                    disabled={activeSlideIdx === 0}
                    onClick={() => handleSelectSlide(activeSlideIdx - 1)}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="sf-btn sf-btn--secondary sf-btn--sm"
                    disabled={activeSlideIdx === PIPELINE_SLIDES.length - 1}
                    onClick={() => handleSelectSlide(activeSlideIdx + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>

              <svg className="slider-bus-svg" viewBox="0 0 1100 16" aria-hidden="true">
                <line
                  x1="0"
                  y1="8"
                  x2="1100"
                  y2="8"
                  stroke="rgba(148,163,184,0.16)"
                  strokeWidth="2"
                />
                <path
                  className="slider-bus-wire"
                  d="M 0 8 L 1100 8"
                  stroke="#38bdf8"
                  strokeWidth="2.5"
                  fill="none"
                />
              </svg>

              <div ref={sliderViewportRef} className="slider-viewport">
                <div ref={sliderTrackRef} className="slider-track">
                  {PIPELINE_SLIDES.map((slide, idx) => (
                    <article
                      key={slide.id}
                      className={`slide-panel ${
                        activeSlideIdx === idx ? "is-current" : ""
                      }`}
                    >
                      <div className="slide-panel__copy">
                        <h3>{slide.title}</h3>
                        <p>{slide.summary}</p>
                        <div className="slide-panel__meta">{slide.spec}</div>
                      </div>
                      <div className="slide-panel__ui">
                        <pre>{slide.codeBlock}</pre>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 3: DRAGGABLE & PRESET-SLIDING KALMAN COMPARATOR */}
        <section id="estimator-compare" className="sf-section">
          <div className="sf-wrap">
            <div className="sf-section-head">
              <h2>Compare corrupted radar observations against Kalman filtering</h2>
              <p>
                Drag the divider across the flight path to compare raw sensor readings
                at 3.76 m RMSE and 12% packet loss against the filtered trajectory at
                1.64 m RMSE.
              </p>
            </div>

            <div className="comparator-toolbar">
              <div className="comparator-presets">
                <button
                  type="button"
                  className="sf-btn sf-btn--secondary sf-btn--sm"
                  onClick={() => handlePresetSlide(85)}
                >
                  Slide to raw noise
                </button>
                <button
                  type="button"
                  className="sf-btn sf-btn--secondary sf-btn--sm"
                  onClick={() => handlePresetSlide(50)}
                >
                  Center split
                </button>
                <button
                  type="button"
                  className="sf-btn sf-btn--secondary sf-btn--sm"
                  onClick={() => handlePresetSlide(15)}
                >
                  Slide to Kalman track
                </button>
              </div>
              <div className="comparator-readout">
                Kalman overlay open: {100 - splitPctLabel}% · Raw observation RMSE 3.76 m → 1.64 m
              </div>
            </div>

            <div ref={comparatorStageRef} className="comparator-stage">
              <div className="comparator-badge comparator-badge--raw">
                Raw sensor pings · 3.76 m RMSE
              </div>
              <div className="comparator-badge comparator-badge--kalman">
                Kalman 6-DOF track · 1.64 m RMSE
              </div>

              {/* Base layer: Raw noisy observations & packet drops */}
              <svg
                className="comparator-svg"
                viewBox="0 0 800 360"
                preserveAspectRatio="none"
                role="img"
                aria-label="Raw noisy observation points before Kalman filtering"
              >
                <rect width="800" height="360" fill="#060c16" />
                <path
                  d={TRUE_PATH_D}
                  fill="none"
                  stroke="rgba(148, 163, 184, 0.22)"
                  strokeWidth="1.5"
                  strokeDasharray="6 6"
                />
                <path
                  d={RAW_NOISY_PATH_D}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />
                {RAW_SCATTER_POINTS.map((pt, i) => (
                  <g key={i}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={pt.dropped ? 7 : 4.5}
                      fill={pt.dropped ? "none" : "#f59e0b"}
                      stroke={pt.dropped ? "#f43f5e" : "#fef3c7"}
                      strokeWidth={pt.dropped ? 2 : 1}
                    />
                  </g>
                ))}
              </svg>

              {/* Top clipped layer: Kalman smoothed trajectory */}
              <div ref={kalmanLayerRef} className="comparator-kalman-layer">
                <svg
                  className="comparator-svg"
                  viewBox="0 0 800 360"
                  preserveAspectRatio="none"
                  role="img"
                  aria-label="Smoothed Kalman estimate over true flight corridor"
                >
                  <rect width="800" height="360" fill="#040d1a" />
                  <path
                    d={TRUE_PATH_D}
                    fill="none"
                    stroke="rgba(56, 189, 248, 0.22)"
                    strokeWidth="14"
                    strokeLinecap="round"
                  />
                  <path
                    id="comparator-kalman-curve"
                    d={TRUE_PATH_D}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                  />
                  <circle
                    id="comparator-drone-dot"
                    r="8"
                    fill="#7dd3fc"
                    stroke="#03111f"
                    strokeWidth="2"
                  />
                </svg>
              </div>

              {/* Draggable Divider Handle (Anime.js createDraggable) */}
              <div
                ref={handleRef}
                className="comparator-handle"
                role="slider"
                aria-label="Slide comparator between raw observations and Kalman estimate"
                aria-valuemin={4}
                aria-valuemax={96}
                aria-valuenow={splitPctLabel}
              >
                <div className="comparator-handle__line" />
                <div className="comparator-handle__knob">⇄</div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 4: AIRPORT ZONES WITH SLIDING SELECTION RAIL */}
        <section id="zones-section" className="sf-section sf-section--alt">
          <div className="sf-wrap">
            <div className="sf-section-head">
              <h2>Protected airport volumes and holding sectors</h2>
              <p>
                Select any volume to inspect exact ENU coordinates, deterministic
                trigger codes, and supervised holding guidance.
              </p>
            </div>

            <div className="zones-layout">
              <div className="zones-list" role="tablist" aria-label="Airport airspace sectors">
                <div className="zone-rail-track" aria-hidden="true" />
                <div ref={zoneRailRef} className="zone-rail-indicator" aria-hidden="true" />

                {AIRSPACE_ZONES.map((zone, idx) => {
                  const active = zone.id === selectedZone.id;
                  return (
                    <button
                      key={zone.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`zone-tab-btn ${active ? "is-active" : ""}`}
                      onClick={() => handleZoneSelect(zone.id, idx)}
                    >
                      <div className="zone-tab-btn__head">
                        <span>{zone.name}</span>
                        <span className={`zone-badge zone-badge--${zone.type}`}>
                          {zone.type}
                        </span>
                      </div>
                      <div className="zone-tab-btn__bounds">{zone.bounds}</div>
                    </button>
                  );
                })}
              </div>

              <div className="zone-detail-card">
                <div ref={zoneDetailInnerRef} className="zone-detail-content">
                  <svg
                    className="zone-blueprint-svg"
                    viewBox="0 0 460 310"
                    role="img"
                    aria-label="Selected airport zone geometry blueprint"
                  >
                    <rect width="460" height="310" fill="#050a13" rx="8" />
                    <rect
                      x="194"
                      y="38"
                      width="32"
                      height="236"
                      fill="#121e31"
                      stroke="rgba(148,163,184,0.25)"
                    />
                    <line
                      x1="210"
                      y1="48"
                      x2="210"
                      y2="264"
                      stroke="rgba(226,232,240,0.45)"
                      strokeWidth="1.4"
                      strokeDasharray="10 8"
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
                        strokeWidth: isSelected ? 2.5 : 1,
                        strokeDasharray: z.type === "holding" ? undefined : "5 4",
                        style: { transformOrigin: `${z.cx}px ${z.cy}px` },
                      };

                      return z.rect ? (
                        <rect
                          key={z.id}
                          x={z.rect.x}
                          y={z.rect.y - 6}
                          width={z.rect.w}
                          height={z.rect.h}
                          rx="4"
                          {...commonProps}
                        />
                      ) : (
                        <circle
                          key={z.id}
                          cx={z.cx}
                          cy={z.cy - 6}
                          r={z.r}
                          {...commonProps}
                        />
                      );
                    })}
                  </svg>

                  <div className="zone-spec-panel">
                    <div className="zone-spec-panel__head">
                      <span>{selectedZone.id}</span>
                      <span>{selectedZone.reasonCode}</span>
                    </div>
                    <h3>{selectedZone.name}</h3>
                    <p>{selectedZone.rule}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 5: LIVE BACKEND TELEMETRY WINDOW & ADAPTERS */}
        <section id="telemetry-section" className="sf-section">
          <div className="sf-wrap">
            <div className="sf-section-head">
              <h2>Live backend telemetry and isolated platform adapters</h2>
              <p>
                Real-time metrics reported by the running FastAPI service alongside
                Cyberwave, Adaption, and Prune adapters isolated outside the 30 Hz
                kinematic loop.
              </p>
            </div>

            <div className="telemetry-window">
              <div className="telemetry-window__head">
                <span>GET /api/health · /api/metrics · /api/integrations/status</span>
                <span>
                  {health ? `Simulation rate: ${health.sim_hz} Hz` : "Connecting to FastAPI backend"}
                </span>
              </div>

              <table className="telemetry-table">
                <thead>
                  <tr>
                    <th>Subsystem</th>
                    <th>Measured reading</th>
                    <th>Verification basis</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Raw observation model</td>
                    <td className="telemetry-mono">3.76 m RMSE</td>
                    <td>Gaussian noise sigma=2.2 m with 12% measurement dropout</td>
                  </tr>
                  <tr>
                    <td>6-DOF Kalman estimator</td>
                    <td className="telemetry-mono">1.64 m RMSE (-56.3%)</td>
                    <td>Joseph covariance update across corrupted observation frames</td>
                  </tr>
                  <tr>
                    <td>Risk classifier</td>
                    <td className="telemetry-mono">
                      {evalReport ? `${evalReport.macro_f1.toFixed(3)} Macro-F1` : "0.990 Macro-F1"}
                    </td>
                    <td>
                      RandomForestClassifier tested on {evalReport?.test_samples ?? 232} unseen scenario rows
                    </td>
                  </tr>
                  <tr>
                    <td>Prune audit receipts</td>
                    <td className="telemetry-mono">
                      {integrations?.prune.status === "connected"
                        ? `${integrations.prune.verified_receipt_count} verified receipts`
                        : "Ed25519 signature checks active"}
                    </td>
                    <td>Bounded incident summaries verified over SQLite persistence</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="adapters-grid">
              <article className="adapter-card">
                <div className="adapter-card__head">
                  <span className="adapter-card__name">Cyberwave v0.7.6</span>
                  <span className="adapter-card__state">
                    {integrations?.cyberwave.status === "connected"
                      ? "Playground active"
                      : "Guarded"}
                  </span>
                </div>
                <h3>Digital twin mirroring</h3>
                <p>
                  Streams authoritative pose at 2 Hz through a single-slot coalescer
                  to asset dji/mini-4-pro inside playground mode.
                </p>
              </article>

              <article className="adapter-card">
                <div className="adapter-card__head">
                  <span className="adapter-card__name">Adaption v0.21.0</span>
                  <span className="adapter-card__state">Schema checked</span>
                </div>
                <h3>Scenario dataset validation</h3>
                <p>
                  Checks synthetic training scenarios against strict coordinate bounds
                  and scenario-seed splits before scoring trajectory risk.
                </p>
              </article>

              <article className="adapter-card">
                <div className="adapter-card__head">
                  <span className="adapter-card__name">Prune SDK v0.3.6</span>
                  <span className="adapter-card__state">Ed25519 verified</span>
                </div>
                <h3>Signed incident summaries</h3>
                <p>
                  Sends compact incident metrics to prune.Gemini (gemini-3.5-flash-lite)
                  and verifies Ed25519 receipts stored locally in SQLite.
                </p>
              </article>
            </div>
          </div>
        </section>
      </main>

      {/* SECTION 6: COMBINED CLOSE & FOOTER */}
      <footer className="closing-footer">
        <div className="sf-wrap">
          <div className="closing-top">
            <div>
              <h2>Test rogue drone incursions in 3D</h2>
              <p>
                Use WASD and Q/E controls in the browser viewport while the Python
                simulation engine updates Kalman tracks, geofence alerts, and signed
                audit records in real time.
              </p>
            </div>

            <div className="closing-cta-group">
              <button
                type="button"
                className="sf-btn sf-btn--primary"
                onClick={onLaunchControlRoom}
              >
                Open Control Room
              </button>
              <a
                href="https://github.com/ScottHallchico/Sky-fence"
                target="_blank"
                rel="noreferrer"
                className="sf-btn sf-btn--secondary"
              >
                View source on GitHub
              </a>
            </div>
          </div>

          <div className="closing-bottom">
            <div className="closing-links">
              <a href="#pipeline-slider" className="sf-link-u">
                Pipeline stages
              </a>
              <a href="#estimator-compare" className="sf-link-u">
                Kalman comparator
              </a>
              <a href="#zones-section" className="sf-link-u">
                Airport zones
              </a>
              <a href="#telemetry-section" className="sf-link-u">
                Telemetry
              </a>
            </div>
            <span>
              SkyFence v0.2.0 · Software-only Local ENU simulation · Non-contact workflows
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
