import React, { useEffect, useRef, useState } from 'react';

interface StudyQuizLoadingScreenProps {
  message?: string;
  exiting?: boolean;
  fullscreen?: boolean;
  readyToFinish?: boolean;
  onFinish?: () => void;
}

const DURATION_MS = 4400;
const FADE_OUT_MS = 350;

interface BgStar {
  x: number;
  y: number;
  r: number;
  phase: number;
  speed: number;
  color: string;
}

interface WarpStar {
  angle: number;
  speed: number;
  seed: number;
  color: [number, number, number];
  width: number;
}

interface BurstSpark {
  angle: number;
  maxDist: number;
  size: number;
  color: [number, number, number];
  drag: number;
}

interface AmbientEmber {
  x: number;
  y: number;
  vy: number;
  sway: number;
  phase: number;
  r: number;
  color: [number, number, number];
}

interface IntroSceneData {
  bgStars: BgStar[];
  warpStars: WarpStar[];
  burstSparks: BurstSpark[];
  ambientEmbers: AmbientEmber[];
  electricSeeds: number[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function smooth(x: number): number {
  const v = clamp(x, 0, 1);
  return v * v * (3 - 2 * v);
}

function easeOutCubic(x: number): number {
  const v = clamp(x, 0, 1);
  return 1 - Math.pow(1 - v, 3);
}

function easeOutExpo(x: number): number {
  const v = clamp(x, 0, 1);
  return v === 1 ? 1 : 1 - Math.pow(2, -10 * v);
}

function easeOutBack(x: number): number {
  const v = clamp(x, 0, 1);
  const c1 = 1.85;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(v - 1, 3) + c1 * Math.pow(v - 1, 2);
}

function buildFeatheredLogo(img: HTMLImageElement): HTMLCanvasElement | null {
  const size = 820;
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const octx = off.getContext('2d');
  if (!octx) return null;
  octx.drawImage(img, 0, 0, size, size);
  octx.globalCompositeOperation = 'destination-in';
  const mask = octx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.39,
    size / 2,
    size / 2,
    size * 0.5
  );
  mask.addColorStop(0, 'rgba(0,0,0,1)');
  mask.addColorStop(0.78, 'rgba(0,0,0,1)');
  mask.addColorStop(1, 'rgba(0,0,0,0)');
  octx.fillStyle = mask;
  octx.fillRect(0, 0, size, size);
  return off;
}

function drawRoundedRectPath(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + radius, y);
  c.lineTo(x + w - radius, y);
  c.quadraticCurveTo(x + w, y, x + w, y + radius);
  c.lineTo(x + w, y + h - radius);
  c.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  c.lineTo(x + radius, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - radius);
  c.lineTo(x, y + radius);
  c.quadraticCurveTo(x, y, x + radius, y);
  c.closePath();
}

function drawFourPointStar(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number
): void {
  if (alpha <= 0.01 || r <= 0.5) return;
  c.save();
  c.translate(x, y);
  c.globalAlpha = alpha;
  c.fillStyle = color;
  c.shadowColor = color;
  c.shadowBlur = r * 1.4;
  c.beginPath();
  c.moveTo(0, -r);
  c.quadraticCurveTo(0, 0, r, 0);
  c.quadraticCurveTo(0, 0, 0, r);
  c.quadraticCurveTo(0, 0, -r, 0);
  c.quadraticCurveTo(0, 0, 0, -r);
  c.closePath();
  c.fill();
  c.restore();
}

