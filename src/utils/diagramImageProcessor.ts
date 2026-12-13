/**
 * Pure diagram bounding-box normalization, padded crop math, and dark-board
 * high-contrast chalk enhancement for textbook/photo physics & geometry figures.
 *
 * Ensures dark ink on white paper NEVER merges into StudyQuiz AI's dark
 * smartboard background, while preserving crisp anti-aliased lines and labels.
 */

export type NormalizedDiagramBox = [number, number, number, number]; // [ymin, xmin, ymax, xmax] in 0..1000

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export interface EnhancedDiagramResult {
  chalkDataUrl: string;
  originalCropDataUrl: string;
  width: number;
  height: number;
  wasLightPaper: boolean;
}

/**
 * Validates and clamps a normalized [ymin, xmin, ymax, xmax] bounding box in 0..1000.
 * Rejects malformed, inverted, or tiny (< 40x40) boxes.
 */
export function normalizeDiagramBox(raw: unknown): NormalizedDiagramBox | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const nums = raw.map((v) => Number(v));
  if (nums.some((n) => !Number.isFinite(n))) return null;

  const ymin = Math.max(0, Math.min(1000, Math.round(nums[0])));
  const xmin = Math.max(0, Math.min(1000, Math.round(nums[1])));
  const ymax = Math.max(0, Math.min(1000, Math.round(nums[2])));
  const xmax = Math.max(0, Math.min(1000, Math.round(nums[3])));

  if (ymax - ymin < 40 || xmax - xmin < 40) return null;
  return [ymin, xmin, ymax, xmax];
}

/**
 * Computes pixel crop rectangle from a normalized 0..1000 box with safety padding
 * so edge labels (like O, z, 4m, ω, angles) are never clipped.
 */
export function computePaddedCropRect(
  imgWidth: number,
  imgHeight: number,
  box: NormalizedDiagramBox,
  padRatio = 0.045
): CropRect {
  const [ymin, xmin, ymax, xmax] = box;
  const rawX = (xmin / 1000) * imgWidth;
  const rawY = (ymin / 1000) * imgHeight;
  const rawW = ((xmax - xmin) / 1000) * imgWidth;
  const rawH = ((ymax - ymin) / 1000) * imgHeight;

  const padX = Math.max(10, Math.round(rawW * padRatio));
  const padY = Math.max(10, Math.round(rawH * Math.max(padRatio, 0.06)));

  const sx = Math.max(0, Math.floor(rawX - padX));
  const sy = Math.max(0, Math.floor(rawY - padY));
  const ex = Math.min(imgWidth, Math.ceil(rawX + rawW + padX));
  const ey = Math.min(imgHeight, Math.ceil(rawY + rawH + padY));

  return {
    sx,
    sy,
    sw: Math.max(1, ex - sx),
    sh: Math.max(1, ey - sy),
  };
}

/**
 * Transforms an RGBA pixel buffer in-place for luminous visibility on StudyQuiz AI's dark smartboard:
 * - Light-paper photos (white/cream/gray textbook scans): makes paper transparent and converts dark ink
 *   strokes/lines/labels into crisp luminous chalk white/ice-cyan (#eaf6ff), while boosting colored marks.
 * - Already dark-background screenshots: preserves colors while gently lifting very dark lines so edges
 *   never disappear into the dark board background.
 */
