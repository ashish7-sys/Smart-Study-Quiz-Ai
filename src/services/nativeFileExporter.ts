import { registerPlugin } from '@capacitor/core';
import { isNativeCapacitorApp } from '../firebase';

interface NativeFileExporterPlugin {
  saveAndShareFile(options: {
    filename: string;
    mimeType: string;
    base64Data: string;
    shareTitle?: string;
    shareText?: string;
    saveToDownloads?: boolean;
    openShareSheet?: boolean;
  }): Promise<{
    ok: boolean;
    shared: boolean;
    savedToDownloads?: boolean;
    filename: string;
  }>;
  shareText(options: {
    title?: string;
    text: string;
  }): Promise<{ ok: boolean; shared: boolean }>;
}

const NativeFileExporter = registerPlugin<NativeFileExporterPlugin>('FileExporter');

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Could not encode file for export.'));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('Failed to read file bytes for export.'));
    reader.readAsDataURL(blob);
  });
}

export async function exportFileCrossPlatform(options: {
  filename: string;
  mimeType: string;
  data: Blob | string;
  shareTitle?: string;
  shareText?: string;
  saveToDownloads?: boolean;
}): Promise<{ filename: string; shared: boolean; savedToDownloads?: boolean }> {
  const blob =
    typeof options.data === 'string'
      ? new Blob([options.data], { type: options.mimeType })
      : options.data;

  // 1. Packaged Capacitor Android APK -> use native FileProvider + MediaStore.Downloads bridge
  if (isNativeCapacitorApp()) {
    const base64Data = await blobToBase64(blob);
    const res = await NativeFileExporter.saveAndShareFile({
      filename: options.filename,
      mimeType: options.mimeType,
      base64Data,
      shareTitle: options.shareTitle || options.filename,
      shareText: options.shareText || '',
      saveToDownloads: options.saveToDownloads !== false,
      openShareSheet: true,
    });
    return {
      filename: res.filename || options.filename,
      shared: Boolean(res.shared),
      savedToDownloads: Boolean(res.savedToDownloads),
    };
  }

  // 2. Mobile Chrome / Web Share API with file attachment
  try {
    const file = new File([blob], options.filename, { type: options.mimeType });
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      await navigator.share({
        title: options.shareTitle || options.filename,
        text: options.shareText || undefined,
        files: [file],
      });
      return { filename: options.filename, shared: true };
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { filename: options.filename, shared: false };
    }
  }

  // 3. Desktop & standard browser direct download
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = options.filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { filename: options.filename, shared: false };
}

export async function shareTextCrossPlatform(options: {
  title: string;
  text: string;
  url?: string;
}): Promise<boolean> {
  if (isNativeCapacitorApp()) {
    try {
      const res = await NativeFileExporter.shareText({
        title: options.title,
        text: options.text,
      });
      return Boolean(res?.shared);
    } catch {
      return false;
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: options.title,
        text: options.text,
        url: options.url,
      });
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return true;
      }
    }
  }

  return false;
}
