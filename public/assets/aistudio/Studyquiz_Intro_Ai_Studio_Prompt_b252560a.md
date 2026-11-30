Replace the existing/old intro (splash screen) in our **StudyQuiz AI** app with the upgraded **Studio Intro v2** animation described below.

## Critical Implementation Rules
1. **Replace Only the Old Intro:** Locate the existing intro/splash screen component in this project and replace it with this new intro. Keep all existing app navigation, state transitions, completion callbacks (such as `onFinish` / `onComplete`), and the rest of the app's files, layout, and functionality completely untouched.
2. **Match Our App's Exact Language & Stack (Zero Errors):** Detect the exact programming language and framework used by this project (for example, React + TypeScript + Vite using HTML5 `<canvas>`, plain HTML/JS, or Android/Kotlin). Convert or adapt the reference implementation below cleanly into our app's exact language and framework—or use the HTML5 Canvas code directly inside a typed component if our app is React/TypeScript—making sure there are **zero TypeScript, build, lint, or runtime errors** while keeping the **exact same visual animation, effects, timing, colors, and polish**.
3. **Use Our StudyQuiz AI Mascot Logo:** Use our project's existing StudyQuiz AI logo asset (or the logo image attached/located in the project's assets/public folder). Apply a circular radial feather mask (`destination-in` radial gradient solid from `0` to `0.78`, fading smoothly to `0` at `1.0`) so the dark square edges of the logo melt invisibly into the cosmic background. Include a clean fallback if the image is still loading so nothing breaks or flashes blank.
4. **No Duplicate Big Title Text:** Because the StudyQuiz AI mascot logo already contains the bold "Study Quiz AI" lettering, do **not** add a second giant "STUDYQUIZ AI" heading underneath it. Keep the logo large and centered as the hero, with only the sleek tagline and animated launch progress bar below it.
5. **Responsive, HiDPI & Clean Unmount:** Size the full-screen canvas dynamically to the viewport (`window.innerWidth` × `window.innerHeight`) using `Math.min(window.devicePixelRatio || 1, 2)` and a logical `1080`px width coordinate scale (centering nicely on both mobile portrait and desktop screens). Clean up `requestAnimationFrame`, resize listeners, and any timers cleanly on unmount, and trigger the app's intro-complete callback (with a smooth ~350ms fade-out) right after the 4.4s animation finishes.

---

## Exact Visual & Motion Specification (Duration: 4.40 Seconds)

- **Color Palette (Matching the StudyQuiz AI Logo):**
  - Deep Cosmic Space Background: radial gradient `#100d38` → `#06051c` → `#02020b`
  - Electric Cyan: `#00e5ff` (`rgb(0, 229, 255)`)
  - Neon Purple: `#8b5cf6` (`rgb(139, 92, 246)`)
  - Bright Gold: `#ffc82c` (`rgb(255, 200, 44)`)
  - Pure White: `#ffffff`

- **Camera Dynamics:**
  - `0.00 → 0.22`: Smooth camera zoom-in (`1.00 → 1.06`) during the hyperspace warp charge.
  - `0.215 → 0.33`: Impact micro camera shake (`shakeX = sin(p * 340) * 22 * decay`, `shakeY = cos(p * 410) * 18 * decay` with `decay = (1 - t)^1.8`) while snapping back to `1.00`.
  - `0.36 → 1.00`: Subtle heroic breathing zoom (`1.00 + sin(...) * 0.012`).

