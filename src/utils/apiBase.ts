import { FALLBACK_PRODUCTION_API_URL } from '../config/appVersion';

export const DEPLOYED_SMARTBOARD_API_URL = FALLBACK_PRODUCTION_API_URL;

export interface SmartboardUrlEnvironment {
  isNative?: boolean;
  isEmbeddedOverlay?: boolean;
  hinataApiBase?: string;
  bridgeApiBase?: string;
  activeApiBase?: string;
  envApiBase?: string;
  locationProtocol?: string;
  locationHost?: string;
  locationHostname?: string;
  locationPort?: string;
  locationSearch?: string;
  locationHash?: string;
}

function isLocalhostUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0' || h === '[::1]';
  } catch {
    return /localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(rawUrl);
  }
}

export function normalizeRemoteHttpBase(rawUrl: string | null | undefined): string {
  const cleaned = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!cleaned || !/^https?:\/\//i.test(cleaned)) return '';
  if (isLocalhostUrl(cleaned)) return '';
  return cleaned;
}

function getSafeEnvApiBase(): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> })?.env;
    if (metaEnv && typeof metaEnv.VITE_API_BASE_URL === 'string') {
      return metaEnv.VITE_API_BASE_URL.trim().replace(/\/+$/, '');
    }
  } catch {
    // Ignore when imported outside Vite (e.g. Node unit tests)
  }
  return '';
}

export function readBrowserSmartboardUrlEnvironment(
  overrides?: Partial<SmartboardUrlEnvironment>
): SmartboardUrlEnvironment {
  if (typeof window === 'undefined') {
    return {
      isNative: false,
      isEmbeddedOverlay: false,
      envApiBase: getSafeEnvApiBase(),
      ...overrides,
    };
  }

  const win = window as unknown as {
    __HINATA_API_BASE__?: string;
    __HINATA_EMBED_SMARTBOARD__?: unknown;
    AndroidSmartboardBridge?: { getApiBaseUrl?: () => string };
    Capacitor?: { isNativePlatform?: () => boolean };
  };

  let bridgeApiBase = '';
  try {
    bridgeApiBase =
      typeof win.AndroidSmartboardBridge?.getApiBaseUrl === 'function'
        ? String(win.AndroidSmartboardBridge.getApiBaseUrl() || '').trim()
        : '';
  } catch {
    bridgeApiBase = '';
  }

  let isNative = false;
  try {
    isNative = Boolean(
      win.Capacitor?.isNativePlatform?.() ||
        window.location?.protocol === 'capacitor:' ||
        window.location?.protocol === 'file:'
    );
  } catch {
    isNative = false;
  }

  let embedFlagInSession = false;
  try {
    embedFlagInSession = window.sessionStorage?.getItem('sq_hinata_embed_smartboard') === '1';
  } catch {
    embedFlagInSession = false;
  }

  const isEmbeddedOverlay = Boolean(
    win.__HINATA_EMBED_SMARTBOARD__ ||
      win.AndroidSmartboardBridge ||
      embedFlagInSession ||
      /embedSmartboard=1/i.test(window.location?.search || '') ||
      /embedSmartboard=1/i.test(window.location?.hash || '')
  );

  return {
    isNative,
    isEmbeddedOverlay,
    hinataApiBase: typeof win.__HINATA_API_BASE__ === 'string' ? win.__HINATA_API_BASE__.trim() : '',
    bridgeApiBase,
    envApiBase: getSafeEnvApiBase(),
    locationProtocol: window.location?.protocol || '',
    locationHost: window.location?.host || '',
    locationHostname: window.location?.hostname || '',
    locationPort: window.location?.port || '',
    locationSearch: window.location?.search || '',
    locationHash: window.location?.hash || '',
    ...overrides,
  };
}

/**
 * Resolves the HTTP backend base URL for the AI Smartboard.
 * - On Capacitor Android APK, Device Assistant Pop-Up, or bare `localhost` without a web dev port,
 *   NEVER resolves to `localhost` — always returns the deployed HTTPS backend URL.
 * - In standard browser web dev (`http://localhost:3000`) or deployed Express web origin, returns `''`
 *   (same-origin) unless an explicit remote URL is active.
 */
export function resolveSmartboardBackendHttpUrl(env?: Partial<SmartboardUrlEnvironment>): string {
  const resolved = readBrowserSmartboardUrlEnvironment(env);

  const explicitRemote =
    normalizeRemoteHttpBase(resolved.hinataApiBase) ||
    normalizeRemoteHttpBase(resolved.bridgeApiBase) ||
    normalizeRemoteHttpBase(resolved.activeApiBase) ||
    normalizeRemoteHttpBase(resolved.envApiBase);

  const proto = String(resolved.locationProtocol || '').toLowerCase();
  const hostname = String(resolved.locationHostname || '').toLowerCase();
  const port = String(resolved.locationPort || '').trim();
  const search = String(resolved.locationSearch || '');
  const hash = String(resolved.locationHash || '');

  const isBareLocalhostWebView =
    (hostname === 'localhost' || hostname === '127.0.0.1') && !port;
  const isNativeOrOverlay = Boolean(
    resolved.isNative ||
      resolved.isEmbeddedOverlay ||
      proto === 'capacitor:' ||
      proto === 'file:' ||
      /embedSmartboard=1/i.test(search) ||
      /embedSmartboard=1/i.test(hash) ||
      isBareLocalhostWebView
  );

  if (explicitRemote) {
    return explicitRemote;
  }

  if (isNativeOrOverlay) {
    return DEPLOYED_SMARTBOARD_API_URL;
  }

  return '';
}

