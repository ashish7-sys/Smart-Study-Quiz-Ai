import React, { useEffect, useRef } from 'react';
import type { NeonWaveSettings } from '../utils/neonWaveSettings';

interface NeonWaveTouchOverlayProps {
  /** Strictly true when inside QuizRunner / active CBT exam so waves are completely disabled */
  disabled: boolean;
  /** Current active tab/view key so .glow-target rects recache smoothly on navigation */
  routeKey: string;
  settings: NeonWaveSettings;
}

type RgbTuple = readonly [number, number, number];

interface CachedTarget {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  r: number;
}

interface WaveInstance {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  speed: number;
  width: number;
  strength: number;
  phase: number;
  colors: RgbTuple[];
  born: number;
}

// Unified 16-color neon RGB pool (pre-parsed tuples — zero hex parsing in RAF)
const MASTER_RGB_POOL: readonly RgbTuple[] = [
  [34, 255, 102],  // Neon Green
  [0, 229, 255],   // Electric Cyan
  [0, 245, 212],   // Aqua
  [59, 130, 246],  // Royal Blue
  [168, 85, 247],  // Vivid Violet
  [241, 91, 181],  // Hot Pink
  [255, 42, 109],  // Neon Rose
  [255, 0, 110],   // Magenta
  [255, 42, 42],   // Crimson
  [255, 107, 0],   // Blaze Orange
  [255, 136, 0],   // Amber
  [250, 204, 21],  // Gold
  [255, 230, 0],   // Lemon
  [163, 230, 53],  // Lime
  [16, 185, 129],  // Emerald
  [56, 189, 248],  // Sky
];

const ARC_SEGMENTS = 16;
const SEG_ANGLE = (Math.PI * 2) / ARC_SEGMENTS;
const MAX_WAVES = 8;

