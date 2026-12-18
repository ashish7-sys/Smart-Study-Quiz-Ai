import {
  APP_VERSION_CODE,
  CURRENT_WEB_BUNDLE_VERSION,
  GITHUB_LATEST_RELEASE_API_URL,
  OTA_ACTIVE_WEB_BUNDLE_STORAGE_KEY,
  compareWebBundleVersions,
} from '../config/appVersion';
import {
  evaluateOtaEligibility,
  isAllowedOtaAssetUrl,
  parseOtaManifestFromReleaseBody,
  parseOtaManifestPayload,
  sanitizeOtaVersionId,
  selectOtaReleaseAssets,
  type GitHubReleaseAssetLite,
  type GitHubReleaseLite,
  type OtaWebManifest,
} from '../utils/otaUpdateLogic';
import {
  AppUpdaterNative,
  getInstalledAppVersion,
  isNativeAndroidUpdaterAvailable,
} from './appUpdater';
import { recordAppUpdate } from '../utils/updateHistoryStore';

export {
  evaluateOtaEligibility,
  isAllowedOtaAssetUrl,
  parseOtaManifestFromReleaseBody,
  parseOtaManifestPayload,
  sanitizeOtaVersionId,
  selectOtaReleaseAssets,
  type GitHubReleaseAssetLite,
  type GitHubReleaseLite,
  type OtaWebManifest,
};

export interface OtaUpdateResult {
  status:
    | 'applied_background'
    | 'native_apk_required'
    | 'up_to_date'
    | 'not_supported'
    | 'no_ota_assets'
    | 'error';
  newVersion?: string;
  previousVersion?: string;
  sizeBytes?: number;
  reason?: string;
}

