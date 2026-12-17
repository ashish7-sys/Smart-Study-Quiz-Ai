# StudyQuiz AI — Neon Wave Touch Integration (Prompt + TypeScript Code)

> **How to use in Google AI Studio:**
> Copy and paste this entire file (or attach it) into Google AI Studio. The prompt at the top is flexible so AI Studio inspects your live repo (`src/App.tsx`, `src/components/SettingsView.tsx`, `src/components/HomeDashboard.tsx`, `src/components/BottomNav.tsx`, etc.) and integrates the 60fps all-color Neon Wave Touch engine cleanly without breaking any existing features.

---

## 1. Flexible Google AI Studio Prompt (Copy & Paste)

```text
Add our upgraded 60fps "Neon Wave Touch" (Desh Hindi Keyboard-style touch-triggered radial RGB light wave + glowing LED button borders) across StudyQuiz AI (100% TypeScript/React) without changing our existing dark purple/navy UI theme or layout.

Flexible Integration Rules:
- Automatically locate the matching files in this repo (`src/App.tsx`, `src/components/SettingsView.tsx`, `src/components/HomeDashboard.tsx`, `src/components/BottomNav.tsx`, `src/components/MyQuizzesView.tsx`, `src/components/SubjectsWorkspace.tsx`, `src/components/WeakBankView.tsx`, `src/components/AiStudyChatView.tsx`, etc.) and adapt imports, state, and classes cleanly.

Implement these exact requirements:

1. Unified All-Color Random Shuffle (No Manual Theme Picker):
- Merge all vibrant neon colors into a single pre-parsed 16-color RGB tuple pool.
- On EVERY touch/tap wave, run a Fisher-Yates shuffle on the 16 colors so all colors appear together randomly arranged around 360° (both on the 16-segment expanding ring and on directional `.glow-target` button borders).

2. Strictly Disabled Inside Quiz Mode (Active Everywhere Else):
- Pass `disabled={activeTab === 'quiz'}` (or whenever `QuizRunner` is open) to `<NeonWaveTouchOverlay />`.
- When `disabled === true`, immediately clear both canvases, cancel `requestAnimationFrame`, and ignore all pointer events so the CBT exam screen stays 100% distraction-free.
- Automatically resume on Home, My Quizzes, Subjects, Weak Bank, AI Chat, Analytics, Flashcards, Video Study, and Settings.

3. Silky 60fps Mobile Performance (Zero Lag):
- Use two fixed `pointer-events-none` `<canvas>` layers (`bgCanvas` behind UI, `glowCanvas` above UI).
- Cap `devicePixelRatio` at `1.25` and cap simultaneous waves at `8`.
- NEVER use `ctx.shadowBlur` or per-button `createRadialGradient()`. Use the 4-pass additive (`globalCompositeOperation = 'lighter'`) rounded-rect LED stroke glow.
- Auto-sleeping `requestAnimationFrame` loop: automatically sleep at 0% CPU when `waves.length === 0`, and wake immediately on touch.
- Cache `.glow-target` bounding rectangles on resize, scroll, and tab/route changes (never inside `requestAnimationFrame`).

4. Tag Interactive Cards & Buttons with `.glow-target`:
- Add class `glow-target` and `data-radius="16"` (or `"12"` / `"999"` for pills/circles) to main dashboard cards, quiz cards, subject cards, primary action buttons, and bottom nav buttons (do NOT add `.glow-target` inside `QuizRunner.tsx`).

5. Settings Controls (`SettingsView.tsx`):
- Add a compact "Neon Wave Touch" settings card with persisted `localStorage` controls: Master Enable toggle (ON by default), Wave Speed slider (`260–1000 px/s`, default `560`), Wave Width slider (`40–160 px`, default `76`), Glow Intensity slider (`50–180%`, default `125%`), Continuous Drag Trail toggle (ON), Tap Sound toggle (OFF), and Auto Pulse Demo toggle (OFF by default).

Run TypeScript typecheck after integrating and fix any import or type mismatches.
```

---

## 2. TypeScript Settings Helper (`src/utils/neonWaveSettings.ts`)

*Suggested location: `src/utils/neonWaveSettings.ts`*

```ts
export interface NeonWaveSettings {
  enabled: boolean;
  speed: number;         // 260..1000 px/s
  waveWidth: number;     // 40..160 px
  glowIntensity: number; // 0.5..1.8
  dragTrail: boolean;
  sound: boolean;
  autoPulse: boolean;    // OFF by default
}

export const DEFAULT_NEON_WAVE_SETTINGS: NeonWaveSettings = {
  enabled: true,
  speed: 560,
  waveWidth: 76,
  glowIntensity: 1.25,
  dragTrail: true,
  sound: false,
  autoPulse: false,
};

const STORAGE_KEY = 'studyquiz_neon_wave_settings_v1';

export function loadNeonWaveSettings(): NeonWaveSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_NEON_WAVE_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_NEON_WAVE_SETTINGS.enabled,
      speed: typeof parsed.speed === 'number' ? Math.max(260, Math.min(1000, parsed.speed)) : DEFAULT_NEON_WAVE_SETTINGS.speed,
      waveWidth: typeof parsed.waveWidth === 'number' ? Math.max(40, Math.min(160, parsed.waveWidth)) : DEFAULT_NEON_WAVE_SETTINGS.waveWidth,
      glowIntensity: typeof parsed.glowIntensity === 'number' ? Math.max(0.5, Math.min(1.8, parsed.glowIntensity)) : DEFAULT_NEON_WAVE_SETTINGS.glowIntensity,
      dragTrail: typeof parsed.dragTrail === 'boolean' ? parsed.dragTrail : DEFAULT_NEON_WAVE_SETTINGS.dragTrail,
      sound: typeof parsed.sound === 'boolean' ? parsed.sound : DEFAULT_NEON_WAVE_SETTINGS.sound,
      autoPulse: typeof parsed.autoPulse === 'boolean' ? parsed.autoPulse : DEFAULT_NEON_WAVE_SETTINGS.autoPulse,
    };
  } catch {
    return { ...DEFAULT_NEON_WAVE_SETTINGS };
  }
}

export function saveNeonWaveSettings(next: NeonWaveSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}
```

