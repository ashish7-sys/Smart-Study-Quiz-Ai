export interface AssistantModeInput {
  search?: string;
  pathname?: string;
  hash?: string;
  hasAssistantFlag?: boolean;
  hasAndroidAssistantBridge?: boolean;
}

/**
 * Pure detector for Android Device Assistant Pop-Up / Overlay routes.
 * Used alongside `shouldBypassAuthForEmbeddedSmartboard()` so the Login screen
 * NEVER renders when the app or Smartboard is opened inside the floating pop-up.
 */
export function isDeviceAssistantPopup(input?: AssistantModeInput): boolean {
  if (!input) {
    if (typeof window === 'undefined') return false;
    const win = window as unknown as Record<string, unknown>;
    return isDeviceAssistantPopup({
      search: window.location?.search || '',
      pathname: window.location?.pathname || '',
      hash: window.location?.hash || '',
      hasAssistantFlag: Boolean(win.__HINATA_ASSISTANT_MODE__ || win.__HINATA_EMBED_SMARTBOARD__),
      hasAndroidAssistantBridge: Boolean(
        win.AndroidAssistantBridge || win.AndroidSmartboardBridge
      ),
    });
  }

  if (input.hasAssistantFlag || input.hasAndroidAssistantBridge) return true;
  const search = input.search || '';
  const pathname = input.pathname || '';
  const hash = input.hash || '';
  const params = new URLSearchParams(search);
  return (
    params.get('assistant') === '1' ||
    params.get('overlay') === '1' ||
    params.get('embedSmartboard') === '1' ||
    pathname.includes('/assistant') ||
    hash.includes('assistant=1') ||
    hash.includes('overlay=1') ||
    hash.includes('embedSmartboard=1')
  );
}

/**
 * Silently reads any synced auth token exposed by local storage or the native Android bridge
 * without ever blocking assistant or smartboard usage.
 */
export function getSyncedAssistantAuthToken(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const win = window as unknown as {
      AndroidAssistantBridge?: { getAuthToken?: () => string };
      AndroidSmartboardBridge?: { getAuthToken?: () => string };
    };
    const stored =
      typeof localStorage !== 'undefined' ? localStorage.getItem('studyquiz_synced_id_token') : null;
    if (stored && stored.trim()) return stored.trim();
    const fromAssistant = win.AndroidAssistantBridge?.getAuthToken?.();
    if (fromAssistant && fromAssistant.trim()) return fromAssistant.trim();
    const fromSmartboard = win.AndroidSmartboardBridge?.getAuthToken?.();
    if (fromSmartboard && fromSmartboard.trim()) return fromSmartboard.trim();
    return null;
  } catch {
    return null;
  }
}
