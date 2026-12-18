import React, { useEffect, useMemo, useRef } from 'react';

export type QuantumThemeKey = 'cyan' | 'gold' | 'magenta';

export const QUANTUM_THEMES: Record<
  QuantumThemeKey,
  { name: string; c1: string; c2: string; glow: string }
> = {
  cyan: {
    name: 'Quantum Cyan',
    c1: '#22d3ee',
    c2: '#818cf8',
    glow: 'rgba(34, 211, 238, 0.7)',
  },
  gold: {
    name: 'Solar Gold',
    c1: '#fbbf24',
    c2: '#fb7185',
    glow: 'rgba(251, 191, 36, 0.7)',
  },
  magenta: {
    name: 'Plasma Magenta',
    c1: '#e879f9',
    c2: '#38bdf8',
    glow: 'rgba(232, 121, 249, 0.7)',
  },
};

interface QuantumTransitionOverlayProps {
  active: boolean;
  theme: QuantumThemeKey;
  phase?: 'idle' | 'implode' | 'materialize';
  durationMs?: number; // Default 2000ms (range 1000ms - 3000ms)
}

const COLS = 5;
const ROWS = 9;

export const QuantumTransitionOverlay: React.FC<QuantumTransitionOverlayProps> = ({
  active,
  theme,
  phase,
  durationMs = 2000,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const materializeStartRef = useRef<number | null>(null);
  const palette = QUANTUM_THEMES[theme];

  useEffect(() => {
    if (phase === 'materialize') {
      materializeStartRef.current = performance.now();
    } else if (phase === 'implode') {
      materializeStartRef.current = null;
    }
  }, [phase, active]);

  const tiles = useMemo(() => {
    const cx = (COLS - 1) / 2;
    const cy = (ROWS - 1) / 2;
    const maxDist = Math.hypot(2, 4);
    const spread = durationMs * 0.28;
    const list: { key: number; delayMs: number }[] = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const dist = Math.hypot(c - cx, r - cy);
        list.push({
          key: r * COLS + c,
          delayMs: Math.round((dist / maxDist) * spread),
        });
      }
    }
    return list;
  }, [durationMs]);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    const W = window.innerWidth;
    const H = window.innerHeight;
    canvas.width = Math.max(1, Math.floor(W * dpr));
    canvas.height = Math.max(1, Math.floor(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = W / 2;
    const cy = H / 2;
    const diag = Math.hypot(cx, cy);
    const particles = Array.from({ length: 68 }, (_, i) => ({
      angle: (Math.PI * 2 * i) / 68 + Math.random() * 0.4,
      maxR: diag * (0.55 + Math.random() * 0.55),
      size: 1.6 + Math.random() * 2.6,
      spin: (Math.random() > 0.5 ? 1 : -1) * (3.2 + Math.random() * 3.5),
      color: i % 2 === 0 ? palette.c1 : palette.c2,
    }));

    let rafId = 0;
    const start = performance.now();

    const frame = (now: number) => {
      const currentPhase = phaseRef.current;
      let t: number;
      if (currentPhase === 'implode') {
        // Progress smoothly up to the core hold (t = 0.48) and stay alive while chunk finishes loading
        const implodeDur = Math.max(350, durationMs * 0.46);
        t = Math.min(0.48, ((now - start) / implodeDur) * 0.48);
      } else if (currentPhase === 'materialize') {
        const matStart = materializeStartRef.current ?? now;
        const matDur = Math.max(400, durationMs * 0.54);
        t = Math.min(1, 0.48 + ((now - matStart) / matDur) * 0.52);
      } else {
        t = Math.min(1, (now - start) / durationMs);
      }

      ctx.clearRect(0, 0, W, H);

      const collapse =
        t < 0.48
          ? 1 - Math.pow(t / 0.48, 1.6)
          : Math.pow((t - 0.48) / 0.52, 0.72);
      const alpha = t < 0.12 ? t / 0.12 : t > 0.82 ? (1 - t) / 0.18 : 1;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      // Glowing Singularity Core
      const coreStrength = Math.exp(-Math.pow((t - 0.48) / 0.14, 2));
      if (coreStrength > 0.02) {
        const coreR = 16 + coreStrength * 64;
        const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, coreR);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.35, palette.c1);
        grad.addColorStop(0.7, palette.c2);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = coreStrength * 0.95;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Expanding Shockwave Ring
      if (t > 0.44 && t < 0.95) {
        const ringP = (t - 0.44) / 0.51;
        const ringR = ringP * diag * 1.15;
        ctx.globalAlpha = (1 - ringP) * 0.85;
        ctx.strokeStyle = palette.c1;
        ctx.lineWidth = 3 * (1 - ringP) + 0.5;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Swirling Quantum Particles (keep spinning continuously if holding on implode while loading)
      const spinElapsed = (now - start) / durationMs;
      const sizeScale = 0.6 + coreStrength * 0.7;
      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        const r = 8 + p.maxR * collapse;
        const a = p.angle + (currentPhase === 'implode' ? spinElapsed : t) * p.spin;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        const radius = p.size * sizeScale;

        ctx.fillStyle = p.color;
        ctx.globalAlpha = Math.max(0, alpha * 0.24);
        ctx.beginPath();
        ctx.arc(x, y, radius * 2.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = Math.max(0, alpha * 0.92);
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();

      if (currentPhase === 'implode' || t < 1) {
        rafId = requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, W, H);
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [active, palette, durationMs]);

  if (!active) return null;

  const tilePhaseClass =
    phase === 'implode'
      ? 'quantum-prism-tile quantum-prism-tile--in'
      : phase === 'materialize'
        ? 'quantum-prism-tile quantum-prism-tile--out'
        : 'quantum-prism-tile';

  return (
    <>
      <div
        className="quantum-prism-grid"
        style={
          {
            '--q-dur': `${durationMs}ms`,
            '--q-accent-1': palette.c1,
            '--q-glow': palette.glow,
          } as React.CSSProperties
        }
      >
        {tiles.map((tile) => (
          <div
            key={tile.key}
            className={tilePhaseClass}
            style={{ '--q-delay': `${tile.delayMs}ms` } as React.CSSProperties}
          />
        ))}
      </div>
      <canvas ref={canvasRef} className="quantum-vortex-canvas" />
    </>
  );
};