/**
 * Resolves the absolute backend API URL.
 * Guarantees https://studyquiz-ai-api.onrender.com on Capacitor Android APKs,
 * Assistant Pop-Up WebViews, or any environment where relative fetch would fail.
 */
export function getApiBaseUrl(): string {
  const resolved = resolveSmartboardBackendHttpUrl();
  if (resolved) return resolved;
  return DEPLOYED_SMARTBOARD_API_URL;
}

/**
 * Resolves the Live Tutor WebSocket URL (`/ws/whiteboard-tutor`).
 * Guarantees `wss://studyquiz-ai-api.onrender.com/ws/whiteboard-tutor` (or configured remote host)
 * on Capacitor Android APKs and Device Assistant Pop-Ups — NEVER `wss://localhost/ws/whiteboard-tutor`.
 */
export function resolveSmartboardWsUrl(env?: Partial<SmartboardUrlEnvironment>): string {
  const resolved = readBrowserSmartboardUrlEnvironment(env);
  const remoteHttpBase = resolveSmartboardBackendHttpUrl(resolved);

  if (remoteHttpBase) {
    const u = new URL(remoteHttpBase);
    const wsProto = u.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProto}//${u.host}/ws/whiteboard-tutor`;
  }

  const host = String(resolved.locationHost || '').trim();
  const proto = String(resolved.locationProtocol || '').toLowerCase();
  if (!host || /^localhost$/i.test(host) || /^127\.0\.0\.1$/i.test(host)) {
    const remote = new URL(DEPLOYED_SMARTBOARD_API_URL);
    return `wss://${remote.host}/ws/whiteboard-tutor`;
  }

  const wsProto = proto === 'https:' ? 'wss:' : 'ws:';
  return `${wsProto}//${host}/ws/whiteboard-tutor`;
}

export interface WakeBackendOptions {
  maxRetries?: number;
  totalBudgetMs?: number;
  retryDelayMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Pings `${backendHttpUrl}/api/health` with up to `maxRetries` (default 2) automatic retries
 * within `totalBudgetMs` (default 15s) to wake Render Free Tier cleanly before opening WebSockets.
 */
export async function wakeBackendHealth(
  backendHttpUrl: string,
  options: WakeBackendOptions = {}
): Promise<boolean> {
  const maxRetries = Math.max(0, options.maxRetries ?? 2);
  const totalBudgetMs = Math.max(2000, options.totalBudgetMs ?? 15_000);
  const retryDelayMs = Math.max(100, options.retryDelayMs ?? 1500);
  const fetchFn = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) return false;

  const cleanBase = backendHttpUrl.trim().replace(/\/+$/, '');
  const healthUrl = cleanBase ? `${cleanBase}/api/health` : '/api/health';
  const deadline = Date.now() + totalBudgetMs;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (options.signal?.aborted) return false;
    const remaining = deadline - Date.now();
    if (remaining <= 200) break;

    const attemptsLeft = maxRetries - attempt + 1;
    const attemptTimeoutMs = Math.max(1200, Math.min(remaining, Math.floor(remaining / attemptsLeft) + 800));
    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), attemptTimeoutMs);

    try {
      const res = await fetchFn(healthUrl, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      const ct = (res.headers?.get?.('content-type') || '').toLowerCase();
      if (res.ok && !ct.includes('text/html')) {
        if (ct.includes('application/json')) {
          const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
          if (data?.ok !== false) {
            return true;
          }
        } else {
          return true;
        }
      }
    } catch {
      // Server still waking up or transient network error
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onParentAbort);
    }

    if (attempt < maxRetries && !options.signal?.aborted) {
      const postWaitRemaining = deadline - Date.now();
      if (postWaitRemaining <= 400) break;
      await sleepWithAbort(Math.min(retryDelayMs, postWaitRemaining - 350), options.signal);
    }
  }

  return false;
}

export const PERSONAL_GEMINI_KEY_STORAGE_KEY = 'studyquiz_personal_gemini_key_v1';

export function getUserPersonalGeminiKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage?.getItem(PERSONAL_GEMINI_KEY_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function buildSmartboardHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(extra || {}),
  };
  const userKey = getUserPersonalGeminiKey();
  if (userKey) {
    headers['x-user-gemini-key'] = userKey;
  }
  return headers;
}

