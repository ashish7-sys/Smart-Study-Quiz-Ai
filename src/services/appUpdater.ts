import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import {
  APP_VERSION_CODE,
  APP_VERSION_NAME,
  DEFAULT_APK_DOWNLOAD_URL,
  DEFAULT_RELEASE_PAGE_URL,
  GITHUB_LATEST_RELEASE_API_URL,
  GITHUB_RELEASES_LIST_API_URL,
  REMOTE_VERSION_MANIFEST_URL,
  compareSemver,
  isRemoteVersionNewer,
} from '../config/appVersion';
import { getActiveApiBaseUrl, setDiscoveredApiBaseUrl } from './api';

export interface InstalledAppVersion {
  versionName: string;
  versionCode: number;
  packageName: string;
  platform: 'android-native' | 'web';
}

export interface AppUpdateReleaseInfo {
  versionName: string;
  versionCode?: number;
  nativeVersionCode?: number;
  webBundleVersion?: string;
  apkUrl: string;
  releasePageUrl: string;
  publishedAt?: string;
  forceUpdate: boolean;
  releaseNotes: string[];
  source: 'github-release' | 'version-manifest' | 'merged';
}

export interface UpdateCheckResult {
  updateAvailable: boolean;
  installed: InstalledAppVersion;
  latest: AppUpdateReleaseInfo | null;
  checkedAt: string;
  offline: boolean;
}

