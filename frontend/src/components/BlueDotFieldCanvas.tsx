import { useEffect, useRef } from "react";

interface DotNode {
  gx: number;
  gy: number;
  seed: number;
  baseRadius: number;
  layer: number;
}

/**
 * Full-viewport reactive blue dot-matrix field synchronized with scroll depth
 * and pointer proximity, echoing tactical radar halftone particle visuals.
 */
export function BlueDotFieldCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let dots: DotNode[] = [];
    let rafId = 0;
    let smoothScroll = 0;
    const mouse = { x: -9999, y: -9999, active: false };

    const buildGrid = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      const spacing = width < 720 ? 30 : 26;
      const cols = Math.ceil(width / spacing) + 1;
      const rows = Math.ceil(height / spacing) + 1;
      const next: DotNode[] = [];

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const s = Math.sin(r * 12.9898 + c * 78.233) * 43758.5453;
          const hash = s - Math.floor(s);
          // Skip ~22% organically so the field looks organic rather than a rigid spreadsheet
          if (hash < 0.22) continue;
          next.push({
            gx: (c * spacing + spacing * 0.5) / width,
            gy: (r * spacing + spacing * 0.5) / height,
            seed: hash,
            baseRadius: hash > 0.88 ? 3.2 : hash > 0.62 ? 2.1 : 1.25,
            layer: (hash * 3) | 0,
          });
        }
      }
      dots = next;
    };

    const drawFrame = (timeMs: number) => {
      const t = timeMs * 0.001;
      const maxScroll = Math.max(
        1,
        document.documentElement.scrollHeight - window.innerHeight,
      );
      const targetScroll = Math.min(1, Math.max(0, window.scrollY / maxScroll));
      smoothScroll += (targetScroll - smoothScroll) * 0.12;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Determine scroll-driven visual formation across sections:
      // 0.00-0.25: Hero/Narrative -> centered orbital beacon
      // 0.25-0.55: Difference cards -> 3 horizontal energy plumes
      // 0.55-0.80: Statement band -> dense circular containment halo
      // 0.80-1.00: Footer -> quiet subtle horizon haze
      const p = smoothScroll;
      const plumeMix = Math.max(0, 1 - Math.abs(p - 0.42) / 0.24);
      const ringMix = Math.max(0, 1 - Math.abs(p - 0.66) / 0.2);
      const footerFade = Math.max(0.28, 1 - Math.max(0, (p - 0.78) / 0.22) * 0.72);

      const cx = width * 0.5;
      const cy = height * 0.5;

      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        const px = d.gx * width;
        const py = d.gy * height;
        const dx = px - cx;
        const dy = py - cy;
        const distNorm = Math.hypot(dx / (width * 0.52), dy / (height * 0.52));

        // Subtle vertical drift synced to scroll + slow harmonic pulse
        const wave = Math.sin(t * 0.9 + d.seed * 6.283 + p * 8.0);
        let intensity = Math.max(0.08, 1.0 - distNorm * 0.82);

        // Morph towards 3 plumes behind the 3 architecture glass cards
        if (plumeMix > 0.01) {
          const centers = [0.22, 0.5, 0.78];
          let maxPlume = 0;
          for (let k = 0; k < 3; k++) {
            const pdx = (px - width * centers[k]) / (width * 0.18);
            const pdy = (py - height * 0.46) / (height * 0.28);
            const val = Math.max(0, 1 - Math.hypot(pdx, pdy));
            if (val > maxPlume) maxPlume = val;
          }
          intensity = intensity * (1 - plumeMix) + maxPlume * 1.15 * plumeMix;
        }

        // Morph towards containment ring behind giant display statement
        if (ringMix > 0.01) {
          const rDist = Math.hypot(dx, dy) / Math.min(width, height);
          const ringBand = Math.max(0, 1 - Math.abs(rDist - 0.26) / 0.14);
          intensity = intensity * (1 - ringMix * 0.8) + ringBand * 1.2 * ringMix;
        }

        // Pointer magnetic shimmer
        let boost = 0;
        let offsetX = 0;
        let offsetY = 0;
        if (mouse.active) {
          const mdx = px - mouse.x;
          const mdy = py - mouse.y;
          const md = Math.hypot(mdx, mdy);
          if (md < 140 && md > 1) {
            const f = (1 - md / 140);
            boost = f * 0.65;
            offsetX = (mdx / md) * f * 5;
            offsetY = (mdy / md) * f * 5;
          }
        }

        const alpha = Math.min(
          0.92,
          (0.06 + intensity * (0.34 + 0.12 * wave) + boost) * footerFade,
        );
        if (alpha < 0.05) continue;

        const r =
          d.baseRadius *
          (0.65 + intensity * 0.85 + Math.max(0, wave) * 0.18 + boost * 0.6);

        // Pure SkyFence Blue Spectrum (ice cyan -> sky blue -> deep cobalt)
        if (intensity + boost > 0.78) {
          ctx.fillStyle = `rgba(125, 211, 252, ${alpha.toFixed(3)})`; // #7dd3fc
        } else if (intensity + boost > 0.45) {
          ctx.fillStyle = `rgba(56, 189, 248, ${alpha.toFixed(3)})`; // #38bdf8
        } else if (d.layer === 1) {
          ctx.fillStyle = `rgba(14, 165, 233, ${(alpha * 0.8).toFixed(3)})`; // #0ea5e9
        } else {
          ctx.fillStyle = `rgba(30, 58, 138, ${(alpha * 0.9).toFixed(3)})`; // deep cobalt blue
        }

        ctx.beginPath();
        ctx.arc(px + offsetX, py + offsetY, r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.active = true;
    };

    const onPointerLeave = () => {
      mouse.active = false;
    };

    buildGrid();
    window.addEventListener("resize", buildGrid);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave);

    if (reducedMotion) {
      drawFrame(0);
    } else {
      const tick = (now: number) => {
        drawFrame(now);
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", buildGrid);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  return <canvas ref={canvasRef} className="boon-dot-canvas" aria-hidden="true" />;
}