- **Choreographed Animation Stages (Normalized Progress `p` from `0.0` to `1.0` over `4400ms`):**
  1. **Hyperspace Warp-Speed Star Tunnel (`0.00 → 0.32`):** 110 streaked stars flying outward from center in cyan, purple, gold, and white, accelerating into the charge core and fading cleanly at impact.
  2. **Core Singularity Charge & Crackling Electric Plasma (`0.04 → 0.30`):** Bright white-cyan-purple radial core expands at `(cx, cy)` while 5 jagged electric lightning arcs crackle rapidly around it in cyan and gold.
  3. **Impact Flash, Dual Shockwaves & Radial Spark Burst (`0.215 → 0.65`):**
     - Crisp white-cyan full-screen impact flash (`0.215 → 0.305`).
     - Two expanding glowing shockwave rings (`#00e5ff` at `0.215`, `#ffc82c` at `0.25`) using `easeOutExpo`.
     - 85 radial burst sparks with tapered motion streaks exploding outward.
  4. **Rotating Volumetric God-Rays (`0.21 → 1.00`):** 14 soft translucent light shafts rotating slowly behind the logo in alternating cyan, gold, and purple gradients.
  5. **Hero Mascot Logo Pop-In & True 3D Front/Back Orbital Rings (`0.215 → 1.00`):**
     - Feathered circular logo pops in with elastic spring overshoot (`easeOutBack`, `c1 = 1.85`), then floats gently (`sin` vertical bob + subtle breathing scale).
     - **True 3D Layering:** Two tilted elliptical orbital rings (cyan tilted `-0.36 rad`, gold tilted `+0.42 rad`), each with an orbiting white comet orb and 10-segment fading light trail. Draw the **back arc (`π → 2π`) behind the logo** and the **front arc (`0 → π`) in front of the logo** so the rings genuinely wrap around the logo in 3D space.
     - **Holographic Light Sweep (`0.44 → 0.70`):** A diagonal white specular sheen glides smoothly across the clipped circular logo.
     - **Ambient Atmosphere (`0.18 → 1.00`):** 75 twinkling background stars, 42 gently rising glowing embers, and 4 pulsing four-point lens-flare sparkles around the logo perimeter.
  6. **Kinetic Tagline & Animated Neon Launch Bar (`0.48 → 1.00`):**
     - Expanding gradient accent beam (`transparent → #00e5ff → #ffc82c → #a855f7 → transparent`).
     - Bold tracked tagline sliding up: `LEARN SMARTER  •  QUIZ BETTER`.
     - Sleek rounded progress bar filling smoothly (`0.54 → 0.90`) with a cyan-purple-gold gradient and glowing white leading dot, plus micro-status text transitioning from `INITIALIZING AI ENGINE...` to `⚡ READY TO QUIZ`.

- **Optional Non-Blocking Web Audio SFX:**
  - Synthesize subtle warp sweep (`0.01`), sub-bass + major-9th crystal chord impact (`0.215`), and sheen chime (`0.46`) using the Web Audio API (zero external audio files). Wrap all audio calls safely in `try/catch` so browser autoplay restrictions never throw an error or block the animation.

---

## Reference Rendering Logic (Adapt Directly to Our App's Stack)