function getShuffledRgbPalette(): RgbTuple[] {
  const arr = MASTER_RGB_POOL.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function traceRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export const NeonWaveTouchOverlay: React.FC<NeonWaveTouchOverlayProps> = ({
  disabled,
  routeKey,
  settings,
}) => {
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const glowCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const settingsRef = useRef(settings);
  const activeRef = useRef(!disabled && settings.enabled);

  useEffect(() => {
    settingsRef.current = settings;
    activeRef.current = !disabled && settings.enabled;
  }, [disabled, settings]);

  useEffect(() => {
    const bgCanvas = bgCanvasRef.current;
    const glowCanvas = glowCanvasRef.current;
    if (!bgCanvas || !glowCanvas) return;

    const bgCtx = bgCanvas.getContext('2d');
    const glowCtx = glowCanvas.getContext('2d');
    if (!bgCtx || !glowCtx) return;

    let dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    let vw = window.innerWidth;
    let vh = window.innerHeight;
    let rafId: number | null = null;
    let lastFrameTime = 0;
    let waves: WaveInstance[] = [];
    let targets: CachedTarget[] = [];
    let isDragging = false;
    let lastDragX = 0;
    let lastDragY = 0;
    let lastDragTime = 0;
    let audioCtx: AudioContext | null = null;
    let scrollThrottleTimer: number | null = null;
    let recacheTimer: number | null = null;

    const clearBoth = () => {
      bgCtx.clearRect(0, 0, vw, vh);
      glowCtx.clearRect(0, 0, vw, vh);
    };

    const sleepLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

function isInsideQuizSection(el: Element | null): boolean {
  if (!el) return false;
  return Boolean(
    el.closest(
      '[data-quiz-section], [data-quiz-runner], #quiz-runner, .quiz-runner-container, [data-quiz-active]'
    )
  );
}

    const cacheTargets = () => {
      if (!activeRef.current) {
        targets = [];
        return;
      }
      const els = document.querySelectorAll<HTMLElement>(
        '.glow-target, button, [role="button"], a[href], .glass-card, input, select, textarea'
      );
      const next: CachedTarget[] = [];
      for (let i = 0; i < els.length; i += 1) {
        const el = els[i];
        if (isInsideQuizSection(el)) continue;
        const rect = el.getBoundingClientRect();
        if (
          rect.width >= 24 &&
          rect.height >= 20 &&
          rect.width <= vw * 0.98 &&
          rect.height <= vh * 0.95 &&
          rect.bottom > 0 &&
          rect.top < vh
        ) {
          const computed = window.getComputedStyle(el);
          const borderR =
            parseFloat(computed.borderRadius) || parseFloat(el.dataset.radius || '14') || 12;
          next.push({
            x: rect.left,
            y: rect.top,
            w: rect.width,
            h: rect.height,
            cx: rect.left + rect.width * 0.5,
            cy: rect.top + rect.height * 0.5,
            r: Math.min(borderR, 28),
          });
          if (next.length >= 64) break;
        }
      }
      targets = next;
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      vw = window.innerWidth;
      vh = window.innerHeight;

      bgCanvas.width = Math.floor(vw * dpr);
      bgCanvas.height = Math.floor(vh * dpr);
      bgCanvas.style.width = `${vw}px`;
      bgCanvas.style.height = `${vh}px`;
      bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

      glowCanvas.width = Math.floor(vw * dpr);
      glowCanvas.height = Math.floor(vh * dpr);
      glowCanvas.style.width = `${vw}px`;
      glowCanvas.style.height = `${vh}px`;
      glowCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

      cacheTargets();
    };

    const playTapSound = (x: number) => {
      if (!settingsRef.current.sound || !activeRef.current) return;
      try {
        if (!audioCtx) {
          const AC =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AC) audioCtx = new AC();
        }
        if (!audioCtx) return;
        if (audioCtx.state === 'suspended') void audioCtx.resume();
        const now = audioCtx.currentTime;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        const freq = 280 + (x / Math.max(vw, 1)) * 340;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.38, now + 0.11);
        gain.gain.setValueAtTime(0.055, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.14);
      } catch {
        // Ignore audio errors
      }
    };

    const renderFrame = (now: number) => {
      if (!activeRef.current) {
        waves = [];
        clearBoth();
        sleepLoop();
        return;
      }

      const dt = Math.max(0, Math.min((now - lastFrameTime) / 1000, 0.05));
      lastFrameTime = now;
      clearBoth();

      const alive: WaveInstance[] = [];
      for (let i = 0; i < waves.length; i += 1) {
        const w = waves[i];
        w.radius += w.speed * dt;
        if (w.radius < w.maxRadius) alive.push(w);
      }
      waves = alive;

      // Auto-sleep when idle (0% CPU/battery)
      if (waves.length === 0) {
        sleepLoop();
        return;
      }

      const glowIntensity = settingsRef.current.glowIntensity;
      bgCtx.save();
      bgCtx.globalCompositeOperation = 'lighter';
      bgCtx.lineCap = 'butt';

      glowCtx.save();
      glowCtx.globalCompositeOperation = 'lighter';

      for (let i = 0; i < waves.length; i += 1) {
        const w = waves[i];
        const progress = w.radius / w.maxRadius;
        const fade = Math.pow(1 - progress, 1.25) * w.strength * glowIntensity;
        if (fade <= 0.015) continue;

        const colors = w.colors;
        const colorCount = colors.length;
        const ringAlpha = Math.min(fade, 1.25);

        if (w.radius <= 0.5) continue;

        // Brief touch-origin spark flash
        const age = Math.max(0, (now - w.born) / 1000);
        if (age < 0.18) {
          const sparkFade = (1 - age / 0.18) * ringAlpha;
          const sc = colors[0];
          bgCtx.beginPath();
          bgCtx.arc(w.x, w.y, 10 + age * 95, 0, Math.PI * 2);
          bgCtx.fillStyle = `rgba(${sc[0]},${sc[1]},${sc[2]},${(0.32 * sparkFade).toFixed(3)})`;
          bgCtx.fill();
        }

        // 16-segment all-color expanding ring
        const trailR = Math.max(2, w.radius - w.width * 0.3);
        for (let s = 0; s < ARC_SEGMENTS; s += 1) {
          const c = colors[s % colorCount];
          const a0 = w.phase + s * SEG_ANGLE;
          const a1 = a0 + SEG_ANGLE + 0.025;

          bgCtx.beginPath();
          bgCtx.arc(w.x, w.y, trailR, a0, a1);
          bgCtx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${Math.min(0.2 * ringAlpha, 0.34).toFixed(3)})`;
          bgCtx.lineWidth = Math.max(12, w.width * 0.72);
          bgCtx.stroke();

          bgCtx.beginPath();
          bgCtx.arc(w.x, w.y, w.radius, a0, a1);
          bgCtx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${Math.min(0.42 * ringAlpha, 0.62).toFixed(3)})`;
          bgCtx.lineWidth = 11;
          bgCtx.stroke();

          bgCtx.beginPath();
          bgCtx.arc(w.x, w.y, w.radius, a0, a1);
          bgCtx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${Math.min(0.88 * ringAlpha, 0.96).toFixed(3)})`;
          bgCtx.lineWidth = 3.0;
          bgCtx.stroke();
        }

        bgCtx.beginPath();
        bgCtx.arc(w.x, w.y, w.radius, 0, Math.PI * 2);
        bgCtx.strokeStyle = `rgba(255,255,255,${Math.min(0.4 * ringAlpha, 0.52).toFixed(3)})`;
        bgCtx.lineWidth = 1.1;
        bgCtx.stroke();

        // 4-Pass Additive LED Button Borders
        const innerR = Math.max(0, w.radius - w.width);
        const outerR = w.radius + w.width * 0.25;
        const bandCenter = w.radius - w.width * 0.22;
        const bandSpan = w.width * 0.85;

        for (let t = 0; t < targets.length; t += 1) {
          const b = targets[t];
          const dx = Math.max(b.x - w.x, 0, w.x - (b.x + b.w));
          const dy = Math.max(b.y - w.y, 0, w.y - (b.y + b.h));
          if (Math.hypot(dx, dy) > outerR) continue;

          const fdx = Math.max(Math.abs(w.x - b.x), Math.abs(w.x - (b.x + b.w)));
          const fdy = Math.max(Math.abs(w.y - b.y), Math.abs(w.y - (b.y + b.h)));
          if (Math.hypot(fdx, fdy) < innerR) continue;

          const centerDist = Math.hypot(b.cx - w.x, b.cy - w.y);
          const bandDist = Math.abs(centerDist - bandCenter);
          if (bandDist >= bandSpan) continue;

          const intensity = Math.min(1.25, (1 - bandDist / bandSpan) * 1.35) * fade;
          if (intensity <= 0.03) continue;

          const angle = Math.atan2(b.cy - w.y, b.cx - w.x) - w.phase;
          const norm = (((angle / (Math.PI * 2)) % 1) + 1) % 1;
          const col = colors[Math.floor(norm * colorCount) % colorCount];

          traceRoundRect(glowCtx, b.x, b.y, b.w, b.h, b.r);

          glowCtx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${Math.min(0.15 * intensity, 0.26).toFixed(3)})`;
          glowCtx.lineWidth = 18;
          glowCtx.stroke();

          glowCtx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${Math.min(0.36 * intensity, 0.56).toFixed(3)})`;
          glowCtx.lineWidth = 9;
          glowCtx.stroke();

          glowCtx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${Math.min(0.98 * intensity, 1.0).toFixed(3)})`;
          glowCtx.lineWidth = 3.2;
          glowCtx.stroke();

          glowCtx.strokeStyle = `rgba(255,255,255,${Math.min(0.75 * intensity, 0.86).toFixed(3)})`;
          glowCtx.lineWidth = 1.1;
          glowCtx.stroke();

          glowCtx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${Math.min(0.2 * intensity, 0.28).toFixed(3)})`;
          glowCtx.fill();
        }
      }

      bgCtx.restore();
      glowCtx.restore();
      rafId = requestAnimationFrame(renderFrame);
    };

    const wakeLoop = () => {
      if (rafId !== null || !activeRef.current) return;
      lastFrameTime = performance.now();
      rafId = requestAnimationFrame(renderFrame);
    };

    const spawnWave = (x: number, y: number, strength = 1.0, widthScale = 1.0) => {
      if (!activeRef.current) return;
      if (targets.length === 0) cacheTargets();
      const cfg = settingsRef.current;
      const wWidth = cfg.waveWidth * widthScale;
      const maxDist = Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y)) + wWidth * 1.15;

      waves.push({
        x,
        y,
        radius: 6,
        maxRadius: maxDist,
        speed: cfg.speed,
        width: wWidth,
        strength,
        phase: Math.random() * Math.PI * 2,
        colors: getShuffledRgbPalette(),
        born: performance.now(),
      });

      if (waves.length > MAX_WAVES) waves.shift();
      wakeLoop();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!activeRef.current) return;
      if (isInsideQuizSection(e.target as Element)) return;
      isDragging = true;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      lastDragTime = performance.now();
      spawnWave(e.clientX, e.clientY, 1.05, 1.0);
      playTapSound(e.clientX);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!activeRef.current || !isDragging || !settingsRef.current.dragTrail) return;
      if (isInsideQuizSection(e.target as Element)) return;
      const now = performance.now();
      const dist = Math.hypot(e.clientX - lastDragX, e.clientY - lastDragY);
      if (dist > 46 && now - lastDragTime > 85) {
        lastDragX = e.clientX;
        lastDragY = e.clientY;
        lastDragTime = now;
        spawnWave(e.clientX, e.clientY, 0.78, 0.84);
      }
    };

    const stopDrag = () => {
      isDragging = false;
    };

    const onScroll = () => {
      if (scrollThrottleTimer !== null) return;
      scrollThrottleTimer = window.setTimeout(() => {
        scrollThrottleTimer = null;
        cacheTargets();
      }, 90);
    };

    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true, capture: true });
    window.addEventListener('pointerup', stopDrag, { passive: true, capture: true });
    window.addEventListener('pointercancel', stopDrag, { passive: true, capture: true });

    let autoTimer: number | null = null;
    if (!disabled && settings.enabled && settings.autoPulse) {
      autoTimer = window.setInterval(() => {
        if (!activeRef.current || targets.length === 0) return;
        const t = targets[Math.floor(Math.random() * targets.length)];
        spawnWave(t.cx, t.cy, 0.92, 1.0);
      }, 2400);
    }

    // Recache targets shortly after route/tab change or lazy chunk mount
    recacheTimer = window.setTimeout(cacheTargets, 140);
    const lateRecacheTimer = window.setTimeout(cacheTargets, 480);

    return () => {
      sleepLoop();
      clearBoth();
      if (autoTimer !== null) window.clearInterval(autoTimer);
      if (scrollThrottleTimer !== null) window.clearTimeout(scrollThrottleTimer);
      if (recacheTimer !== null) window.clearTimeout(recacheTimer);
      window.clearTimeout(lateRecacheTimer);
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', stopDrag, true);
      window.removeEventListener('pointercancel', stopDrag, true);
    };
  }, [disabled, routeKey, settings.enabled, settings.autoPulse]);

  if (disabled || !settings.enabled) return null;

  return (
    <>
      <canvas
        ref={bgCanvasRef}
        data-testid="neon-wave-bg-canvas"
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[85] h-full w-full"
        style={{ willChange: 'contents', transform: 'translateZ(0)', mixBlendMode: 'screen' }}
      />
      <canvas
        ref={glowCanvasRef}
        data-testid="neon-wave-glow-canvas"
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[86] h-full w-full"
        style={{ willChange: 'contents', transform: 'translateZ(0)', mixBlendMode: 'screen' }}
      />
    </>
  );
};
