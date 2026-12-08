export interface CompressedChatImage {
  mimeType: 'image/jpeg';
  data: string; // Pure base64 without data: prefix
  previewUrl: string;
  label: string;
}

export interface LiveVisionExtractResponseItem {
  index: number;
  label: string;
  text: string;
  modelUsed: string | null;
  success: boolean;
  error?: string;
}

export interface ExtractedImagesSummary {
  contextBlock: string;
  totalCount: number;
  failedCount: number;
  modelsUsed: string[];
}

export const MAX_CHAT_IMAGES = 20;
export const LIVE_VISION_BATCH_SIZE = 3;

/**
 * Compresses an uploaded image file client-side (max 1024px, JPEG quality 0.75)
 * so up to 20 images stay comfortably within the 65K TPM and HTTP payload limits.
 */
export async function compressChatImageFile(
  file: File,
  maxDim = 1024,
  quality = 0.75
): Promise<CompressedChatImage> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let width = img.naturalWidth || img.width || 1024;
      let height = img.naturalHeight || img.height || 768;

      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.max(1, Math.round((height * maxDim) / width));
          width = maxDim;
        } else {
          width = Math.max(1, Math.round((width * maxDim) / height));
          height = maxDim;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context failed while compressing image.'));
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const base64 = dataUrl.split(',')[1] || '';

      resolve({
        mimeType: 'image/jpeg',
        data: base64,
        previewUrl: dataUrl,
        label: file.name || 'image.jpg',
      });
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Could not decode image: ${file.name}`));
    };

    img.src = objectUrl;
  });
}

/**
 * Sends up to 20 compressed images to the backend Live Vision endpoint in batches of 3,
 * reporting live progress and returning a structured text context block + failure count for Stage 2.
 */
export async function extractImagesContextViaBackend(
  images: Array<{
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    data: string;
    label?: string;
  }>,
  callBackendBatch: (payload: {
    images: Array<{
      index: number;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      data: string;
      label?: string;
    }>;
    isTranslateMode: boolean;
  }) => Promise<{ results: LiveVisionExtractResponseItem[] }>,
  options?: {
    isTranslateMode?: boolean;
    onProgress?: (completed: number, total: number) => void;
  }
): Promise<ExtractedImagesSummary> {
  const limited = images.slice(0, MAX_CHAT_IMAGES);
  if (limited.length === 0) {
    return { contextBlock: '', totalCount: 0, failedCount: 0, modelsUsed: [] };
  }

  const isTranslateMode = Boolean(options?.isTranslateMode);
  const allResults: LiveVisionExtractResponseItem[] = [];
  let completed = 0;

  options?.onProgress?.(0, limited.length);

  for (let start = 0; start < limited.length; start += LIVE_VISION_BATCH_SIZE) {
    const chunk = limited.slice(start, start + LIVE_VISION_BATCH_SIZE).map((img, offset) => ({
      index: start + offset,
      mimeType: img.mimeType,
      data: img.data,
      label: img.label || `Image ${start + offset + 1}`,
    }));

    const res = await callBackendBatch({
      images: chunk,
      isTranslateMode,
    });

    allResults.push(...(res.results ?? []));
    completed = Math.min(limited.length, start + chunk.length);
    options?.onProgress?.(completed, limited.length);
  }

  allResults.sort((a, b) => a.index - b.index);

  const failedCount = allResults.filter((r) => !r.success).length;
  const modelsUsed = Array.from(
    new Set(
      allResults
        .map((r) => r.modelUsed)
        .filter((m): m is string => typeof m === 'string' && m.length > 0)
    )
  );
  const formattedBlocks = allResults.map(
    (item, idx) => `[Image ${idx + 1} (${item.label})]:\n${item.text}`
  );

  return {
    contextBlock: [
      `--- ATTACHED IMAGES CONTEXT (${limited.length} IMAGE${limited.length > 1 ? 'S' : ''}) ---`,
      ...formattedBlocks,
      '--- END OF ATTACHED IMAGES CONTEXT ---',
    ].join('\n\n'),
    totalCount: limited.length,
    failedCount,
    modelsUsed,
  };
}
