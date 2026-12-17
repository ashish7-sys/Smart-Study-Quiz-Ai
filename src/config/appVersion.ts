export const APP_VERSION_NAME = '1.3.2';
export const APP_VERSION_CODE = 6;
export const CURRENT_WEB_BUNDLE_VERSION = '1.3.2-1';
export const OTA_ACTIVE_WEB_BUNDLE_STORAGE_KEY = 'studyquiz_active_web_bundle';

export const GITHUB_REPO_OWNER = 'ashish7-sys';
export const GITHUB_REPO_NAME = 'Smart-Study-Quiz-Ai';

export const GITHUB_LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`;
export const GITHUB_RELEASES_LIST_API_URL = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases?per_page=5`;
export const REMOTE_VERSION_MANIFEST_URL = `https://raw.githubusercontent.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/main/public/version.json`;
export const DEFAULT_APK_DOWNLOAD_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest/download/StudyQuiz-AI-signed.apk`;
export const DEFAULT_RELEASE_PAGE_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`;
export const DEFAULT_PRODUCTION_API_URL =
  'https://ais-pre-t2ddydp2sfh2gcp5a6gs64-129876694118.asia-southeast1.run.app';
export const FALLBACK_PRODUCTION_API_URL = 'https://studyquiz-ai-api.onrender.com';

/**
 * Normalizes version tags like "v1.2.3", "1.2", or "1.2.3-beta" into numeric tuples.
 */
export function parseSemver(version: string): number[] {
  const cleaned = String(version || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
    .split('+')[0];
  if (!cleaned) return [0, 0, 0];
  return cleaned
    .split('.')
    .map((part) => {
      const n = Number.parseInt(part.replace(/[^0-9]/g, ''), 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    })
    .slice(0, 4);
}

/**
 * Returns > 0 if versionA > versionB, < 0 if versionA < versionB, 0 if equal.
 */
export function compareSemver(versionA: string, versionB: string): number {
  const a = parseSemver(versionA);
  const b = parseSemver(versionB);
  const maxLen = Math.max(a.length, b.length, 3);
  for (let i = 0; i < maxLen; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

/**
 * Compares OTA web bundle versions like "1.3.2-2" vs "1.3.2-1" or "1.3.3-1" vs "1.3.2-9".
 * Returns > 0 if versionA > versionB, < 0 if versionA < versionB, 0 if equal.
 */
export function compareWebBundleVersions(versionA: string, versionB: string): number {
  const semverDiff = compareSemver(versionA, versionB);
  if (semverDiff !== 0) return semverDiff;

  const extractBuild = (raw: string): number => {
    const clean = String(raw || '').trim().replace(/^v/i, '');
    const dashIdx = clean.indexOf('-');
    if (dashIdx === -1) return 0;
    const suffix = clean.slice(dashIdx + 1).split('+')[0];
    const m = suffix.match(/(\d+)/);
    if (!m) return 0;
    const parsed = Number.parseInt(m[1], 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  };

  return extractBuild(versionA) - extractBuild(versionB);
}

/**
 * Determines whether a full native APK update is required.
 * When nativeVersionCode / versionCode is available on both sides, full APK updates ONLY trigger
 * when remote nativeVersionCode > installed.versionCode (so OTA web-only releases never force a 30MB APK download).
 */
export function isRemoteVersionNewer(
  installed: { versionName: string; versionCode: number },
  remote: { versionName: string; versionCode?: number; nativeVersionCode?: number }
): boolean {
  const remoteNativeCode =
    typeof remote.nativeVersionCode === 'number' && remote.nativeVersionCode > 0
      ? remote.nativeVersionCode
      : typeof remote.versionCode === 'number' && remote.versionCode > 0
        ? remote.versionCode
        : undefined;

  if (remoteNativeCode !== undefined && installed.versionCode > 0) {
    return remoteNativeCode > installed.versionCode;
  }

  const semverDiff = compareSemver(remote.versionName, installed.versionName);
  return semverDiff > 0;
}