export function transformDiagramRgbaForDarkBoard(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): { wasLightPaper: boolean } {
  const totalPixels = Math.max(1, width * height);
  const stride = Math.max(1, Math.floor(totalPixels / 2500));

  let lightSamples = 0;
  let totalSamples = 0;
  for (let p = 0; p < totalPixels; p += stride) {
    const i = p * 4;
    if (rgba[i + 3] < 40) continue;
    const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    if (lum >= 165) lightSamples += 1;
    totalSamples += 1;
  }

  const wasLightPaper = totalSamples > 0 && lightSamples / totalSamples >= 0.45;

  if (wasLightPaper) {
    for (let i = 0; i < rgba.length; i += 4) {
      const a = rgba[i + 3];
      if (a === 0) continue;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC - minC;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      // Pure white / near-white paper -> transparent so dark board shows smoothly
      if (lum >= 218 && sat < 36) {
        rgba[i] = 235;
        rgba[i + 1] = 246;
        rgba[i + 2] = 255;
        rgba[i + 3] = 0;
        continue;
      }

      // Colored annotations (red/blue/green textbook arrows or vectors) -> lift brightness for vivid dark-board pop
      if (sat >= 52 && lum < 215) {
        const boost = lum < 120 ? 1.55 : 1.25;
        rgba[i] = Math.min(255, Math.round(Math.max(r * boost, 75)));
        rgba[i + 1] = Math.min(255, Math.round(Math.max(g * boost, 75)));
        rgba[i + 2] = Math.min(255, Math.round(Math.max(b * boost, 75)));
        rgba[i + 3] = Math.min(255, Math.round(Math.max(a, 235)));
        continue;
      }

      // Dark / gray ink lines & math labels -> crisp luminous ice-white chalk with anti-aliased alpha
      const darkness = Math.max(0, Math.min(1, (218 - lum) / 170));
      const shapedAlpha = Math.pow(darkness, 0.72);
      rgba[i] = Math.round(230 + 25 * shapedAlpha);
      rgba[i + 1] = Math.round(242 + 13 * shapedAlpha);
      rgba[i + 2] = 255;
      rgba[i + 3] = Math.round(Math.min(255, shapedAlpha * 255));
    }
  } else {
    // Dark background diagram: gently boost dark edges & contrast so no edge matches the dark board
    for (let i = 0; i < rgba.length; i += 4) {
      const a = rgba[i + 3];
      if (a === 0) continue;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > 38 && lum < 150) {
        rgba[i] = Math.min(255, Math.round(r * 1.28 + 26));
        rgba[i + 1] = Math.min(255, Math.round(g * 1.28 + 28));
        rgba[i + 2] = Math.min(255, Math.round(b * 1.32 + 34));
      }
    }
  }

  return { wasLightPaper };
}

/**
 * Browser HTML5 Canvas helper: crops the exact diagram region from an attached question image
 * and returns both a dark-board high-contrast Chalk PNG and a crisp Original cropped PNG.
 */
export async function cropAndEnhanceDiagramFromImage(
  imageDataUrl: string,
  diagramBox?: NormalizedDiagramBox | null
): Promise<EnhancedDiagramResult | null> {
  if (!imageDataUrl || typeof document === 'undefined') return null;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = imageDataUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) return null;

    const crop: CropRect = diagramBox
      ? computePaddedCropRect(natW, natH, diagramBox)
      : { sx: 0, sy: 0, sw: natW, sh: natH };

    // Limit max dimension to 1100px for crisp rendering and low memory
    const maxDim = 1100;
    const scale = Math.min(1, maxDim / Math.max(crop.sw, crop.sh));
    const outW = Math.max(1, Math.round(crop.sw * scale));
    const outH = Math.max(1, Math.round(crop.sh * scale));

    const origCanvas = document.createElement('canvas');
    origCanvas.width = outW;
    origCanvas.height = outH;
    const origCtx = origCanvas.getContext('2d');
    if (!origCtx) return null;

    origCtx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH);
    const originalCropDataUrl = origCanvas.toDataURL('image/png');

    const chalkCanvas = document.createElement('canvas');
    chalkCanvas.width = outW;
    chalkCanvas.height = outH;
    const chalkCtx = chalkCanvas.getContext('2d');
    if (!chalkCtx) {
      return {
        chalkDataUrl: originalCropDataUrl,
        originalCropDataUrl,
        width: outW,
        height: outH,
        wasLightPaper: false,
      };
    }

    chalkCtx.drawImage(origCanvas, 0, 0);
    const imgData = chalkCtx.getImageData(0, 0, outW, outH);
    const { wasLightPaper } = transformDiagramRgbaForDarkBoard(imgData.data, outW, outH);
    chalkCtx.putImageData(imgData, 0, 0);

    return {
      chalkDataUrl: chalkCanvas.toDataURL('image/png'),
      originalCropDataUrl,
      width: outW,
      height: outH,
      wasLightPaper,
    };
  } catch {
    return null;
  }
}
