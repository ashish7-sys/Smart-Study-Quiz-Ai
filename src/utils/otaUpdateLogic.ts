import {
  APP_VERSION_CODE,
  compareWebBundleVersions,
} from '../config/appVersion';

export interface OtaWebManifest {
  webBundleVersion: string;
  minNativeVersionCode: number;
  nativeVersionCode?: number;
  builtAt?: string;
  releaseNotes?: string[];
}

export interface GitHubReleaseAssetLite {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

export interface GitHubReleaseLite {
  tag_name?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string;
  assets?: GitHubReleaseAssetLite[];
}

const ALLOWED_OTA_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'codeload.github.com',
]);

export function isAllowedOtaAssetUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_OTA_HOSTS.has(host);
  } catch {
    return false;
  }
}

export function sanitizeOtaVersionId(rawVersion: string): string | null {
  const cleaned = String(rawVersion || '').trim().replace(/^v/i, '');
  if (!cleaned || cleaned.length > 64) return null;
  if (cleaned.includes('..') || cleaned.includes('/') || cleaned.includes('\\')) return null;
  if (!/^[0-9A-Za-z._-]+$/.test(cleaned)) return null;
  return cleaned;
}

export function selectOtaReleaseAssets(assets: GitHubReleaseAssetLite[] | undefined): {
  bundleZipUrl: string | null;
  manifestUrl: string | null;
  bundleSizeBytes: number;
} {
  const list = Array.isArray(assets) ? assets : [];
  const zipAsset =
    list.find(
      (a) =>
        typeof a.name === 'string' &&
        a.name.trim().toLowerCase() === 'web-bundle.zip' &&
        typeof a.browser_download_url === 'string' &&
        isAllowedOtaAssetUrl(a.browser_download_url)
    ) ?? null;

  const manifestAsset =
    list.find(
      (a) =>
        typeof a.name === 'string' &&
        a.name.trim().toLowerCase() === 'web-manifest.json' &&
        typeof a.browser_download_url === 'string' &&
        isAllowedOtaAssetUrl(a.browser_download_url)
    ) ?? null;

  return {
    bundleZipUrl: zipAsset?.browser_download_url ?? null,
    manifestUrl: manifestAsset?.browser_download_url ?? null,
    bundleSizeBytes: typeof zipAsset?.size === 'number' && zipAsset.size > 0 ? zipAsset.size : 0,
  };
}

export function parseOtaManifestFromReleaseBody(body: string | undefined): OtaWebManifest | null {
  const text = String(body || '');
  const verMatch = text.match(/webBundleVersion:\s*([0-9A-Za-z._-]+)/i);
  if (!verMatch) return null;
  const safeVer = sanitizeOtaVersionId(verMatch[1]);
  if (!safeVer) return null;

  const minNativeMatch = text.match(/minNativeVersionCode:\s*(\d+)/i);
  const nativeCodeMatch = text.match(/(?:nativeVersionCode|versionCode):\s*(\d+)/i);
  const minNativeVersionCode = minNativeMatch
    ? Number.parseInt(minNativeMatch[1], 10)
    : nativeCodeMatch
      ? Number.parseInt(nativeCodeMatch[1], 10)
      : APP_VERSION_CODE;
  const nativeVersionCode = nativeCodeMatch
    ? Number.parseInt(nativeCodeMatch[1], 10)
    : undefined;

  return {
    webBundleVersion: safeVer,
    minNativeVersionCode: Number.isFinite(minNativeVersionCode) ? minNativeVersionCode : APP_VERSION_CODE,
    nativeVersionCode:
      nativeVersionCode && Number.isFinite(nativeVersionCode) ? nativeVersionCode : undefined,
  };
}

export function parseOtaManifestPayload(raw: unknown): OtaWebManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const safeVer = sanitizeOtaVersionId(String(obj.webBundleVersion || ''));
  if (!safeVer) return null;

  const rawMin = Number(obj.minNativeVersionCode);
  const minNativeVersionCode =
    Number.isFinite(rawMin) && rawMin > 0 ? Math.floor(rawMin) : APP_VERSION_CODE;

  const rawNative = Number(obj.nativeVersionCode);
  const nativeVersionCode =
    Number.isFinite(rawNative) && rawNative > 0 ? Math.floor(rawNative) : undefined;

  return {
    webBundleVersion: safeVer,
    minNativeVersionCode,
    nativeVersionCode,
    builtAt: typeof obj.builtAt === 'string' ? obj.builtAt : undefined,
    releaseNotes: Array.isArray(obj.releaseNotes)
      ? obj.releaseNotes.map((n) => String(n).trim()).filter(Boolean).slice(0, 5)
      : undefined,
  };
}

export function evaluateOtaEligibility(params: {
  manifest: OtaWebManifest;
  currentWebBundleVersion: string;
  currentNativeVersionCode: number;
}):
  | { action: 'ota'; targetVersion: string }
  | { action: 'native_apk_required'; requiredNativeVersionCode: number }
  | { action: 'up_to_date' } {
  const { manifest, currentWebBundleVersion, currentNativeVersionCode } = params;

  if (manifest.minNativeVersionCode > currentNativeVersionCode) {
    return {
      action: 'native_apk_required',
      requiredNativeVersionCode: manifest.minNativeVersionCode,
    };
  }

  if (
    typeof manifest.nativeVersionCode === 'number' &&
    manifest.nativeVersionCode > currentNativeVersionCode
  ) {
    return {
      action: 'native_apk_required',
      requiredNativeVersionCode: manifest.nativeVersionCode,
    };
  }

  if (compareWebBundleVersions(manifest.webBundleVersion, currentWebBundleVersion) > 0) {
    return {
      action: 'ota',
      targetVersion: manifest.webBundleVersion,
    };
  }

  return { action: 'up_to_date' };
}
