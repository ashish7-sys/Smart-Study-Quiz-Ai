import React, { useEffect, useRef } from 'react';
import { StudyQuizLogoMark } from './MascotAndIcons';

interface StudyQuizLoadingScreenProps {
  message?: string;
  exiting?: boolean;
  fullscreen?: boolean;
}

interface EnergyParticle {
  angle: number;
  radius: number;
  maxRadius: number;
  angularSpeed: number;
  radialSpeed: number;
  size: number;
  color: string;
  glow: string;
  alpha: number;
  prevX: number;
  prevY: number;
  initialized: boolean;
}

interface Shockwave {
  radius: number;
  maxRadius: number;
  color: string;
  speed: number;
  lineWidth: number;
}

const PALETTE = [
  { color: '#ff1e56', glow: 'rgba(255, 30, 86, 0.9)' }, // Crimson Neon Red
  { color: '#ff2a85', glow: 'rgba(255, 42, 133, 0.88)' }, // Hot Neon Magenta
  { color: '#00f5ff', glow: 'rgba(0, 245, 255, 0.92)' }, // Electric Neon Cyan
  { color: '#a855f7', glow: 'rgba(168, 85, 247, 0.92)' }, // Vivid Cosmic Purple
  { color: '#7c3aed', glow: 'rgba(124, 58, 237, 0.88)' }, // Deep Ultraviolet
];