---

## 3. Core 60fps React Canvas Component (`src/components/NeonWaveTouchOverlay.tsx`)

*Suggested location: `src/components/NeonWaveTouchOverlay.tsx`*

```tsx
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

    const cacheTargets = () => {
      if (!activeRef.current) {
        targets = [];
        return;
      }
      const els = document.querySelectorAll<HTMLElement>('.glow-target');
      const next: CachedTarget[] = [];
      for (let i = 0; i < els.length; i += 1) {
        const el = els[i];
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < vh) {
          next.push({
            x: rect.left,
            y: rect.top,
            w: rect.width,
            h: rect.height,
            cx: rect.left + rect.width * 0.5,
            cy: rect.top + rect.height * 0.5,
            r: parseFloat(el.dataset.radius || '14'),
          });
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
          const AC = window.AudioContext || (window as any).webkitAudioContext;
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

      const dt = Math.min((now - lastFrameTime) / 1000, 0.05);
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

        // Brief touch-origin spark flash
        const age = (now - w.born) / 1000;
        if (age < 0.18) {
          const sparkFade = (1 - age / 0.18) * ringAlpha;
          const sc = colors[0];
          bgCtx.beginPath();
          bgCtx.arc(w.x, w.y, 10 + age * 95, 0, Math.PI * 2);
          bgCtx.fillStyle = `rgba(${sc[0]},${sc[1]},${sc[2]},${(0.32 * sparkFade).toFixed(3)})`;
          bgCtx.fill();
        }

        // 16-segment all-color expanding ring
        const trailR = Math.max(2, w.radius - w.width * 0.30);
        for (let s = 0; s < ARC_SEGMENTS; s += 1) {
          const c = colors[s % colorCount];
          const a0 = w.phase + s * SEG_ANGLE;
          const a1 = a0 + SEG_ANGLE + 0.025;

          bgCtx.beginPath();
          bgCtx.arc(w.x, w.y, trailR, a0, a1);
          bgCtx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${Math.min(0.20 * ringAlpha, 0.34).toFixed(3)})`;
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
        bgCtx.strokeStyle = `rgba(255,255,255,${Math.min(0.40 * ringAlpha, 0.52).toFixed(3)})`;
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
          const norm = ((angle / (Math.PI * 2)) % 1 + 1) % 1;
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

          glowCtx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${Math.min(0.20 * intensity, 0.28).toFixed(3)})`;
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
      isDragging = true;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      lastDragTime = performance.now();
      spawnWave(e.clientX, e.clientY, 1.05, 1.0);
      playTapSound(e.clientX);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!activeRef.current || !isDragging || !settingsRef.current.dragTrail) return;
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
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', stopDrag, { passive: true });
    window.addEventListener('pointercancel', stopDrag, { passive: true });

    let autoTimer: number | null = null;
    if (!disabled && settings.enabled && settings.autoPulse) {
      autoTimer = window.setInterval(() => {
        if (!activeRef.current || targets.length === 0) return;
        const t = targets[Math.floor(Math.random() * targets.length)];
        spawnWave(t.cx, t.cy, 0.92, 1.0);
      }, 2400);
    }

    // Recache targets shortly after route/tab change
    const recacheId = window.setTimeout(cacheTargets, 120);

    return () => {
      sleepLoop();
      clearBoth();
      if (autoTimer !== null) window.clearInterval(autoTimer);
      if (scrollThrottleTimer !== null) window.clearTimeout(scrollThrottleTimer);
      window.clearTimeout(recacheId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopDrag);
      window.removeEventListener('pointercancel', stopDrag);
    };
  }, [disabled, routeKey, settings.enabled, settings.autoPulse]);

  if (disabled || !settings.enabled) return null;

  return (
    <>
      <canvas
        ref={bgCanvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[1] h-full w-full"
        style={{ willChange: 'contents', transform: 'translateZ(0)' }}
      />
      <canvas
        ref={glowCanvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[25] h-full w-full"
        style={{ willChange: 'contents', transform: 'translateZ(0)' }}
      />
    </>
  );
};
```

---

## 4. Wiring into `src/App.tsx`

```tsx
import { NeonWaveTouchOverlay } from './components/NeonWaveTouchOverlay';
import {
  loadNeonWaveSettings,
  saveNeonWaveSettings,
  type NeonWaveSettings,
} from './utils/neonWaveSettings';

// Inside App():
const [neonWaveSettings, setNeonWaveSettings] = useState<NeonWaveSettings>(() =>
  loadNeonWaveSettings()
);

const updateNeonWaveSettings = useCallback((patch: Partial<NeonWaveSettings>) => {
  setNeonWaveSettings((prev) => {
    const next = { ...prev, ...patch };
    saveNeonWaveSettings(next);
    return next;
  });
}, []);

// Render near the top of App's root JSX (strictly disabled during QuizRunner):
<NeonWaveTouchOverlay
  disabled={activeTab === 'quiz'}
  routeKey={activeTab}
  settings={neonWaveSettings}
/>
```

Pass `neonWaveSettings` and `updateNeonWaveSettings` into `<SettingsView />` to expose the compact **Neon Wave Touch** controls card (Speed, Width, Intensity, Drag Trail, Sound, Auto Pulse, and Master Enable).