export function getActiveLocalWebBundleVersion(): string {
  try {
    const stored = window.localStorage.getItem(OTA_ACTIVE_WEB_BUNDLE_STORAGE_KEY);
    const safeStored = stored ? sanitizeOtaVersionId(stored) : null;
    if (
      safeStored &&
      compareWebBundleVersions(safeStored, CURRENT_WEB_BUNDLE_VERSION) >= 0
    ) {
      return safeStored;
    }
  } catch {
    // ignore storage restrictions
  }
  return CURRENT_WEB_BUNDLE_VERSION;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchManifestAsset(manifestUrl: string): Promise<OtaWebManifest | null> {
  if (!isAllowedOtaAssetUrl(manifestUrl)) return null;

  // On native Android, prefer native HTTPS fetch to bypass GitHub asset redirect CORS restrictions
  if (isNativeAndroidUpdaterAvailable()) {
    try {
      const nativeRes = await AppUpdaterNative.fetchOtaManifest({ url: manifestUrl });
      if (nativeRes?.body) {
        const parsed = parseOtaManifestPayload(JSON.parse(nativeRes.body));
        if (parsed) return parsed;
      }
    } catch {
      // Fall through to standard fetch
    }
  }

  const raw = await fetchJsonWithTimeout<unknown>(manifestUrl, 8000);
  return parseOtaManifestPayload(raw);
}

/**
 * Signals to native MainActivity that the currently loaded OTA web bundle booted cleanly
 * so the crash-rollback failsafe resets to healthy.
 */
export function notifyNativeOtaBootHealthy(): void {
  if (!isNativeAndroidUpdaterAvailable()) return;
  void AppUpdaterNative.markOtaBootHealthy().catch(() => {});
  void AppUpdaterNative.getActiveWebBundleInfo()
    .then((info) => {
      if (info?.activeVersion) {
        const safeVer = sanitizeOtaVersionId(info.activeVersion);
        if (safeVer) {
          try {
            window.localStorage.setItem(OTA_ACTIVE_WEB_BUNDLE_STORAGE_KEY, safeVer);
          } catch {
            // ignore
          }
        }
      }
    })
    .catch(() => {});
}

/**
 * Reloads Capacitor's WebView immediately using the newly extracted OTA web bundle.
 */
export async function reloadAppliedOtaBundleNow(): Promise<void> {
  if (isNativeAndroidUpdaterAvailable()) {
    try {
      await AppUpdaterNative.reloadActiveWebBundle();
      return;
    } catch {
      // Fallback to standard reload
    }
  }
  window.location.reload();
}

let otaCheckInFlight = false;

/**
 * Checks GitHub Releases for a newer lightweight `web-bundle.zip` + `web-manifest.json`,
 * verifies native compatibility (`minNativeVersionCode <= currentNativeVersionCode`),
 * and silently downloads + extracts it in the background on Android Capacitor.
 */
export async function checkAndApplyOtaWebUpdate(): Promise<OtaUpdateResult> {
  if (!isNativeAndroidUpdaterAvailable()) {
    return { status: 'not_supported', reason: 'OTA live web bundles apply on native Android builds.' };
  }
  if (otaCheckInFlight) {
    return { status: 'up_to_date', reason: 'OTA check already running.' };
  }
  otaCheckInFlight = true;

  try {
    const installed = await getInstalledAppVersion();
    const currentNativeVersionCode = installed.versionCode || APP_VERSION_CODE;
    const currentWebBundleVersion = getActiveLocalWebBundleVersion();

    const release = await fetchJsonWithTimeout<GitHubReleaseLite>(
      GITHUB_LATEST_RELEASE_API_URL,
      8000
    );
    if (!release || release.draft || release.prerelease) {
      return { status: 'no_ota_assets', reason: 'Latest GitHub release unavailable.' };
    }

    const { bundleZipUrl, manifestUrl, bundleSizeBytes } = selectOtaReleaseAssets(release.assets);
    if (!bundleZipUrl) {
      return { status: 'no_ota_assets', reason: 'No web-bundle.zip attached to latest release.' };
    }

    let manifest: OtaWebManifest | null = null;
    if (manifestUrl) {
      manifest = await fetchManifestAsset(manifestUrl);
    }
    if (!manifest) {
      manifest = parseOtaManifestFromReleaseBody(release.body);
    }
    if (!manifest) {
      return { status: 'no_ota_assets', reason: 'Could not read web-manifest.json metadata.' };
    }

    const decision = evaluateOtaEligibility({
      manifest,
      currentWebBundleVersion,
      currentNativeVersionCode,
    });

    if (decision.action === 'native_apk_required') {
      return {
        status: 'native_apk_required',
        newVersion: manifest.webBundleVersion,
        previousVersion: currentWebBundleVersion,
        reason: `Requires native APK versionCode >= ${decision.requiredNativeVersionCode}`,
      };
    }

    if (decision.action === 'up_to_date') {
      return {
        status: 'up_to_date',
        previousVersion: currentWebBundleVersion,
      };
    }

    const applied = await AppUpdaterNative.downloadAndApplyWebBundle({
      url: bundleZipUrl,
      version: decision.targetVersion,
    });

    if (applied?.applied) {
      try {
        window.localStorage.setItem(OTA_ACTIVE_WEB_BUNDLE_STORAGE_KEY, decision.targetVersion);
      } catch {
        // ignore storage quota errors
      }
      try {
        recordAppUpdate({
          type: 'OTA',
          version: decision.targetVersion,
          notes: 'OTA Web Bundle applied',
        });
      } catch {
        // non-blocking
      }
      return {
        status: 'applied_background',
        newVersion: decision.targetVersion,
        previousVersion: currentWebBundleVersion,
        sizeBytes: applied.sizeBytes || bundleSizeBytes,
      };
    }

    return {
      status: 'error',
      reason: 'Native bundle extraction did not confirm activation.',
    };
  } catch (err) {
    return {
      status: 'error',
      reason: err instanceof Error ? err.message : 'OTA web bundle check failed.',
    };
  } finally {
    otaCheckInFlight = false;
  }
}

/**
 * Schedules the silent OTA startup check after a 3-second idle delay so initial render stays instant.
 * Returns a cleanup callback for React `useEffect`.
 */
export function scheduleStartupOtaWebUpdate(
  onUpdateReady: (version: string) => void,
  delayMs = 3000
): () => void {
  notifyNativeOtaBootHealthy();

  let cancelled = false;
  const timer = window.setTimeout(() => {
    if (cancelled) return;
    void checkAndApplyOtaWebUpdate().then((res) => {
      if (!cancelled && res.status === 'applied_background' && res.newVersion) {
        onUpdateReady(res.newVersion);
      }
    });
  }, delayMs);

  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}
