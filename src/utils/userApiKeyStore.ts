export const PERSONAL_GEMINI_KEY_STORAGE = 'studyquiz_personal_gemini_key_v1';
export const PERSONAL_GEMINI_KEY_SAVED_AT_STORAGE = 'studyquiz_personal_gemini_key_saved_at_v1';
export const BYOK_SESSION_SKIP_KEY = 'studyquiz_byok_skipped_this_session_v1';
export const BYOK_VIEW_WINDOW_MS = 60 * 1000; // Strict 60-second reveal window

export interface KeyFormatAnalysis {
  isValidFormat: boolean;
  keyType: 'NEW_AQ_KEY' | 'LEGACY_AIZA_KEY' | 'INVALID';
  charCount: number;
  message: string;
}

interface CapacitorPreferencesLike {
  get(opts: { key: string }): Promise<{ value: string | null }>;
  set(opts: { key: string; value: string }): Promise<void>;
  remove(opts: { key: string }): Promise<void>;
}

function getNativePreferences(): CapacitorPreferencesLike | null {
  if (typeof window === 'undefined') return null;
  try {
    const cap = (window as unknown as {
      Capacitor?: { Plugins?: { Preferences?: CapacitorPreferencesLike } };
    })?.Capacitor;
    const prefs = cap?.Plugins?.Preferences;
    if (prefs && typeof prefs.get === 'function' && typeof prefs.set === 'function') {
      return prefs;
    }
  } catch {
    // Ignore restricted environments
  }
  return null;
}

/**
 * Strips invisible Unicode zero-width characters, BOM, and surrounding quotes
 * that Android clipboards/keyboards (Gboard/Samsung Keyboard) occasionally inject.
 * Preserves internal spaces so analyzeGeminiKeyFormat can still flag accidental extra text.
 */
export function sanitizeGeminiKeyInput(rawInput: string): string {
  const cleaned = String(rawInput || '')
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/^[\s\u00A0\u202F]+|[\s\u00A0\u202F]+$/g, '');
  // Strip wrapping straight/smart quotes if copied from a JSON/env snippet
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
      (cleaned.startsWith('\u201C') && cleaned.endsWith('\u201D')) ||
      (cleaned.startsWith('\u2018') && cleaned.endsWith('\u2019')))
  ) {
    return cleaned.slice(1, -1).replace(/^[\s\u00A0\u202F]+|[\s\u00A0\u202F]+$/g, '');
  }
  return cleaned;
}

export function analyzeGeminiKeyFormat(rawInput: string): KeyFormatAnalysis {
  const key = sanitizeGeminiKeyInput(rawInput);
  const charCount = key.length;

  if (!key) {
    return { isValidFormat: false, keyType: 'INVALID', charCount: 0, message: '' };
  }
  if (/\s/.test(key)) {
    return {
      isValidFormat: false,
      keyType: 'INVALID',
      charCount,
      message: 'Key cannot contain spaces or line breaks.',
    };
  }
  // Google AI Studio new AQ. keys
  if (/^AQ\.[A-Za-z0-9._-]{35,140}$/.test(key)) {
    return {
      isValidFormat: true,
      keyType: 'NEW_AQ_KEY',
      charCount,
      message: `Valid Google AI Studio AQ key (${charCount} chars)`,
    };
  }
  // Legacy AIza keys (39 chars)
  if (/^AIza[A-Za-z0-9_-]{35}$/.test(key)) {
    return {
      isValidFormat: true,
      keyType: 'LEGACY_AIZA_KEY',
      charCount,
      message: `Valid legacy AIza key (${charCount} chars)`,
    };
  }
  if (!key.startsWith('AQ.') && !key.startsWith('AIza')) {
    return {
      isValidFormat: false,
      keyType: 'INVALID',
      charCount,
      message: 'Key must start with "AQ." or "AIza".',
    };
  }
  return {
    isValidFormat: false,
    keyType: 'INVALID',
    charCount,
    message: `Incomplete length (${charCount} chars). Copy the full key from AI Studio.`,
  };
}

/**
 * Hydrates localStorage from Capacitor Preferences on native app launch
 * so the key persists cleanly across APK and OTA updates.
 */