export interface UpdateDownloadProgress {
  stage: 'permission' | 'connecting' | 'downloading' | 'installing' | 'done';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface OtaBundleApplyResult {
  applied: boolean;
  version: string;
  path: string;
  sizeBytes: number;
  nativeVersionCode: number;
}

export interface ActiveOtaBundleInfo {
  activePath: string | null;
  activeVersion: string | null;
  nativeVersionCode: number;
}

export interface AppUpdaterPluginInterface {
  getAppVersion(): Promise<{ versionName: string; versionCode: number; packageName: string }>;
  canRequestPackageInstalls(): Promise<{ granted: boolean }>;
  requestInstallPermission(): Promise<{ granted: boolean }>;
  downloadAndInstallApk(options: { url: string }): Promise<{
    installedTriggered: boolean;
    sizeBytes: number;
    filePath: string;
  }>;
  downloadAndApplyWebBundle(options: { url: string; version: string }): Promise<OtaBundleApplyResult>;
  reloadActiveWebBundle(): Promise<{ reloaded: boolean; path?: string }>;
  markOtaBootHealthy(): Promise<{ marked: boolean }>;
  getActiveWebBundleInfo(): Promise<ActiveOtaBundleInfo>;
  fetchOtaManifest(options: { url: string }): Promise<{ body: string }>;
  openExternalUrl(options: { url: string }): Promise<{ opened: boolean }>;
  addListener(
    eventName: 'updateDownloadProgress',
    listenerFunc: (event: UpdateDownloadProgress) => void
  ): Promise<PluginListenerHandle>;
}

export const AppUpdaterNative = registerPlugin<AppUpdaterPluginInterface>('AppUpdater');

export function isNativeAndroidUpdaterAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function getInstalledAppVersion(): Promise<InstalledAppVersion> {
  if (isNativeAndroidUpdaterAvailable()) {
    try {
      const info = await AppUpdaterNative.getAppVersion();
      return {
        versionName: String(info.versionName || APP_VERSION_NAME),
        versionCode: Number(info.versionCode) || APP_VERSION_CODE,
        packageName: info.packageName || 'com.studyquiz.ai',
        platform: 'android-native',
      };
    } catch {
      return {
        versionName: APP_VERSION_NAME,
        versionCode: APP_VERSION_CODE,
        packageName: 'com.studyquiz.ai',
        platform: 'android-native',
      };
    }
  }
  return {
    versionName: APP_VERSION_NAME,
    versionCode: APP_VERSION_CODE,
    packageName: 'com.studyquiz.ai',
    platform: 'web',
  };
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

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

interface GitHubLatestReleasePayload {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAsset[];
}

interface RemoteVersionManifestPayload {
  versionName?: string;
  versionCode?: number;
  nativeVersionCode?: number;
  webBundleVersion?: string;
  apkUrl?: string;
  releasePageUrl?: string;
  apiBaseUrl?: string;
  publishedAt?: string;
  forceUpdate?: boolean;
  releaseNotes?: string[] | string;
}

function parseReleaseNotesLines(raw: string[] | string | undefined): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((line) => String(line).replace(/^[-*•]\s*/, '').trim())
      .filter((line) => line && !/^(?:nativeVersionCode|versionCode|webBundleVersion):/i.test(line))
      .slice(0, 6);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/\r?\n/)
      .map((line) => line.replace(/^#+\s*/, '').replace(/^[-*•]\s*/, '').trim())
      .filter(
        (line) =>
          line.length >= 4 && !/^(?:nativeVersionCode|versionCode|webBundleVersion):/i.test(line)
      )
      .slice(0, 6);
  }
  return [];
}

function normalizeHttpsUrl(url: unknown, fallback: string): string {
  const s = typeof url === 'string' ? url.trim() : '';
  return s.startsWith('https://') ? s : fallback;
}

function parseGitHubRelease(data: GitHubLatestReleasePayload | null): AppUpdateReleaseInfo | null {
  if (!data || data.draft || data.prerelease) return null;
  const rawVersion = String(data.tag_name || data.name || '').trim();
  const versionName = rawVersion.replace(/^v/i, '').trim();
  if (!versionName || !/\d/.test(versionName)) return null;

  const assets = Array.isArray(data.assets) ? data.assets : [];
  const apkAsset =
    assets.find(
      (a) =>
        typeof a.name === 'string' &&
        a.name.toLowerCase().endsWith('.apk') &&
        typeof a.browser_download_url === 'string' &&
        a.browser_download_url.startsWith('https://')
    ) ?? null;

  const apkUrl = normalizeHttpsUrl(apkAsset?.browser_download_url, DEFAULT_APK_DOWNLOAD_URL);
  const releasePageUrl = normalizeHttpsUrl(data.html_url, DEFAULT_RELEASE_PAGE_URL);
  const releaseNotes = parseReleaseNotesLines(data.body);
  const bodyStr = String(data.body || '');
  const nativeCodeMatch = bodyStr.match(/nativeVersionCode:\s*(\d+)/i);
  const codeMatch = bodyStr.match(/versionCode:\s*(\d+)/i);
  const webBundleMatch = bodyStr.match(/webBundleVersion:\s*([0-9A-Za-z._-]+)/i);
  const versionCode = codeMatch ? Number.parseInt(codeMatch[1], 10) : undefined;
  const nativeVersionCode = nativeCodeMatch
    ? Number.parseInt(nativeCodeMatch[1], 10)
    : versionCode;

  return {
    versionName,
    versionCode: versionCode && versionCode > 0 ? versionCode : undefined,
    nativeVersionCode: nativeVersionCode && nativeVersionCode > 0 ? nativeVersionCode : undefined,
    webBundleVersion: webBundleMatch ? webBundleMatch[1].trim() : undefined,
    apkUrl,
    releasePageUrl,
    publishedAt: data.published_at,
    forceUpdate: false,
    releaseNotes:
      releaseNotes.length > 0
        ? releaseNotes
        : ['Performance improvements, latest fixes, and new StudyQuiz AI features.'],
    source: 'github-release',
  };
}

function parseVersionManifest(data: RemoteVersionManifestPayload | null): AppUpdateReleaseInfo | null {
  if (!data || typeof data.versionName !== 'string') return null;
  const versionName = data.versionName.replace(/^v/i, '').trim();
  if (!versionName || !/\d/.test(versionName)) return null;

  const versionCode =
    typeof data.versionCode === 'number' && Number.isFinite(data.versionCode) && data.versionCode > 0
      ? Math.floor(data.versionCode)
      : undefined;
  const nativeVersionCode =
    typeof data.nativeVersionCode === 'number' &&
    Number.isFinite(data.nativeVersionCode) &&
    data.nativeVersionCode > 0
      ? Math.floor(data.nativeVersionCode)
      : versionCode;

  const releaseNotes = parseReleaseNotesLines(data.releaseNotes);

  return {
    versionName,
    versionCode,
    nativeVersionCode,
    webBundleVersion:
      typeof data.webBundleVersion === 'string' && data.webBundleVersion.trim()
        ? data.webBundleVersion.trim()
        : undefined,
    apkUrl: normalizeHttpsUrl(data.apkUrl, DEFAULT_APK_DOWNLOAD_URL),
    releasePageUrl: normalizeHttpsUrl(data.releasePageUrl, DEFAULT_RELEASE_PAGE_URL),
    publishedAt: typeof data.publishedAt === 'string' ? data.publishedAt : undefined,
    forceUpdate: Boolean(data.forceUpdate),
    releaseNotes:
      releaseNotes.length > 0
        ? releaseNotes
        : ['Bug fixes, smoother performance, and the latest StudyQuiz AI improvements.'],
    source: 'version-manifest',
  };
}

function pickBestCandidate(
  gh: AppUpdateReleaseInfo | null,
  manifest: AppUpdateReleaseInfo | null
): AppUpdateReleaseInfo | null {
  if (!gh && !manifest) return null;
  if (gh && !manifest) return gh;
  if (!gh && manifest) return manifest;
  if (!gh || !manifest) return null;

  const cmp = compareSemver(gh.versionName, manifest.versionName);
  if (cmp > 0) {
    return gh;
  }
  if (cmp < 0) {
    return manifest;
  }
  // Same semantic version: prefer the candidate with higher versionCode and merge direct APK URL
  const ghCode = gh.nativeVersionCode ?? gh.versionCode ?? 0;
  const manifestCode = manifest.nativeVersionCode ?? manifest.versionCode ?? 0;
  const mergedCode = Math.max(ghCode, manifestCode) || undefined;
  const preferGh = ghCode > manifestCode;
  return {
    versionName: preferGh ? gh.versionName : manifest.versionName,
    versionCode: mergedCode,
    nativeVersionCode: mergedCode,
    webBundleVersion: gh.webBundleVersion || manifest.webBundleVersion,
    apkUrl: gh.apkUrl !== DEFAULT_APK_DOWNLOAD_URL ? gh.apkUrl : manifest.apkUrl,
    releasePageUrl: gh.releasePageUrl || manifest.releasePageUrl,
    publishedAt: gh.publishedAt || manifest.publishedAt,
    forceUpdate: Boolean(gh.forceUpdate || manifest.forceUpdate),
    releaseNotes:
      preferGh && gh.releaseNotes.length > 0
        ? gh.releaseNotes
        : manifest.releaseNotes.length > 0
          ? manifest.releaseNotes
          : gh.releaseNotes,
    source: 'merged',
  };
}

async function fetchLatestGitHubRelease(): Promise<AppUpdateReleaseInfo | null> {
  const latest = await fetchJsonWithTimeout<GitHubLatestReleasePayload>(
    GITHUB_LATEST_RELEASE_API_URL,
    7000
  );
  const parsedLatest = parseGitHubRelease(latest);
  if (parsedLatest) return parsedLatest;

  // Fallback to releases list in case /releases/latest returned 404 or tag wasn't marked latest
  const list = await fetchJsonWithTimeout<GitHubLatestReleasePayload[]>(
    GITHUB_RELEASES_LIST_API_URL,
    7000
  );
  if (!Array.isArray(list)) return null;
  let best: AppUpdateReleaseInfo | null = null;
  for (const item of list) {
    const candidate = parseGitHubRelease(item);
    if (candidate) {
      best = pickBestCandidate(best, candidate);
    }
  }
  return best;
}

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  const installed = await getInstalledAppVersion();
  const checkedAt = new Date().toISOString();