function draw3DOrbit(
  c: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  tiltRad: number,
  cometAngle: number,
  isBack: boolean,
  rgb: [number, number, number],
  alpha: number,
  lineWidth: number
): void {
  if (alpha <= 0.01) return;
  c.save();
  c.translate(cx, cy);
  c.rotate(tiltRad);

  const startA = isBack ? Math.PI : 0;
  const endA = isBack ? Math.PI * 2 : Math.PI;

  c.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha * (isBack ? 0.42 : 0.9)})`;
  c.lineWidth = isBack ? lineWidth * 0.8 : lineWidth;
  c.lineCap = 'round';
  c.shadowColor = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  c.shadowBlur = isBack ? 10 : 22;
  c.beginPath();
  c.ellipse(0, 0, rx, ry, 0, startA, endA);
  c.stroke();

  const normAngle = ((cometAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const cometInHalf = isBack ? normAngle >= Math.PI : normAngle < Math.PI;
  if (cometInHalf) {
    for (let s = 1; s <= 10; s++) {
      const a1 = cometAngle - (s - 1) * 0.065;
      const a2 = cometAngle - s * 0.065;
      const tAlpha = alpha * (1 - s / 11) * 0.85;
      c.strokeStyle = `rgba(255, 255, 255, ${tAlpha})`;
      c.lineWidth = (1 - s / 12) * (lineWidth * 1.45);
      c.beginPath();
      c.moveTo(Math.cos(a1) * rx, Math.sin(a1) * ry);
      c.lineTo(Math.cos(a2) * rx, Math.sin(a2) * ry);
      c.stroke();
    }
    const ox = Math.cos(cometAngle) * rx;
    const oy = Math.sin(cometAngle) * ry;
    c.fillStyle = '#ffffff';
    c.shadowColor = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
    c.shadowBlur = 24;
    c.beginPath();
    c.arc(ox, oy, isBack ? 5.5 : 8.5, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

function drawLightningArc(
  c: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  baseAngle: number,
  span: number,
  jitterSeed: number,
  color: string,
  alpha: number
): void {
  if (alpha <= 0.02) return;
  c.save();
  c.strokeStyle = color;
  c.globalAlpha = alpha;
  c.lineWidth = 3;
  c.lineCap = 'round';
  c.shadowColor = color;
  c.shadowBlur = 18;
  c.beginPath();
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = baseAngle + t * span;
    const jag = i === 0 || i === steps ? 0 : Math.sin(jitterSeed * 37 + i * 11.7) * 26;
    const rr = r + jag;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  }
  c.stroke();
  c.restore();
}

function initSceneData(): IntroSceneData {
  const palette: Array<[number, number, number]> = [
    [0, 229, 255],
    [139, 92, 246],
    [255, 200, 44],
    [255, 255, 255],
  ];
  const bgStars: BgStar[] = Array.from({ length: 75 }, (_, i) => ({
    x: Math.random() * 1080,
    y: Math.random() * 1920,
    r: 0.9 + Math.random() * 2.2,
    phase: Math.random() * Math.PI * 2,
    speed: 2 + Math.random() * 4,
    color: i % 3 === 0 ? '#00e5ff' : i % 3 === 1 ? '#ffc82c' : '#c4b5fd',
  }));
  const warpStars: WarpStar[] = Array.from({ length: 110 }, (_, i) => ({
    angle: Math.random() * Math.PI * 2,
    speed: 0.7 + Math.random() * 1.5,
    seed: Math.random(),
    color: palette[i % palette.length],
    width: 1.5 + Math.random() * 3.5,
  }));
  const burstSparks: BurstSpark[] = Array.from({ length: 85 }, (_, i) => ({
    angle: Math.random() * Math.PI * 2,
    maxDist: 280 + Math.random() * 440,
    size: 2.5 + Math.random() * 6,
    color: palette[i % palette.length],
    drag: 0.7 + Math.random() * 0.5,
  }));
  const ambientEmbers: AmbientEmber[] = Array.from({ length: 42 }, (_, i) => ({
    x: Math.random() * 1080,
    y: Math.random() * 1920,
    vy: 40 + Math.random() * 90,
    sway: 18 + Math.random() * 35,
    phase: Math.random() * Math.PI * 2,
    r: 1.8 + Math.random() * 3.8,
    color: palette[i % 3],
  }));
  const electricSeeds = [0.2, 1.3, 2.5, 3.8, 5.1];
  return { bgStars, warpStars, burstSparks, ambientEmbers, electricSeeds };
}

function drawLogoFallback(
  ctx: CanvasRenderingContext2D,
  cx: number,
  logoCy: number,
  logoR: number,
  alpha: number
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  const grad = ctx.createRadialGradient(cx, logoCy, logoR * 0.1, cx, logoCy, logoR * 0.9);
  grad.addColorStop(0, '#1e1b4b');
  grad.addColorStop(0.65, '#0b0829');
  grad.addColorStop(1, 'rgba(6,5,28,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, logoCy, logoR * 0.9, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(0, 229, 255, 0.75)';
  ctx.lineWidth = 6;
  ctx.shadowColor = '#00e5ff';
  ctx.shadowBlur = 24;
  ctx.beginPath();
  ctx.arc(cx, logoCy, logoR * 0.52, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  p: number,
  scene: IntroSceneData,
  featheredLogo: HTMLCanvasElement | null,
  reducedMotion: boolean
): void {
  const cw = canvas.width;
  const ch = canvas.height;
  if (cw === 0 || ch === 0) return;

  // Responsive uniform scale: fit logical 1080x1920 stage cleanly on both mobile and desktop
  const scale = Math.min(cw / 1080, ch / 1920);
  const w = cw / scale;
  const h = ch / scale;
  const cx = w / 2;
  const cy = h * 0.44;

  let camScale = 1;
  if (!reducedMotion) {
    if (p < 0.22) {
      camScale = 1 + (p / 0.22) * 0.06;
    } else if (p < 0.36) {
      const settle = easeOutCubic((p - 0.22) / 0.14);
      camScale = 1.06 - settle * 0.06;
    } else {
      camScale = 1 + Math.sin((p - 0.36) * Math.PI * 2) * 0.012;
    }
  }

  let shakeX = 0;
  let shakeY = 0;
  if (!reducedMotion && p > 0.215 && p < 0.33) {
    const decay = Math.pow(1 - (p - 0.215) / 0.115, 1.8);
    shakeX = Math.sin(p * 340) * 22 * decay;
    shakeY = Math.cos(p * 410) * 18 * decay;
  }

  ctx.save();
  ctx.scale(scale, scale);

  // 1. Deep cosmic background
  const bgGrad = ctx.createRadialGradient(cx, cy, 30, cx, cy, Math.max(w, h) * 0.92);
  bgGrad.addColorStop(0, '#100d38');
  bgGrad.addColorStop(0.48, '#06051c');
  bgGrad.addColorStop(1, '#02020b');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  ctx.translate(cx + shakeX, cy + shakeY);
  ctx.scale(camScale, camScale);
  ctx.translate(-cx, -cy);

  // 2. Twinkling stars & rising embers
  const starAlpha = smooth((p - 0.18) / 0.2);
  if (starAlpha > 0.01) {
    for (const st of scene.bgStars) {
      const tw = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(st.phase + p * Math.PI * 2 * st.speed));
      ctx.globalAlpha = starAlpha * tw * 0.85;
      ctx.fillStyle = st.color;
      ctx.beginPath();
      ctx.arc((st.x / 1080) * w, (st.y / 1920) * h, st.r, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const em of scene.ambientEmbers) {
      const ey = (((em.y - p * em.vy * 4.4) % h) + h) % h;
      const ex = (em.x / 1080) * w + Math.sin(p * Math.PI * 4 + em.phase) * em.sway;
      ctx.globalAlpha = starAlpha * 0.42;
      ctx.fillStyle = `rgb(${em.color[0]},${em.color[1]},${em.color[2]})`;
      ctx.beginPath();
      ctx.arc(ex, ey, em.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // 3. Hyperspace warp-speed star tunnel
  if (!reducedMotion && p < 0.32) {
    const warpAlpha = smooth(p / 0.07) * (1 - smooth((p - 0.21) / 0.11));
    ctx.save();
    ctx.lineCap = 'round';
    for (const ws of scene.warpStars) {
      const depth = (ws.seed + p * 4.2 * ws.speed) % 1;
      const rOuter = depth * depth * Math.max(w, h) * 0.85;
      const streakLen = (18 + depth * 150) * (0.6 + p * 2.5);
      const rInner = Math.max(0, rOuter - streakLen);
      ctx.strokeStyle = `rgba(${ws.color[0]},${ws.color[1]},${ws.color[2]},${warpAlpha * depth * 0.92})`;
      ctx.lineWidth = ws.width * (0.4 + depth);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ws.angle) * rInner, cy + Math.sin(ws.angle) * rInner);
      ctx.lineTo(cx + Math.cos(ws.angle) * rOuter, cy + Math.sin(ws.angle) * rOuter);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4. Core singularity charge & crackling plasma
  if (!reducedMotion && p > 0.04 && p < 0.3) {
    const charge = smooth((p - 0.04) / 0.17);
    const cAlpha = charge * (1 - smooth((p - 0.22) / 0.08));
    const coreR = 20 + charge * 180;
    const cg = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    cg.addColorStop(0, `rgba(255,255,255,${cAlpha})`);
    cg.addColorStop(0.28, `rgba(0,229,255,${0.85 * cAlpha})`);
    cg.addColorStop(0.62, `rgba(139,92,246,${0.42 * cAlpha})`);
    cg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fill();

    const boltStep = Math.floor(p * 65);
    scene.electricSeeds.forEach((seed, i) => {
      drawLightningArc(
        ctx,
        cx,
        cy,
        45 + charge * 95,
        seed + p * 12,
        0.75,
        boltStep + i * 7,
        i % 2 === 0 ? '#00e5ff' : '#ffc82c',
        cAlpha * 0.85
      );
    });
  }

  // 5. Rotating volumetric god-rays
  const rayReveal = smooth((p - 0.21) / 0.14);
  if (rayReveal > 0.01) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(p * Math.PI * 0.42);
    const numRays = 14;
    for (let i = 0; i < numRays; i++) {
      ctx.rotate((Math.PI * 2) / numRays);
      const rayLen = 1080 * (0.68 + 0.08 * Math.sin(p * 12 + i));
      const rayGrad = ctx.createLinearGradient(0, 0, 0, -rayLen);
      if (i % 3 === 0) rayGrad.addColorStop(0, `rgba(0,229,255,${0.2 * rayReveal})`);
      else if (i % 3 === 1) rayGrad.addColorStop(0, `rgba(255,200,44,${0.14 * rayReveal})`);
      else rayGrad.addColorStop(0, `rgba(139,92,246,${0.18 * rayReveal})`);
      rayGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rayGrad;
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      ctx.lineTo(12, 0);
      ctx.lineTo(78, -rayLen);
      ctx.lineTo(-78, -rayLen);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // 6. Dual shockwaves + radial spark burst
  if (!reducedMotion && p > 0.215 && p < 0.65) {
    const t1 = clamp((p - 0.215) / 0.36, 0, 1);
    ctx.save();
    ctx.strokeStyle = `rgba(0,229,255,${0.92 * (1 - t1)})`;
    ctx.lineWidth = 14 * (1 - t1) + 1.5;
    ctx.shadowColor = '#00e5ff';
    ctx.shadowBlur = 28;
    ctx.beginPath();
    ctx.arc(cx, cy, 90 + easeOutExpo(t1) * 600, 0, Math.PI * 2);
    ctx.stroke();

    if (p > 0.25) {
      const t2 = clamp((p - 0.25) / 0.36, 0, 1);
      ctx.strokeStyle = `rgba(255,200,44,${0.78 * (1 - t2)})`;
      ctx.lineWidth = 8 * (1 - t2) + 1;
      ctx.shadowColor = '#ffc82c';
      ctx.shadowBlur = 22;
      ctx.beginPath();
      ctx.arc(cx, cy, 80 + easeOutExpo(t2) * 520, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    const sparkT = clamp((p - 0.215) / 0.4, 0, 1);
    const easeS = easeOutExpo(sparkT);
    for (const sp of scene.burstSparks) {
      const dist = sp.maxDist * easeS * sp.drag;
      const prevDist = Math.max(0, dist - 42 * (1 - sparkT));
      ctx.strokeStyle = `rgba(${sp.color[0]},${sp.color[1]},${sp.color[2]},${(1 - sparkT) * 0.95})`;
      ctx.lineWidth = sp.size * (1 - sparkT * 0.45);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(sp.angle) * prevDist, cy + Math.sin(sp.angle) * prevDist);
      ctx.lineTo(cx + Math.cos(sp.angle) * dist, cy + Math.sin(sp.angle) * dist);
      ctx.stroke();
    }
  }

  // 7. Hero logo + true 3D front/back layered orbital rings
  const popRaw = reducedMotion ? 1 : clamp((p - 0.215) / 0.19, 0, 1);
  const popScale = popRaw > 0 ? easeOutBack(popRaw) : 0;
  const floatY = !reducedMotion && p > 0.38 ? Math.sin((p - 0.38) * Math.PI * 4.2) * 15 : 0;
  const breath = !reducedMotion && p > 0.42 ? 1 + Math.sin((p - 0.42) * Math.PI * 3.8) * 0.016 : 1;
  const logoCy = cy + floatY;
  const logoR = 395 * popScale * breath;

  if (popScale > 0.01) {
    const orbitAlpha = clamp(popRaw * 1.4, 0, 1);
    const cyanOrbitAngle = p * Math.PI * 3.2;
    const goldOrbitAngle = -p * Math.PI * 2.5 + 1.8;

    const backGlow = ctx.createRadialGradient(cx, logoCy, logoR * 0.45, cx, logoCy, logoR * 1.32);
    backGlow.addColorStop(0, 'rgba(0,229,255,0.36)');
    backGlow.addColorStop(0.48, 'rgba(139,92,246,0.28)');
    backGlow.addColorStop(0.8, 'rgba(255,200,44,0.10)');
    backGlow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = backGlow;
    ctx.beginPath();
    ctx.arc(cx, logoCy, logoR * 1.32, 0, Math.PI * 2);
    ctx.fill();

    // Back halves behind logo
    draw3DOrbit(
      ctx,
      cx,
      logoCy,
      logoR * 1.24,
      logoR * 0.4,
      -0.36,
      cyanOrbitAngle,
      true,
      [0, 229, 255],
      orbitAlpha,
      5
    );
    draw3DOrbit(
      ctx,
      cx,
      logoCy,
      logoR * 1.18,
      logoR * 0.36,
      0.42,
      goldOrbitAngle,
      true,
      [255, 200, 44],
      orbitAlpha * 0.92,
      4
    );

    if (featheredLogo) {
      ctx.save();
      ctx.globalAlpha = clamp(popRaw * 1.8, 0, 1);
      ctx.drawImage(featheredLogo, cx - logoR, logoCy - logoR, logoR * 2, logoR * 2);

      // Specular holographic light sweep
      if (!reducedMotion && p > 0.44 && p < 0.7) {
        const sT = (p - 0.44) / 0.26;
        ctx.beginPath();
        ctx.arc(cx, logoCy, logoR * 0.92, 0, Math.PI * 2);
        ctx.clip();
        const sx = cx - logoR * 1.6 + sT * (logoR * 3.2);
        const sGrad = ctx.createLinearGradient(sx - 110, logoCy - logoR, sx + 110, logoCy + logoR);
        sGrad.addColorStop(0, 'rgba(255,255,255,0)');
        sGrad.addColorStop(0.45, 'rgba(255,255,255,0.12)');
        sGrad.addColorStop(0.5, 'rgba(255,255,255,0.44)');
        sGrad.addColorStop(0.55, 'rgba(255,255,255,0.12)');
        sGrad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = sGrad;
        ctx.fillRect(cx - logoR, logoCy - logoR, logoR * 2, logoR * 2);
      }
      ctx.restore();
    } else {
      drawLogoFallback(ctx, cx, logoCy, logoR, clamp(popRaw * 1.6, 0, 1));
    }

    // Front halves in front of logo
    draw3DOrbit(
      ctx,
      cx,
      logoCy,
      logoR * 1.24,
      logoR * 0.4,
      -0.36,
      cyanOrbitAngle,
      false,
      [0, 229, 255],
      orbitAlpha,
      5.5
    );
    draw3DOrbit(
      ctx,
      cx,
      logoCy,
      logoR * 1.18,
      logoR * 0.36,
      0.42,
      goldOrbitAngle,
      false,
      [255, 200, 44],
      orbitAlpha * 0.92,
      4.5
    );

    const sparkReveal = smooth((p - 0.36) / 0.18);
    if (sparkReveal > 0.01) {
      const flares = [
        { x: cx - 340, y: logoCy - 260, r: 26, c: '#00e5ff', ph: 0.3 },
        { x: cx + 355, y: logoCy - 210, r: 22, c: '#ffc82c', ph: 1.7 },
        { x: cx - 320, y: logoCy + 230, r: 18, c: '#c084fc', ph: 2.9 },
        { x: cx + 310, y: logoCy + 260, r: 24, c: '#00e5ff', ph: 4.1 },
      ];
      for (const fl of flares) {
        const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(p * Math.PI * 8 + fl.ph));
        drawFourPointStar(ctx, fl.x, fl.y, fl.r * pulse, fl.c, sparkReveal * pulse);
      }
    }
  }

  // 8. Kinetic tagline & neon launch progress bar (no duplicate giant title text)
  const tagT = reducedMotion ? 1 : easeOutCubic(clamp((p - 0.48) / 0.2, 0, 1));
  const barT = reducedMotion ? 1 : easeOutCubic(clamp((p - 0.54) / 0.36, 0, 1));
  const baseY = cy + 495;

  if (tagT > 0.01) {
    const slideY = (1 - tagT) * 34;
    const beamW = 420 * tagT;
    const beamGrad = ctx.createLinearGradient(cx - beamW / 2, 0, cx + beamW / 2, 0);
    beamGrad.addColorStop(0, 'rgba(0,229,255,0)');
    beamGrad.addColorStop(0.25, '#00e5ff');
    beamGrad.addColorStop(0.5, '#ffc82c');
    beamGrad.addColorStop(0.75, '#a855f7');
    beamGrad.addColorStop(1, 'rgba(168,85,247,0)');

    ctx.save();
    ctx.globalAlpha = tagT;
    ctx.fillStyle = beamGrad;
    ctx.shadowColor = '#00e5ff';
    ctx.shadowBlur = 14;
    ctx.fillRect(cx - beamW / 2, baseY - 42 + slideY * 0.5, beamW, 4);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '800 34px "Plus Jakarta Sans", "Outfit", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,229,255,0.45)';
    ctx.shadowBlur = 16;
    ctx.fillText('LEARN SMARTER  •  QUIZ BETTER', cx, baseY + 14 + slideY);

    const bw = 520;
    const bh = 12;
    const bx = cx - bw / 2;
    const by = baseY + 64 + slideY * 0.4;

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    drawRoundedRectPath(ctx, bx, by, bw, bh, bh / 2);
    ctx.fill();

    if (barT > 0.01) {
      const fillW = Math.max(bh, bw * barT);
      const fGrad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
      fGrad.addColorStop(0, '#00e5ff');
      fGrad.addColorStop(0.55, '#a855f7');
      fGrad.addColorStop(1, '#ffc82c');
      ctx.fillStyle = fGrad;
      ctx.shadowColor = '#00e5ff';
      ctx.shadowBlur = 18;
      drawRoundedRectPath(ctx, bx, by, fillW, bh, bh / 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(bx + fillW - bh / 2, by + bh / 2, bh * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.shadowBlur = 0;
    ctx.font = '600 22px "Plus Jakarta Sans", "Outfit", sans-serif';
    ctx.fillStyle = barT > 0.96 ? '#ffd966' : '#8ef3ff';
    ctx.fillText(barT > 0.96 ? '⚡ READY TO QUIZ' : 'INITIALIZING AI ENGINE...', cx, by + 50);
    ctx.restore();
  }

  // 9. Crisp impact flash
  if (!reducedMotion && p > 0.215 && p < 0.305) {
    const fAlpha = 0.42 * Math.pow(1 - (p - 0.215) / 0.09, 2);
    ctx.fillStyle = `rgba(210, 248, 255, ${fAlpha})`;
    ctx.fillRect(-40, -40, w + 80, h + 80);
  }

  ctx.restore();
}

function createIntroAudioEngine() {
  let audioCtx: AudioContext | null = null;
  const fired = { warp: false, impact: false, sheen: false };

  const getContext = (): AudioContext | null => {
    try {
      if (!audioCtx && typeof window !== 'undefined') {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtor) {
          audioCtx = new AudioCtor();
        }
      }
      if (audioCtx && audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => {});
      }
      return audioCtx && audioCtx.state === 'running' ? audioCtx : null;
    } catch {
      return null;
    }
  };

  const triggerAtProgress = (p: number) => {
    try {
      if (!fired.warp && p >= 0.01) {
        fired.warp = true;
        const ac = getContext();
        if (ac) {
          const now = ac.currentTime;
          const osc = ac.createOscillator();
          const gain = ac.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(110, now);
          osc.frequency.exponentialRampToValueAtTime(520, now + 0.85);
          gain.gain.setValueAtTime(0.0001, now);
          gain.gain.linearRampToValueAtTime(0.045, now + 0.55);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.92);
          osc.connect(gain).connect(ac.destination);
          osc.start(now);
          osc.stop(now + 0.95);
        }
      }

      if (!fired.impact && p >= 0.215) {
        fired.impact = true;
        const ac = getContext();
        if (ac) {
          const now = ac.currentTime;
          // Sub-bass impact drop
          const sub = ac.createOscillator();
          const subGain = ac.createGain();
          sub.type = 'sine';
          sub.frequency.setValueAtTime(135, now);
          sub.frequency.exponentialRampToValueAtTime(42, now + 0.45);
          subGain.gain.setValueAtTime(0.11, now);
          subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);
          sub.connect(subGain).connect(ac.destination);
          sub.start(now);
          sub.stop(now + 0.55);

          // Major-9th crystal chord (C5, E5, G5, B5, D6)
          const notes = [523.25, 659.25, 783.99, 987.77, 1174.66];
          notes.forEach((freq, idx) => {
            const osc = ac.createOscillator();
            const g = ac.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(freq, now + idx * 0.025);
            g.gain.setValueAtTime(0.0001, now + idx * 0.025);
            g.gain.linearRampToValueAtTime(0.022, now + idx * 0.025 + 0.04);
            g.gain.exponentialRampToValueAtTime(0.0001, now + 1.15);
            osc.connect(g).connect(ac.destination);
            osc.start(now + idx * 0.025);
            osc.stop(now + 1.2);
          });
        }
      }

      if (!fired.sheen && p >= 0.46) {
        fired.sheen = true;
        const ac = getContext();
        if (ac) {
          const now = ac.currentTime;
          const osc = ac.createOscillator();
          const g = ac.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(1046.5, now);
          osc.frequency.exponentialRampToValueAtTime(1567.98, now + 0.28);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.linearRampToValueAtTime(0.028, now + 0.05);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
          osc.connect(g).connect(ac.destination);
          osc.start(now);
          osc.stop(now + 0.48);
        }
      }
    } catch {
      // Never block animation on autoplay or Web Audio restrictions
    }
  };

  const dispose = () => {
    try {
      if (audioCtx && audioCtx.state !== 'closed') {
        void audioCtx.close().catch(() => {});
      }
      audioCtx = null;
    } catch {
      // ignore
    }
  };

  return { triggerAtProgress, dispose };
}

export function StudyQuizLoadingScreen({
  message = 'Loading StudyQuiz AI...',
  exiting = false,
  fullscreen = true,
  readyToFinish = true,
  onFinish,
}: StudyQuizLoadingScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const readyRef = useRef<boolean>(readyToFinish);
  const onFinishRef = useRef<(() => void) | undefined>(onFinish);
  const triggerFinishRef = useRef<(() => void) | null>(null);
  const startTimeRef = useRef<number>(Date.now());
  const [internalFadingOut, setInternalFadingOut] = useState(false);

  readyRef.current = readyToFinish;
  onFinishRef.current = onFinish;

  // If readyToFinish resolves after DURATION_MS has already elapsed, finish immediately
  useEffect(() => {
    if (!fullscreen || !readyToFinish) return;
    const elapsed = Date.now() - startTimeRef.current;
    if (elapsed >= DURATION_MS) {
      triggerFinishRef.current?.();
    }
  }, [fullscreen, readyToFinish]);

  useEffect(() => {
    let disposed = false;
    let rafId = 0;
    let fadeTimerId: number | null = null;
    let watchdogTimerId: number | null = null;
    let finishTriggered = false;

    const triggerFinishSequence = () => {
      if (finishTriggered || disposed) return;
      finishTriggered = true;
      setInternalFadingOut(true);
      fadeTimerId = window.setTimeout(() => {
        if (!disposed) {
          onFinishRef.current?.();
        }
      }, FADE_OUT_MS);
    };
    triggerFinishRef.current = triggerFinishSequence;

    // Absolute failsafe watchdog in fullscreen mode: guarantees splash NEVER stalls on a black screen
    if (fullscreen && onFinishRef.current) {
      watchdogTimerId = window.setTimeout(() => {
        triggerFinishSequence();
      }, DURATION_MS + 1200);
    }

    const canvas = canvasRef.current;
    const ctx = canvas ? canvas.getContext('2d') : null;
    if (!canvas || !ctx) {
      if (fullscreen && onFinishRef.current) {
        triggerFinishSequence();
      }
      return () => {
        disposed = true;
        triggerFinishRef.current = null;
        if (fadeTimerId !== null) window.clearTimeout(fadeTimerId);
        if (watchdogTimerId !== null) window.clearTimeout(watchdogTimerId);
      };
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    const scene = initSceneData();
    const audio = fullscreen && !prefersReducedMotion ? createIntroAudioEngine() : null;
    let featheredLogo: HTMLCanvasElement | null = null;

    const logoImg = new Image();
    logoImg.decoding = 'async';
    logoImg.onload = () => {
      if (disposed) return;
      try {
        featheredLogo = buildFeatheredLogo(logoImg);
      } catch {
        featheredLogo = null;
      }
    };
    logoImg.onerror = () => {
      featheredLogo = null;
    };
    logoImg.src = '/logo.png';

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = fullscreen
        ? Math.max(window.innerWidth || document.documentElement.clientWidth || 360, 320)
        : Math.max(canvas.parentElement?.clientWidth || window.innerWidth || 360, 320);
      const cssH = fullscreen
        ? Math.max(window.innerHeight || document.documentElement.clientHeight || 640, 480)
        : Math.max(canvas.parentElement?.clientHeight || (window.innerHeight || 640) * 0.72, 360);
      canvas.width = Math.max(1, Math.floor(cssW * dpr));
      canvas.height = Math.max(1, Math.floor(cssH * dpr));
    };

    resize();
    window.addEventListener('resize', resize);

    const startMs = Date.now();
    startTimeRef.current = startMs;

    const loop = () => {
      if (disposed) return;

      if (canvas.width < 10 || canvas.height < 10) {
        resize();
      }

      const elapsed = Math.max(0, Date.now() - startMs);
      const rawP = prefersReducedMotion ? 1 : elapsed / DURATION_MS;

      // In inline non-fullscreen loader mode (no onFinish), loop gently after settling at heroic phase
      let p = clamp(rawP, 0, 1);
      if (!fullscreen && rawP > 1) {
        p = 0.78 + ((rawP - 1) % 0.22);
      }

      if (audio) {
        audio.triggerAtProgress(p);
      }

      try {
        drawFrame(ctx, canvas, p, scene, featheredLogo, prefersReducedMotion);
      } catch {
        // Never allow a WebView canvas quirk to freeze the splash loop
      }

      if (fullscreen && onFinishRef.current) {
        if ((prefersReducedMotion || elapsed >= DURATION_MS) && readyRef.current) {
          triggerFinishSequence();
        }
      }

      if (!finishTriggered || rawP < 1.15) {
        rafId = window.requestAnimationFrame(loop);
      }
    };

    rafId = window.requestAnimationFrame(loop);

    return () => {
      disposed = true;
      triggerFinishRef.current = null;
      window.removeEventListener('resize', resize);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (fadeTimerId !== null) window.clearTimeout(fadeTimerId);
      if (watchdogTimerId !== null) window.clearTimeout(watchdogTimerId);
      audio?.dispose();
    };
  }, [fullscreen]);

  const isFadingOut = exiting || internalFadingOut;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={message}
      onClick={() => {
        if (fullscreen && readyRef.current && Date.now() - startTimeRef.current >= 1400) {
          triggerFinishRef.current?.();
        }
      }}
      className={`${
        fullscreen ? 'fixed inset-0 z-[120]' : 'relative min-h-[72vh] w-full'
      } overflow-hidden bg-[#02020b] transition-opacity duration-[350ms] ease-out ${
        isFadingOut ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="block h-full w-full"
      />
    </div>
  );
}