export async function hydratePersonalGeminiKeyFromDevice(): Promise<string> {
  const existing = getPersonalGeminiKey();
  const prefs = getNativePreferences();
  if (!prefs) return existing;

  try {
    if (!existing) {
      const { value: storedKey } = await prefs.get({ key: PERSONAL_GEMINI_KEY_STORAGE });
      const { value: storedAt } = await prefs.get({ key: PERSONAL_GEMINI_KEY_SAVED_AT_STORAGE });
      if (storedKey && storedKey.trim()) {
        const clean = storedKey.trim();
        window.localStorage.setItem(PERSONAL_GEMINI_KEY_STORAGE, clean);
        if (storedAt) {
          window.localStorage.setItem(PERSONAL_GEMINI_KEY_SAVED_AT_STORAGE, storedAt);
        }
        window.dispatchEvent(new CustomEvent('studyquiz:personal-key-changed'));
        return clean;
      }
    } else {
      await prefs.set({ key: PERSONAL_GEMINI_KEY_STORAGE, value: existing });
    }
  } catch {
    // Ignore storage restrictions
  }
  return existing;
}

export function getPersonalGeminiKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return sanitizeGeminiKeyInput(window.localStorage.getItem(PERSONAL_GEMINI_KEY_STORAGE) || '');
  } catch {
    return '';
  }
}

export function getMaskedGeminiKey(key = getPersonalGeminiKey()): string {
  if (!key) return '';
  if (key.length <= 10) return '••••••••';
  return `${key.slice(0, 6)}••••••••${key.slice(-2)}`;
}

export function getRemainingRevealSeconds(nowMs = Date.now()): number {
  if (typeof window === 'undefined') return 0;
  try {
    const savedAt = Number(window.localStorage.getItem(PERSONAL_GEMINI_KEY_SAVED_AT_STORAGE) || '0');
    if (!savedAt || !Number.isFinite(savedAt)) return 0;
    const rem = Math.ceil((savedAt + BYOK_VIEW_WINDOW_MS - nowMs) / 1000);
    return rem > 0 ? rem : 0;
  } catch {
    return 0;
  }
}

export function savePersonalGeminiKey(apiKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = sanitizeGeminiKeyInput(apiKey);
    const now = String(Date.now());
    window.localStorage.setItem(PERSONAL_GEMINI_KEY_STORAGE, clean);
    window.localStorage.setItem(PERSONAL_GEMINI_KEY_SAVED_AT_STORAGE, now);
    window.sessionStorage.removeItem(BYOK_SESSION_SKIP_KEY);

    const prefs = getNativePreferences();
    if (prefs) {
      void prefs.set({ key: PERSONAL_GEMINI_KEY_STORAGE, value: clean });
      void prefs.set({ key: PERSONAL_GEMINI_KEY_SAVED_AT_STORAGE, value: now });
    }

    window.dispatchEvent(new CustomEvent('studyquiz:personal-key-changed'));
  } catch {
    // Ignore storage restrictions
  }
}

export function revokePersonalGeminiKey(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PERSONAL_GEMINI_KEY_STORAGE);
    window.localStorage.removeItem(PERSONAL_GEMINI_KEY_SAVED_AT_STORAGE);

    const prefs = getNativePreferences();
    if (prefs) {
      void prefs.remove({ key: PERSONAL_GEMINI_KEY_STORAGE });
      void prefs.remove({ key: PERSONAL_GEMINI_KEY_SAVED_AT_STORAGE });
    }

    window.dispatchEvent(new CustomEvent('studyquiz:personal-key-changed'));
  } catch {
    // Ignore storage restrictions
  }
}

export function isByokSkippedThisSession(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(BYOK_SESSION_SKIP_KEY) === '1';
  } catch {
    return false;
  }
}

export function skipByokForCurrentSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(BYOK_SESSION_SKIP_KEY, '1');
  } catch {
    // Ignore storage restrictions
  }
}

/**
 * Helper to attach the per-request BYOK header on frontend AI API calls.
 */
export function getPersonalKeyHeaders(): Record<string, string> {
  const key = getPersonalGeminiKey();
  return key ? { 'x-user-gemini-key': key } : {};
}