  const cacheBust = `t=${Date.now()}`;
  const apiBase = getActiveApiBaseUrl();
  const backendReleaseUrl = `${apiBase}/api/app/latest-release?${cacheBust}`;

  // Fast-path: GitHub Releases + raw version.json resolve in <1s without waiting for Render cold start.
  // Backend /api/app/latest-release still runs in parallel with a short 4.5s budget when GitHub succeeds,
  // or full 16s fallback if GitHub is rate-limited/unreachable.
  const backendPromise = fetchJsonWithTimeout<RemoteVersionManifestPayload>(
    backendReleaseUrl,
    16_000
  );
  const [ghCandidate, manifestRes] = await Promise.all([
    fetchLatestGitHubRelease(),
    fetchJsonWithTimeout<RemoteVersionManifestPayload>(
      `${REMOTE_VERSION_MANIFEST_URL}?${cacheBust}`,
      7000
    ),
  ]);

  if (manifestRes && typeof manifestRes.apiBaseUrl === 'string' && manifestRes.apiBaseUrl.trim()) {
    setDiscoveredApiBaseUrl(manifestRes.apiBaseUrl);
  }

  const manifestCandidate = parseVersionManifest(manifestRes);
  const fastCombined = pickBestCandidate(ghCandidate, manifestCandidate);

