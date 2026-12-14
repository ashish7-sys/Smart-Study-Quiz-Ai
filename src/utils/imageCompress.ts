/**
 * Compresses an image data URL on the client canvas so AI vision/Live payloads
 * remain compact, fast over mobile networks, and safely inside Live API TPM limits.
 */
export async function compressImageForAi(
  dataUrl: string,
  maxWidth = 1024,
  quality = 0.78
): Promise<{ base64: string; mimeType: 'image/jpeg' }> {
  const stripPrefix = (raw: string) => raw.replace(/^data:[^;]+;base64,/, '').trim();
  if (!dataUrl || typeof document === 'undefined' || typeof Image === 'undefined') {
    return { base64: stripPrefix(dataUrl || ''), mimeType: 'image/jpeg' };
  }

  const normalizedUrl = dataUrl.startsWith('data:')
    ? dataUrl
    : `data:image/jpeg;base64,${dataUrl}`;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || maxWidth;
        const h = img.naturalHeight || img.height || maxWidth;
        const scale = Math.min(1, maxWidth / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ base64: stripPrefix(normalizedUrl), mimeType: 'image/jpeg' });
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        resolve({
          base64: compressed.split(',')[1] || stripPrefix(normalizedUrl),
          mimeType: 'image/jpeg',
        });
      } catch {
        resolve({ base64: stripPrefix(normalizedUrl), mimeType: 'image/jpeg' });
      }
    };
    img.onerror = () =>
      resolve({
        base64: stripPrefix(normalizedUrl),
        mimeType: 'image/jpeg',
      });
    img.src = normalizedUrl;
  });
}
