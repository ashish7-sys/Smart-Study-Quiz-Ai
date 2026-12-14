/**
 * Pure helper to detect when the web app is running inside the native Android
 * Device Assistant Smartboard overlay WebView (`HinataAssistActivity`).
 *
 * When true, the app MUST mount EmbeddedSmartboardOverlayHost directly and NEVER
 * show the full-screen Sign-In / AuthScreen modal.
 */

export interface SmartboardEmbedEnvLike {
  search?: string;
  hash?: string;
  hasAndroidSmartboardBridge?: boolean;
  hasSmartboardPayload?: boolean;
  hasEmbedFlag?: boolean;
  hasSessionEmbedFlag?: boolean;
}

const SESSION_EMBED_KEY = 'sq_hinata_embed_smartboard';

export function isEmbeddedSmartboardEnv(env: SmartboardEmbedEnvLike): boolean {
  const search = String(env.search || '');
  const hash = String(env.hash || '');
  if (/(?:^|[?&])embedSmartboard=1(?:&|$)/.test(search)) return true;
  if (hash.includes('embedSmartboard=1')) return true;
  if (env.hasAndroidSmartboardBridge) return true;
  if (env.hasSmartboardPayload) return true;
  if (env.hasEmbedFlag) return true;
  if (env.hasSessionEmbedFlag) return true;
  return false;
}

export function shouldBypassAuthForEmbeddedSmartboard(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    AndroidSmartboardBridge?: unknown;
    __HINATA_SMARTBOARD_PAYLOAD__?: unknown;
    __HINATA_EMBED_SMARTBOARD__?: unknown;
  };
  let hasSessionFlag = false;
  try {
    hasSessionFlag = window.sessionStorage?.getItem(SESSION_EMBED_KEY) === '1';
  } catch {
    // ignore storage errors
  }
  const detected = isEmbeddedSmartboardEnv({
    search: window.location?.search || '',
    hash: window.location?.hash || '',
    hasAndroidSmartboardBridge: typeof win.AndroidSmartboardBridge !== 'undefined',
    hasSmartboardPayload: typeof win.__HINATA_SMARTBOARD_PAYLOAD__ !== 'undefined',
    hasEmbedFlag: Boolean(win.__HINATA_EMBED_SMARTBOARD__),
    hasSessionEmbedFlag: hasSessionFlag,
  });
  if (detected && !hasSessionFlag) {
    try {
      window.sessionStorage?.setItem(SESSION_EMBED_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }
  return detected;
}