  // If GitHub/manifest already gave us a result, wait at most 2.5s for backend enrichment;
  // otherwise wait for backend (e.g. if GitHub API was rate-limited on mobile carrier IP).
  const backendReleaseRes = fastCombined
    ? await Promise.race([
        backendPromise,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2500)),
      ])
    : await backendPromise;

  const backendCandidate = parseVersionManifest(backendReleaseRes);
  const combinedRemote = pickBestCandidate(fastCombined, backendCandidate);

  if (!combinedRemote) {
    return {
      updateAvailable: false,
      installed,
      latest: null,
      checkedAt,
      offline: true,
    };
  }

  const updateAvailable = isRemoteVersionNewer(installed, combinedRemote);

  return {
    updateAvailable,
    installed,
    latest: combinedRemote,
    checkedAt,
    offline: false,
  };
}

export async function downloadAndInstallUpdate(
  release: AppUpdateReleaseInfo,
  onProgress?: (progress: UpdateDownloadProgress) => void
): Promise<{ mode: 'android-installer' | 'web-download' }> {
  const apkUrl = normalizeHttpsUrl(release.apkUrl, DEFAULT_APK_DOWNLOAD_URL);

  if (!isNativeAndroidUpdaterAvailable()) {
    onProgress?.({ stage: 'downloading', percent: 100, downloadedBytes: 0, totalBytes: 0 });
    const link = document.createElement('a');
    link.href = apkUrl;
    link.setAttribute('download', `StudyQuiz-AI-v${release.versionName}.apk`);
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
    onProgress?.({ stage: 'done', percent: 100, downloadedBytes: 0, totalBytes: 0 });
    return { mode: 'web-download' };
  }

  // Step 1: Ensure Android "Install unknown apps" permission is granted
  const permCheck = await AppUpdaterNative.canRequestPackageInstalls();
  if (!permCheck.granted) {
    onProgress?.({ stage: 'permission', percent: 0, downloadedBytes: 0, totalBytes: -1 });
    const requested = await AppUpdaterNative.requestInstallPermission();
    if (!requested.granted) {
      throw new Error(
        'Please enable "Allow from this source" in Android Install Unknown Apps settings, then tap Update Now again.'
      );
    }
  }

  // Step 2: Subscribe to live native download progress and download + open Android PackageInstaller
  let listenerHandle: PluginListenerHandle | null = null;
  try {
    listenerHandle = await AppUpdaterNative.addListener('updateDownloadProgress', (evt) => {
      onProgress?.(evt);
    });
  } catch {
    listenerHandle = null;
  }

  try {
    onProgress?.({ stage: 'connecting', percent: 0, downloadedBytes: 0, totalBytes: -1 });
    await AppUpdaterNative.downloadAndInstallApk({ url: apkUrl });
    onProgress?.({ stage: 'done', percent: 100, downloadedBytes: 0, totalBytes: 0 });
    return { mode: 'android-installer' };
  } finally {
    if (listenerHandle) {
      await listenerHandle.remove().catch(() => {});
    }
  }
}

export async function openUpdateInExternalBrowser(url: string): Promise<void> {
  const safeUrl = normalizeHttpsUrl(url, DEFAULT_RELEASE_PAGE_URL);
  if (isNativeAndroidUpdaterAvailable()) {
    await AppUpdaterNative.openExternalUrl({ url: safeUrl });
    return;
  }
  const link = document.createElement('a');
  link.href = safeUrl;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  link.remove();
}
