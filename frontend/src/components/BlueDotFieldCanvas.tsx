import { useEffect, useRef } from "react";

interface DotNode {
  gx: number;
  gy: number;
  seed: number;
  baseRadius: number;
}

/**
 * Restrained blue coordinate-grid field behind the dark UI ground.
 * Keeps alpha subtle so foreground software UI and typography stay sharp.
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

      const spacing = width < 720 ? 36 : 32;
      const cols = Math.ceil(width / spacing) + 1;
      const rows = Math.ceil(height / spacing) + 1;
      const next: DotNode[] = [];

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const s = Math.sin(r * 12.9898 + c * 78.233) * 43758.5453;
          const hash = s - Math.floor(s);
          if (hash < 0.35) continue;
          next.push({
            gx: (c * spacing + spacing * 0.5) / width,
            gy: (r * spacing + spacing * 0.5) / height,
            seed: hash,
            baseRadius: hash > 0.9 ? 1.8 : 1.15,
          });
        }
      }
      dots = next;
    };

    const drawFrame = (timeMs: number) => {
      const t = timeMs * 0.0008;
      const maxScroll = Math.max(
        1,
        document.documentElement.scrollHeight - window.innerHeight,
      );
      const targetScroll = Math.min(1, Math.max(0, window.scrollY / maxScroll));
      smoothScroll += (targetScroll - smoothScroll) * 0.14;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * (0.48 - smoothScroll * 0.12);

      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        const px = d.gx * width;
        const py = d.gy * height;
        const distNorm = Math.hypot((px - cx) / (width * 0.6), (py - cy) / (height * 0.6));
        const wave = Math.sin(t + d.seed * 6.283 + smoothScroll * 4.5);

        let alpha = Math.max(0.03, 0.16 * (1 - distNorm * 0.72) + 0.03 * wave);
        let boost = 0;

        if (mouse.active) {
          const md = Math.hypot(px - mouse.x, py - mouse.y);
          if (md < 120) {
            boost = (1 - md / 120) * 0.28;
            alpha = Math.min(0.45, alpha + boost);
          }
        }

        if (alpha < 0.04) continue;
        ctx.fillStyle =
          boost > 0.12
            ? `rgba(125, 211, 252, ${alpha.toFixed(3)})`
            : `rgba(56, 189, 248, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, d.baseRadius + boost * 1.4, 0, Math.PI * 2);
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

  return <canvas ref={canvasRef} className="sf-grid-canvas" aria-hidden="true" />;
}