export function StudyQuizLoadingScreen({
  message = 'Preparing StudyQuiz AI...',
  exiting = false,
  fullscreen = true,
}: StudyQuizLoadingScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let width = 0;
    let height = 0;
    let cx = 0;
    let cy = 0;
    let diag = 0;

    const particles: EnergyParticle[] = [];
    const shockwaves: Shockwave[] = [];
    let lastWaveTime = 0;
    let waveIndex = 0;

    const spawnParticle = (randomRadius: boolean): EnergyParticle => {
      const swatch = PALETTE[Math.floor(Math.random() * PALETTE.length)];
      const maxRadius = Math.max(diag * 0.62, 260);
      const radius = randomRadius
        ? 44 + Math.random() * (maxRadius - 44)
        : maxRadius * (0.72 + Math.random() * 0.34);
      const angle = Math.random() * Math.PI * 2;
      return {
        angle,
        radius,
        maxRadius,
        angularSpeed: (0.008 + Math.random() * 0.018) * (Math.random() > 0.25 ? 1 : -1),
        radialSpeed: 0.75 + Math.random() * 1.9,
        size: 1.4 + Math.random() * 2.6,
        color: swatch.color,
        glow: swatch.glow,
        alpha: 0.45 + Math.random() * 0.55,
        prevX: cx + Math.cos(angle) * radius,
        prevY: cy + Math.sin(angle) * radius,
        initialized: false,
      };
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(rect.width || window.innerWidth, 320);
      height = Math.max(rect.height || window.innerHeight, 320);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cx = width / 2;
      cy = height / 2;
      diag = Math.hypot(width, height);

      const targetCount = width < 640 ? 52 : 76;
      particles.length = 0;
      for (let i = 0; i < targetCount; i++) {
        particles.push(spawnParticle(true));
      }
    };

    resize();
    window.addEventListener('resize', resize);

    const drawRibbon = (
      timeSec: number,
      yOffsetRatio: number,
      amp: number,
      freq: number,
      speed: number,
      c1: string,
      c2: string,
      c3: string,
      lineWidth: number
    ) => {
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, c1);
      grad.addColorStop(0.5, c2);
      grad.addColorStop(1, c3);

      ctx.save();
      ctx.beginPath();
      const step = Math.max(18, Math.floor(width / 36));
      for (let x = -step; x <= width + step; x += step) {
        const nx = x / width;
        const wave1 = Math.sin(nx * freq + timeSec * speed) * amp;
        const wave2 = Math.cos(nx * (freq * 1.65) - timeSec * (speed * 0.72)) * (amp * 0.48);
        const y = height * yOffsetRatio + wave1 + wave2 + (nx - 0.5) * (height * 0.24);
        if (x <= 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = grad;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.globalCompositeOperation = 'lighter';
      ctx.stroke();
      ctx.restore();
    };

    const renderFrame = (nowMs: number) => {
      const t = nowMs * 0.001;

      // Subtle dark violet-black veil for silky kinetic light trails
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(6, 3, 18, 0.28)';
      ctx.fillRect(0, 0, width, height);

      // Corner atmospheric chromatic blooms (Crimson Red + Neon Cyan + Cosmic Purple)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      const redX = cx + Math.cos(t * 0.65) * (width * 0.3);
      const redY = cy + Math.sin(t * 0.52) * (height * 0.26);
      const redGrad = ctx.createRadialGradient(redX, redY, 8, redX, redY, Math.max(width, height) * 0.44);
      redGrad.addColorStop(0, 'rgba(255, 24, 82, 0.22)');
      redGrad.addColorStop(0.55, 'rgba(225, 29, 72, 0.07)');
      redGrad.addColorStop(1, 'rgba(255, 24, 82, 0)');
      ctx.fillStyle = redGrad;
      ctx.fillRect(0, 0, width, height);

      const purpleX = cx - Math.cos(t * 0.55) * (width * 0.28);
      const purpleY = cy - Math.sin(t * 0.68) * (height * 0.24);
      const purpleGrad = ctx.createRadialGradient(
        purpleX,
        purpleY,
        10,
        purpleX,
        purpleY,
        Math.max(width, height) * 0.48
      );
      purpleGrad.addColorStop(0, 'rgba(147, 51, 234, 0.24)');
      purpleGrad.addColorStop(0.55, 'rgba(109, 40, 217, 0.08)');
      purpleGrad.addColorStop(1, 'rgba(147, 51, 234, 0)');
      ctx.fillStyle = purpleGrad;
      ctx.fillRect(0, 0, width, height);

      const neonX = cx + Math.sin(t * 0.8) * (width * 0.24);
      const neonY = cy - Math.cos(t * 0.62) * (height * 0.3);
      const neonGrad = ctx.createRadialGradient(
        neonX,
        neonY,
        6,
        neonX,
        neonY,
        Math.max(width, height) * 0.36
      );
      neonGrad.addColorStop(0, 'rgba(0, 245, 255, 0.16)');
      neonGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.05)');
      neonGrad.addColorStop(1, 'rgba(0, 245, 255, 0)');
      ctx.fillStyle = neonGrad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();

      // Sweeping full-screen plasma silk ribbons
      drawRibbon(
        t,
        0.32,
        height * 0.085,
        4.6,
        1.5,
        'rgba(255, 30, 86, 0.02)',
        'rgba(255, 30, 86, 0.34)',
        'rgba(168, 85, 247, 0.04)',
        3.2
      );
      drawRibbon(
        t + 1.4,
        0.52,
        height * 0.11,
        3.8,
        -1.25,
        'rgba(0, 245, 255, 0.03)',
        'rgba(0, 245, 255, 0.3)',
        'rgba(255, 42, 133, 0.04)',
        2.6
      );
      drawRibbon(
        t + 2.8,
        0.69,
        height * 0.09,
        5.1,
        1.7,
        'rgba(168, 85, 247, 0.03)',
        'rgba(192, 132, 252, 0.32)',
        'rgba(255, 30, 86, 0.04)',
        2.8
      );

      // Rhythmic full-screen chromatic shockwave rings
      if (nowMs - lastWaveTime > 1050) {
        lastWaveTime = nowMs;
        const colors = [
          'rgba(255, 30, 86, 0.65)',
          'rgba(0, 245, 255, 0.6)',
          'rgba(168, 85, 247, 0.65)',
        ];
        shockwaves.push({
          radius: 56,
          maxRadius: diag * 0.64,
          color: colors[waveIndex % colors.length],
          speed: diag * 0.0052,
          lineWidth: 2.2,
        });
        waveIndex += 1;
      }

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = shockwaves.length - 1; i >= 0; i--) {
        const w = shockwaves[i];
        w.radius += w.speed;
        const progress = w.radius / w.maxRadius;
        if (progress >= 1) {
          shockwaves.splice(i, 1);
          continue;
        }
        const fade = Math.pow(1 - progress, 1.7);
        ctx.beginPath();
        ctx.arc(cx, cy, w.radius, 0, Math.PI * 2);
        ctx.strokeStyle = w.color;
        ctx.globalAlpha = fade * 0.62;
        ctx.lineWidth = Math.max(0.8, w.lineWidth * (1 - progress * 0.55));
        ctx.stroke();
      }
      ctx.restore();

      // Hyperbolic vortex energy particles streaming inward from all corners
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const coords: Array<{ x: number; y: number; color: string }> = [];

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.angle += p.angularSpeed * (1 + (1 - p.radius / p.maxRadius) * 1.45);
        p.radius -= p.radialSpeed * (1 + (1 - p.radius / p.maxRadius) * 0.85);

        if (p.radius < 46) {
          particles[i] = spawnParticle(false);
          continue;
        }

        const x = cx + Math.cos(p.angle) * p.radius;
        const y = cy + Math.sin(p.angle) * p.radius;
        coords.push({ x, y, color: p.color });

        if (p.initialized) {
          ctx.beginPath();
          ctx.moveTo(p.prevX, p.prevY);
          ctx.lineTo(x, y);
          ctx.strokeStyle = p.color;
          ctx.globalAlpha = p.alpha * 0.72;
          ctx.lineWidth = p.size * 0.9;
          ctx.lineCap = 'round';
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(x, y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = p.alpha;
        ctx.fill();

        p.prevX = x;
        p.prevY = y;
        p.initialized = true;
      }

      // Subtle neural filament links between nearby particles
      const linkDist = width < 640 ? 68 : 92;
      const linkDistSq = linkDist * linkDist;
      for (let i = 0; i < coords.length; i += 2) {
        const a = coords[i];
        for (let j = i + 1; j < Math.min(i + 10, coords.length); j++) {
          const b = coords[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < linkDistSq) {
            const strength = 1 - Math.sqrt(dSq) / linkDist;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = a.color;
            ctx.globalAlpha = strength * 0.22;
            ctx.lineWidth = 0.85;
            ctx.stroke();
          }
        }
      }
      ctx.restore();

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    // Prime dark cosmic base immediately
    ctx.fillStyle = '#060312';
    ctx.fillRect(0, 0, width, height);
    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.removeEventListener('resize', resize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={message}
      className={`${
        fullscreen ? 'fixed inset-0 z-[120]' : 'relative min-h-[72vh] w-full'
      } flex flex-col items-center justify-center overflow-hidden bg-[#060312] text-white transition-opacity duration-500 ${
        exiting ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      {/* Full-Screen Live Crimson · Neon · Purple Plasma & Vortex Canvas */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full"
      />

      {/* Edge-to-Edge Subtle Chromatic Prism Grid Overlay */}
      <div
        aria-hidden="true"
        className="sq-loader-grid pointer-events-none absolute inset-0 opacity-35"
      />

      {/* Ambient Radial Vignette for Crisp Center Contrast */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_18%,rgba(5,2,16,0.72)_100%)]"
      />

      {/* Centerpiece Kinetic Gyroscopic Prism Core */}
      <div className="relative z-10 flex flex-col items-center px-6 text-center">
        <div className="relative flex h-56 w-56 items-center justify-center sm:h-64 sm:w-64">
          {/* Outer Volumetric Red + Purple + Neon Halo */}
          <div
            aria-hidden="true"
            className="sq-loader-aura pointer-events-none absolute inset-1 rounded-full blur-2xl"
          />

          {/* Orbit Ring 1 — Crimson Red & Hot Magenta Counter-Clockwise Gyro */}
          <svg
            aria-hidden="true"
            viewBox="0 0 240 240"
            className="sq-orbit-cw pointer-events-none absolute inset-0 h-full w-full"
          >
            <defs>
              <linearGradient id="sq-ring-red" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#ff1e56" />
                <stop offset="50%" stopColor="#ff2a85" />
                <stop offset="100%" stopColor="#9333ea" stopOpacity="0.15" />
              </linearGradient>
            </defs>
            <circle
              cx="120"
              cy="120"
              r="108"
              fill="none"
              stroke="url(#sq-ring-red)"
              strokeWidth="2.5"
              strokeDasharray="170 60 36 52"
              strokeLinecap="round"
            />
            <circle cx="120" cy="12" r="4.5" fill="#ff1e56" />
            <circle cx="228" cy="120" r="3.5" fill="#ff2a85" />
          </svg>

          {/* Orbit Ring 2 — Electric Neon Cyan & Ultraviolet Tilted Ellipse */}
          <svg
            aria-hidden="true"
            viewBox="0 0 240 240"
            className="sq-orbit-ccw pointer-events-none absolute inset-3 h-[calc(100%-1.5rem)] w-[calc(100%-1.5rem)]"
          >
            <defs>
              <linearGradient id="sq-ring-neon" x1="100%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#00f5ff" />
                <stop offset="52%" stopColor="#a855f7" />
                <stop offset="100%" stopColor="#ff1e56" stopOpacity="0.2" />
              </linearGradient>
            </defs>
            <circle
              cx="120"
              cy="120"
              r="98"
              fill="none"
              stroke="url(#sq-ring-neon)"
              strokeWidth="3"
              strokeDasharray="135 55 85 45"
              strokeLinecap="round"
            />
            <circle cx="120" cy="22" r="4" fill="#00f5ff" />
            <circle cx="22" cy="120" r="3.5" fill="#c084fc" />
          </svg>

          {/* Orbit Ring 3 — Sacred Prism Diamond / Hex Energy Frame */}
          <svg
            aria-hidden="true"
            viewBox="0 0 200 200"
            className="sq-prism-spin pointer-events-none absolute inset-7 h-[calc(100%-3.5rem)] w-[calc(100%-3.5rem)]"
          >
            <defs>
              <linearGradient id="sq-prism-stroke" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#ff1e56" />
                <stop offset="50%" stopColor="#00f5ff" />
                <stop offset="100%" stopColor="#a855f7" />
              </linearGradient>
            </defs>
            <polygon
              points="100,12 178,56 178,144 100,188 22,144 22,56"
              fill="none"
              stroke="url(#sq-prism-stroke)"
              strokeWidth="1.6"
              strokeOpacity="0.72"
            />
            <polygon
              points="100,26 164,100 100,174 36,100"
              fill="none"
              stroke="url(#sq-prism-stroke)"
              strokeWidth="1.2"
              strokeOpacity="0.5"
            />
          </svg>

          {/* Center Levitating App Emblem */}
          <div className="sq-core-pulse relative flex h-24 w-24 items-center justify-center rounded-[28px] p-[2.5px] shadow-[0_0_45px_rgba(255,30,86,0.45),0_0_75px_rgba(147,51,234,0.48),0_0_32px_rgba(0,245,255,0.35)]">
            <div
              aria-hidden="true"
              className="sq-conic-prism absolute inset-0 rounded-[28px]"
            />
            <div className="relative flex h-full w-full items-center justify-center rounded-[26px] bg-[#0a051e]/90 p-2 backdrop-blur-md">
              <StudyQuizLogoMark className="h-16 w-16 rounded-2xl shadow-[0_0_24px_rgba(0,245,255,0.45)]" />
            </div>
          </div>
        </div>

        {/* Brand Wordmark with Liquid Crimson · Neon · Purple Shimmer */}
        <h1 className="sq-brand-shimmer mt-5 font-display text-3xl font-bold tracking-tight sm:text-4xl">
          StudyQuiz AI
        </h1>

        {/* Clean Unboxed Subtitle + Sweeping Plasma Progress Bar */}
        <p className="mt-2 text-xs font-medium tracking-wide text-indigo-100/80 sm:text-sm">
          {message}
        </p>

        <div className="relative mt-5 h-1.5 w-52 overflow-hidden rounded-full bg-white/10 sm:w-64">
          <div className="sq-plasma-bar absolute inset-y-0 left-0 w-1/2 rounded-full" />
        </div>
      </div>
    </div>
  );
}