```js
const DURATION_MS = 4400;

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function smooth(x) {
  const v = clamp(x, 0, 1);
  return v * v * (3 - 2 * v);
}

function easeOutCubic(x) {
  const v = clamp(x, 0, 1);
  return 1 - Math.pow(1 - v, 3);
}

function easeOutExpo(x) {
  const v = clamp(x, 0, 1);
  return v === 1 ? 1 : 1 - Math.pow(2, -10 * v);
}

function easeOutBack(x) {
  const v = clamp(x, 0, 1);
  const c1 = 1.85;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(v - 1, 3) + c1 * Math.pow(v - 1, 2);
}

// Prepare feathered circular logo offscreen once image loads
function buildFeatheredLogo(img) {
  const size = 820;
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const octx = off.getContext('2d');
  if (!octx) return null;
  octx.drawImage(img, 0, 0, size, size);
  octx.globalCompositeOperation = 'destination-in';
  const mask = octx.createRadialGradient(
    size / 2, size / 2, size * 0.39,
    size / 2, size / 2, size * 0.5
  );
  mask.addColorStop(0, 'rgba(0,0,0,1)');
  mask.addColorStop(0.78, 'rgba(0,0,0,1)');
  mask.addColorStop(1, 'rgba(0,0,0,0)');
  octx.fillStyle = mask;
  octx.fillRect(0, 0, size, size);
  return off;
}

function drawFourPointStar(c, x, y, r, color, alpha) {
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

function draw3DOrbit(c, cx, cy, rx, ry, tiltRad, cometAngle, isBack, rgb, alpha, lineWidth) {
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

function drawLightningArc(c, cx, cy, r, baseAngle, span, jitterSeed, color, alpha) {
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
    const jag = (i === 0 || i === steps) ? 0 : Math.sin(jitterSeed * 37 + i * 11.7) * 26;
    const rr = r + jag;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  }
  c.stroke();
  c.restore();
}

function initSceneData() {
  const palette = [
    [0, 229, 255],
    [139, 92, 246],
    [255, 200, 44],
    [255, 255, 255]
  ];
  const bgStars = Array.from({ length: 75 }, (_, i) => ({
    x: Math.random() * 1080,
    y: Math.random() * 1920,
    r: 0.9 + Math.random() * 2.2,
    phase: Math.random() * Math.PI * 2,
    speed: 2 + Math.random() * 4,
    color: i % 3 === 0 ? '#00e5ff' : i % 3 === 1 ? '#ffc82c' : '#c4b5fd'
  }));
  const warpStars = Array.from({ length: 110 }, (_, i) => ({
    angle: Math.random() * Math.PI * 2,
    speed: 0.7 + Math.random() * 1.5,
    seed: Math.random(),
    color: palette[i % palette.length],
    width: 1.5 + Math.random() * 3.5
  }));
  const burstSparks = Array.from({ length: 85 }, (_, i) => ({
    angle: Math.random() * Math.PI * 2,
    maxDist: 280 + Math.random() * 440,
    size: 2.5 + Math.random() * 6,
    color: palette[i % palette.length],
    drag: 0.7 + Math.random() * 0.5
  }));
  const ambientEmbers = Array.from({ length: 42 }, (_, i) => ({
    x: Math.random() * 1080,
    y: Math.random() * 1920,
    vy: 40 + Math.random() * 90,
    sway: 18 + Math.random() * 35,
    phase: Math.random() * Math.PI * 2,
    r: 1.8 + Math.random() * 3.8,
    color: palette[i % 3]
  }));
  const electricSeeds = [0.2, 1.3, 2.5, 3.8, 5.1];
  return { bgStars, warpStars, burstSparks, ambientEmbers, electricSeeds };
}

function drawFrame(ctx, canvas, p, scene, featheredLogo) {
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
  if (p < 0.22) {
    camScale = 1 + (p / 0.22) * 0.06;
  } else if (p < 0.36) {
    const settle = easeOutCubic((p - 0.22) / 0.14);
    camScale = 1.06 - settle * 0.06;
  } else {
    camScale = 1 + Math.sin((p - 0.36) * Math.PI * 2) * 0.012;
  }

  let shakeX = 0;
  let shakeY = 0;
  if (p > 0.215 && p < 0.33) {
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
  const starAlpha = smooth((p - 0.18) / 0.20);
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
  if (p < 0.32) {
    const warpAlpha = smooth(p / 0.07) * (1 - smooth((p - 0.21) / 0.11));
    ctx.save();
    ctx.lineCap = 'round';
    for (const ws of scene.warpStars) {
      const depth = (ws.seed + p * 4.2 * ws.speed) % 1;
      const rOuter = (depth * depth) * Math.max(w, h) * 0.85;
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
  if (p > 0.04 && p < 0.30) {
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
        ctx, cx, cy, 45 + charge * 95,
        seed + p * 12, 0.75, boltStep + i * 7,
        i % 2 === 0 ? '#00e5ff' : '#ffc82c', cAlpha * 0.85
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
      if (i % 3 === 0) rayGrad.addColorStop(0, `rgba(0,229,255,${0.20 * rayReveal})`);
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
  if (p > 0.215 && p < 0.65) {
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

    const sparkT = clamp((p - 0.215) / 0.40, 0, 1);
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
  const popRaw = clamp((p - 0.215) / 0.19, 0, 1);
  const popScale = popRaw > 0 ? easeOutBack(popRaw) : 0;
  const floatY = p > 0.38 ? Math.sin((p - 0.38) * Math.PI * 4.2) * 15 : 0;
  const breath = p > 0.42 ? 1 + Math.sin((p - 0.42) * Math.PI * 3.8) * 0.016 : 1;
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
    draw3DOrbit(ctx, cx, logoCy, logoR * 1.24, logoR * 0.40, -0.36, cyanOrbitAngle, true, [0, 229, 255], orbitAlpha, 5);
    draw3DOrbit(ctx, cx, logoCy, logoR * 1.18, logoR * 0.36, 0.42, goldOrbitAngle, true, [255, 200, 44], orbitAlpha * 0.92, 4);

    if (featheredLogo) {
      ctx.save();
      ctx.globalAlpha = clamp(popRaw * 1.8, 0, 1);
      ctx.drawImage(featheredLogo, cx - logoR, logoCy - logoR, logoR * 2, logoR * 2);

      // Specular holographic light sweep
      if (p > 0.44 && p < 0.70) {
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
    }

    // Front halves in front of logo
    draw3DOrbit(ctx, cx, logoCy, logoR * 1.24, logoR * 0.40, -0.36, cyanOrbitAngle, false, [0, 229, 255], orbitAlpha, 5.5);
    draw3DOrbit(ctx, cx, logoCy, logoR * 1.18, logoR * 0.36, 0.42, goldOrbitAngle, false, [255, 200, 44], orbitAlpha * 0.92, 4.5);

    const sparkReveal = smooth((p - 0.36) / 0.18);
    if (sparkReveal > 0.01) {
      const flares = [
        { x: cx - 340, y: logoCy - 260, r: 26, c: '#00e5ff', ph: 0.3 },
        { x: cx + 355, y: logoCy - 210, r: 22, c: '#ffc82c', ph: 1.7 },
        { x: cx - 320, y: logoCy + 230, r: 18, c: '#c084fc', ph: 2.9 },
        { x: cx + 310, y: logoCy + 260, r: 24, c: '#00e5ff', ph: 4.1 }
      ];
      for (const fl of flares) {
        const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(p * Math.PI * 8 + fl.ph));
        drawFourPointStar(ctx, fl.x, fl.y, fl.r * pulse, fl.c, sparkReveal * pulse);
      }
    }
  }

  // 8. Kinetic tagline & neon launch progress bar
  const tagT = easeOutCubic(clamp((p - 0.48) / 0.20, 0, 1));
  const barT = easeOutCubic(clamp((p - 0.54) / 0.36, 0, 1));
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
    ctx.font = '800 34px "Inter", sans-serif';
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
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, bh / 2);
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
      ctx.beginPath();
      ctx.roundRect(bx, by, fillW, bh, bh / 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(bx + fillW - bh / 2, by + bh / 2, bh * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.shadowBlur = 0;
    ctx.font = '600 22px "Inter", sans-serif';
    ctx.fillStyle = barT > 0.96 ? '#ffd966' : '#8ef3ff';
    ctx.fillText(barT > 0.96 ? '⚡ READY TO QUIZ' : 'INITIALIZING AI ENGINE...', cx, by + 50);
    ctx.restore();
  }

  // 9. Crisp impact flash
  if (p > 0.215 && p < 0.305) {
    const fAlpha = 0.42 * Math.pow(1 - (p - 0.215) / 0.09, 2);
    ctx.fillStyle = `rgba(210, 248, 255, ${fAlpha})`;
    ctx.fillRect(-40, -40, w + 80, h + 80);
  }

  ctx.restore();
}
```

## Verification Checklist
- Confirm the old intro is completely replaced and does not flash or double-mount.
- Confirm the intro runs smoothly at 60fps on both mobile and desktop screens without horizontal scroll or clipped elements.
- Confirm the app transitions cleanly into the main screen after the 4.4s animation completes (plus a smooth fade-out) with zero console or build errors.
