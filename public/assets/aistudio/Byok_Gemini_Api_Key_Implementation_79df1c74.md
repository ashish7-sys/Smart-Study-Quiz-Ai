# Optional Personal Gemini API Key (BYOK) — Complete Implementation Specification & Reference Code

Implement the complete, policy-compliant **Optional Personal Gemini API Key (BYOK)** system across **App Startup / Login**, the **very top of Settings (`SettingsView.tsx`)**, and the **backend AI routes (`server.ts`)**, supporting both Google's new `AQ.` API keys and legacy `AIza` keys.

> **Implementation Flexibility Note:** Locate the exact matching files and paths in this repository (e.g., `src/App.tsx`, `SettingsView.tsx`, `server.ts`, API client helpers, and Tailwind/CSS theme tokens). Adapt imports, types, icon names, Capacitor plugin calls, and styling classes cleanly to match the existing project setup without breaking unrelated components or existing layouts. Preserve the exact behavior, links, security rules, and visual layout described below.

---

## Core Requirements

### 1. On-Login / Every-App-Open API Key Setup Pop-Up (`ApiKeySetupGateModal` + `App.tsx`)
- Whenever a logged-in user opens the app (and is **NOT** inside the Device Assistant Pop-Up overlay), hydrate local storage from Capacitor `Preferences` (if available) and check `getPersonalGeminiKey()`.
- If **no** personal API key is saved on the device yet (and the user has not skipped in the current session), automatically show `ApiKeySetupGateModal` on every app launch until a valid key is saved.
- Once a valid key is saved, **never** show this pop-up again on startup unless the user revokes their key.
- Include a session-only **"Skip for now"** button at the bottom of the pop-up (stored in `sessionStorage`, so it skips only the current session and lets the student continue on the default shared API key, while prompting again on next app open).
- **Exact Layout of `ApiKeySetupGateModal`:**
  - **Top:**
    - Heading: **"Please paste your API KEY"**
    - Paste input box with instant format & length analyzer + **Green Tick (`✓`)** on the right side when valid (or red cross when invalid) + one-tap Paste button.
    - **"Verify & Save API Key"** button: runs a live verification check via `POST /api/verify-user-key` and shows a clear red error `"API key is not working: ..."` if invalid.
  - **Middle 2-Column Section:**
    - **Left (`HOW CAN I FIND MY API KEY`):**
      - ☆ Click on this link 🔗 — **[Find API Key (`aistudio.google.com/apikey`)](https://aistudio.google.com/apikey)** *(direct link to the API key page)*
      - ☆ Login on **[Google AI Studio (`aistudio.google.com`)](https://aistudio.google.com)** *(your default API key is already auto-created on first login)*
      - ☆ Copy API key
      - ☆ Paste here
    - **Right:** A looping **video-style animated visual demo** showing:
      1. Opening AI Studio & signing in (`aistudio.google.com`)
      2. Viewing the auto-created `AQ....` key (`aistudio.google.com/apikey`)
      3. Tapping **Copy** on the key
      4. Pasting it here with an instant green checkmark (`✓`)
  - **Bottom (`○ About`):**
    - ● It's optional (for better experience)
    - ● 18+ only / parental permission required for younger users
    - ● Your key is fully private
    - ● Remove when you want
  - **Footer Action:** Session-only **"Skip for now"** button (shown on startup gate; hidden when opened from Settings to change a key).

### 2. `SECRETS` Section at the Very Top of Settings (`SecretsApiKeySection` + `SettingsView.tsx`)
- Render `SecretsApiKeySection` at the **VERY TOP of `SettingsView.tsx`** (above Student Profile).
- When saved, display `GEMINI_API_KEY - AQ.Ab8••••••••9X` (first 6 chars + masked dots + last 2 chars) with **Eye (`👁️`)**, **Change**, and **Revoke** buttons.
- **Strict 1-Minute (60-Second) Eye (`👁️`) View Window:** Allow viewing the full key via the Eye button **only** for 60 seconds immediately after saving (with a live countdown). Once 60 seconds pass, permanently lock and disable the Eye button for that saved key and auto-hide the plaintext.
- **Biometric / Device Lock Verification Before Revoke:** Require Android Fingerprint / Face / Device PIN confirmation (via Capacitor biometric plugin when running natively, with a safe WebAuthn / explicit confirmation fallback on web) before revoking the key.
- **Local-Only Device Storage:** Store strictly in local device storage (`localStorage` + Capacitor `Preferences` mirror) so it persists across APK & OTA updates, wipes automatically on app uninstall, and is **NEVER** stored in Firestore, logged, or shared with other users.

### 3. Backend Verification & Per-Request Routing (`server.ts` + AI Routes)
- Add `POST /api/verify-user-key` in `server.ts` (never log or persist the key).
- Ensure all AI routes read `req.headers['x-user-gemini-key']` per request in memory (via a shared helper) and fall back safely to `process.env.GEMINI_API_KEY`.
- Attach `'x-user-gemini-key'` from the frontend whenever `getPersonalGeminiKey()` returns a saved key.
- Verify `npm run build` and `tsc --noEmit` compile with **zero errors**.

---

## Complete TypeScript Reference Code

### File 1: `src/utils/userApiKeyStore.ts`

```ts
const KEY_STORAGE = 'studyquiz_personal_gemini_key_v1';
const SAVED_AT_STORAGE = 'studyquiz_personal_gemini_key_saved_at_v1';
const SESSION_SKIP_KEY = 'studyquiz_byok_skipped_this_session_v1';
const VIEW_WINDOW_MS = 60 * 1000; // Strict 60-second reveal window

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
  try {
    const cap = (window as any)?.Capacitor;
    const prefs = cap?.Plugins?.Preferences;
    if (prefs && typeof prefs.get === 'function' && typeof prefs.set === 'function') {
      return prefs as CapacitorPreferencesLike;
    }
  } catch {}
  return null;
}

export function analyzeGeminiKeyFormat(rawInput: string): KeyFormatAnalysis {
  const key = (rawInput || '').trim();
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
      const { value: storedKey } = await prefs.get({ key: KEY_STORAGE });
      const { value: storedAt } = await prefs.get({ key: SAVED_AT_STORAGE });
      if (storedKey && storedKey.trim()) {
        localStorage.setItem(KEY_STORAGE, storedKey.trim());
        if (storedAt) {
          localStorage.setItem(SAVED_AT_STORAGE, storedAt);
        }
        window.dispatchEvent(new CustomEvent('studyquiz:personal-key-changed'));
        return storedKey.trim();
      }
    } else {
      // Ensure Preferences mirror is in sync
      await prefs.set({ key: KEY_STORAGE, value: existing });
    }
  } catch {}
  return existing;
}

export function getPersonalGeminiKey(): string {
  try {
    return (localStorage.getItem(KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function getMaskedGeminiKey(key = getPersonalGeminiKey()): string {
  if (!key) return '';
  if (key.length <= 10) return '••••••••';
  return `${key.slice(0, 6)}••••••••${key.slice(-2)}`;
}

export function getRemainingRevealSeconds(): number {
  try {
    const savedAt = Number(localStorage.getItem(SAVED_AT_STORAGE) || '0');
    if (!savedAt) return 0;
    const rem = Math.ceil((savedAt + VIEW_WINDOW_MS - Date.now()) / 1000);
    return rem > 0 ? rem : 0;
  } catch {
    return 0;
  }
}

export function savePersonalGeminiKey(apiKey: string): void {
  try {
    const clean = apiKey.trim();
    const now = String(Date.now());
    localStorage.setItem(KEY_STORAGE, clean);
    localStorage.setItem(SAVED_AT_STORAGE, now);
    sessionStorage.removeItem(SESSION_SKIP_KEY);

    const prefs = getNativePreferences();
    if (prefs) {
      void prefs.set({ key: KEY_STORAGE, value: clean });
      void prefs.set({ key: SAVED_AT_STORAGE, value: now });
    }

    window.dispatchEvent(new CustomEvent('studyquiz:personal-key-changed'));
  } catch {}
}

export function revokePersonalGeminiKey(): void {
  try {
    localStorage.removeItem(KEY_STORAGE);
    localStorage.removeItem(SAVED_AT_STORAGE);

    const prefs = getNativePreferences();
    if (prefs) {
      void prefs.remove({ key: KEY_STORAGE });
      void prefs.remove({ key: SAVED_AT_STORAGE });
    }

    window.dispatchEvent(new CustomEvent('studyquiz:personal-key-changed'));
  } catch {}
}

export function isByokSkippedThisSession(): boolean {
  try {
    return sessionStorage.getItem(SESSION_SKIP_KEY) === '1';
  } catch {
    return false;
  }
}

export function skipByokForCurrentSession(): void {
  try {
    sessionStorage.setItem(SESSION_SKIP_KEY, '1');
  } catch {}
}

/**
 * Helper to attach the per-request BYOK header on frontend AI API calls.
 */
export function getPersonalKeyHeaders(): Record<string, string> {
  const key = getPersonalGeminiKey();
  return key ? { 'x-user-gemini-key': key } : {};
}
```

---

### File 2: `src/components/ApiKeySetupGateModal.tsx`

```tsx
import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  ExternalLink,
  ClipboardPaste,
  Loader2,
  ShieldCheck,
  Sparkles,
  Copy,
  Check,
  X,
  MousePointerClick,
} from 'lucide-react';
import {
  analyzeGeminiKeyFormat,
  savePersonalGeminiKey,
  skipByokForCurrentSession,
} from '../utils/userApiKeyStore';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  allowSkip?: boolean;
}

const AI_STUDIO_HOME_URL = 'https://aistudio.google.com';
const AI_STUDIO_APIKEY_URL = 'https://aistudio.google.com/apikey';

function resolveBackendUrl(): string {
  const envUrl = (import.meta as any).env?.VITE_API_BASE_URL;
  if (envUrl) return String(envUrl).replace(/\/$/, '');
  if (typeof window !== 'undefined' && window.location.hostname !== 'localhost') {
    return window.location.origin;
  }
  return 'https://studyquiz-ai-api.onrender.com';
}

export const ApiKeySetupGateModal: React.FC<Props> = ({
  isOpen,
  onClose,
  allowSkip = true,
}) => {
  const [inputKey, setInputKey] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [demoStep, setDemoStep] = useState(0);

  // Looping video-style walkthrough animation (0 -> 1 -> 2 -> 3)
  useEffect(() => {
    if (!isOpen) return;
    const timer = setInterval(() => {
      setDemoStep((s) => (s + 1) % 4);
    }, 1800);
    return () => clearInterval(timer);
  }, [isOpen]);

  if (!isOpen) return null;

  const analysis = analyzeGeminiKeyFormat(inputKey);

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setInputKey(text.trim());
        setApiError(null);
      }
    } catch {}
  };

  const handleVerifyAndSave = async () => {
    if (!analysis.isValidFormat) return;
    setVerifying(true);
    setApiError(null);
    try {
      const res = await fetch(`${resolveBackendUrl()}/api/verify-user-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: inputKey.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data?.valid) {
        setApiError(
          data?.error ||
            'API key is not working. Please verify your key in Google AI Studio and try again.'
        );
        return;
      }
      savePersonalGeminiKey(inputKey.trim());
      setInputKey('');
      onClose();
    } catch {
      setApiError('API key is not working: Unable to reach verification server.');
    } finally {
      setVerifying(false);
    }
  };

  const handleSkip = () => {
    skipByokForCurrentSession();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#070518]/90 backdrop-blur-md flex items-center justify-center p-3 overflow-y-auto text-white">
      <div className="w-full max-w-lg rounded-3xl bg-[#0c0826] border border-cyan-400/30 p-5 shadow-2xl space-y-4 my-auto">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-cyan-500/20 text-cyan-300">
              <Sparkles className="w-4 h-4" />
            </span>
            <h2 className="text-base font-bold tracking-wide text-white">
              Please paste your API KEY
            </h2>
          </div>
          {!allowSkip && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Input Box with Instant Format Analysis & Green Tick */}
        <div className="space-y-2">
          <div className="relative flex items-center">
            <input
              type="text"
              value={inputKey}
              onChange={(e) => {
                setInputKey(e.target.value);
                setApiError(null);
              }}
              placeholder="Paste your AQ.... or AIza... Gemini API key"
              className="w-full pl-3.5 pr-20 py-3 rounded-2xl bg-[#070518] border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
            />
            <div className="absolute right-2.5 flex items-center gap-1.5">
              {inputKey.trim().length > 0 &&
                (analysis.isValidFormat ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                ) : (
                  <XCircle className="w-5 h-5 text-rose-400" />
                ))}
              <button
                type="button"
                onClick={handlePaste}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-cyan-300"
                title="Paste from clipboard"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {analysis.message && (
            <div
              className={`text-[11px] px-1 ${
                analysis.isValidFormat ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {analysis.message}
            </div>
          )}

          {apiError && (
            <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200">
              {apiError}
            </div>
          )}

          <button
            type="button"
            disabled={!analysis.isValidFormat || verifying}
            onClick={handleVerifyAndSave}
            className="w-full py-3 rounded-2xl bg-gradient-to-r from-cyan-500 to-fuchsia-500 disabled:opacity-40 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 shadow-lg"
          >
            {verifying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Checking API key status...
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                Verify & Save API Key
              </>
            )}
          </button>
        </div>

        {/* Middle 2-Column Guide: Left Steps + Right Animated Video Demo */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          {/* Left Column: Steps with BOTH exact links */}
          <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3.5 space-y-2.5">
            <div className="text-[11px] font-bold tracking-wider text-cyan-300 uppercase">
              HOW CAN I FIND MY API KEY
            </div>
            <ul className="space-y-2 text-xs text-slate-200 leading-relaxed">
              <li className="flex items-start gap-1.5">
                <span className="text-amber-300 shrink-0">☆</span>
                <span>
                  Click on this link 🔗{' '}
                  <a
                    href={AI_STUDIO_APIKEY_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-cyan-300 underline underline-offset-2 hover:text-cyan-200 font-semibold break-all"
                  >
                    Find API Key
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                </span>
              </li>

              <li className="flex items-start gap-1.5">
                <span className="text-amber-300 shrink-0">☆</span>
                <span>
                  Login on{' '}
                  <a
                    href={AI_STUDIO_HOME_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-fuchsia-300 underline underline-offset-2 hover:text-fuchsia-200 font-semibold"
                  >
                    Google AI Studio
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>{' '}
                  <span className="text-[11px] text-slate-400">
                    (your default API key is already auto-created on first login)
                  </span>
                </span>
              </li>

              <li className="flex items-start gap-1.5">
                <span className="text-amber-300 shrink-0">☆</span>
                <span>Copy API key</span>
              </li>

              <li className="flex items-start gap-1.5">
                <span className="text-amber-300 shrink-0">☆</span>
                <span>Paste here</span>
              </li>
            </ul>
          </div>

          {/* Right Column: Looping Video-Style Animated Visual Demo */}
          <div className="rounded-2xl bg-[#070518] border border-cyan-400/20 p-3 flex flex-col justify-between min-h-[168px] relative overflow-hidden">
            {/* Fake mini browser bar */}
            <div className="flex items-center justify-between border-b border-white/10 pb-2 mb-2">
              <div className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-rose-400/80" />
                <span className="w-2 h-2 rounded-full bg-amber-400/80" />
                <span className="w-2 h-2 rounded-full bg-emerald-400/80" />
              </div>
              <span className="text-[10px] font-mono text-slate-400 truncate max-w-[140px]">
                {demoStep < 3 ? 'aistudio.google.com/apikey' : 'StudyQuiz AI'}
              </span>
            </div>

            {/* Animated Stage */}
            <div className="flex-1 flex flex-col justify-center space-y-2 text-[11px]">
              {demoStep === 0 && (
                <div className="space-y-2 animate-pulse">
                  <div className="text-cyan-300 font-semibold text-center">
                    1. Sign in to Google AI Studio
                  </div>
                  <div className="mx-auto w-fit px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 flex items-center gap-1.5 text-white">
                    <MousePointerClick className="w-3.5 h-3.5 text-cyan-300" />
                    <span>Continue with Google</span>
                  </div>
                </div>
              )}

              {demoStep === 1 && (
                <div className="space-y-1.5">
                  <div className="text-cyan-300 font-semibold">
                    2. Default Key Ready
                  </div>
                  <div className="p-2 rounded-xl bg-white/5 border border-cyan-400/30 flex items-center justify-between font-mono text-[10px]">
                    <span className="text-emerald-300">AQ.Ab8••••••••9X</span>
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 flex items-center gap-1">
                      <Copy className="w-3 h-3" /> Copy
                    </span>
                  </div>
                </div>
              )}

              {demoStep === 2 && (
                <div className="space-y-1.5">
                  <div className="text-emerald-300 font-semibold">
                    3. Copied to Clipboard
                  </div>
                  <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-400/40 flex items-center justify-between font-mono text-[10px]">
                    <span className="text-white">AQ.Ab8••••••••9X</span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-200 flex items-center gap-1">
                      <Check className="w-3 h-3" /> Copied
                    </span>
                  </div>
                </div>
              )}

              {demoStep === 3 && (
                <div className="space-y-1.5">
                  <div className="text-fuchsia-300 font-semibold">
                    4. Paste & Verified!
                  </div>
                  <div className="p-2 rounded-xl bg-white/5 border border-emerald-400/50 flex items-center justify-between font-mono text-[10px]">
                    <span className="text-slate-100">AQ.Ab8••••••••9X</span>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  </div>
                </div>
              )}
            </div>

            {/* Step Progress Dots */}
            <div className="flex items-center justify-center gap-1.5 pt-2">
              {[0, 1, 2, 3].map((step) => (
                <span
                  key={step}
                  className={`h-1.5 rounded-full transition-all duration-300 ${
                    demoStep === step
                      ? 'w-5 bg-cyan-400'
                      : 'w-1.5 bg-white/20'
                  }`}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Bottom About Section */}
        <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-3.5 space-y-1.5">
          <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <span className="text-cyan-300">○</span> About
          </div>
          <ul className="space-y-1 text-[11px] text-slate-300 pl-1">
            <li>● It&apos;s optional (for better experience)</li>
            <li>● 18+ only / parental permission required for younger users</li>
            <li>● Your key is fully private</li>
            <li>● Remove when you want</li>
          </ul>
        </div>

        {/* Session-only Skip Button */}
        {allowSkip && (
          <div className="pt-1 text-center">
            <button
              type="button"
              onClick={handleSkip}
              className="w-full py-2.5 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-300 transition-colors"
            >
              Skip for now
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
```

---

### File 3: `src/components/SecretsApiKeySection.tsx`

```tsx
import React, { useEffect, useState } from 'react';
import {
  KeyRound,
  Eye,
  EyeOff,
  Lock,
  RefreshCw,
  Trash2,
  ShieldAlert,
  Plus,
} from 'lucide-react';
import {
  getMaskedGeminiKey,
  getPersonalGeminiKey,
  getRemainingRevealSeconds,
  revokePersonalGeminiKey,
} from '../utils/userApiKeyStore';
import { ApiKeySetupGateModal } from './ApiKeySetupGateModal';

/**
 * Attempts native Android Fingerprint / Face / Device PIN verification via Capacitor
 * biometric plugins if available, falling back to an explicit confirmation prompt on web.
 */
async function verifyDeviceLockBeforeRevoke(): Promise<boolean> {
  try {
    const plugins = (window as any)?.Capacitor?.Plugins;
    const biometric = plugins?.NativeBiometric || plugins?.BiometricAuth;

    if (biometric?.verifyIdentity) {
      await biometric.verifyIdentity({
        reason: 'Confirm your identity to revoke your personal Gemini API key',
        title: 'Device Authentication Required',
        subtitle: 'Verify fingerprint, face, or device PIN',
        useFallback: true,
      });
      return true;
    }

    if (biometric?.authenticate) {
      await biometric.authenticate({
        reason: 'Confirm your identity to revoke your personal Gemini API key',
        allowDeviceCredential: true,
      });
      return true;
    }
  } catch (err: any) {
    // User canceled or failed native biometric prompt
    if (err) return false;
  }

  // Safe fallback for web / environments without native biometric bridge
  return window.confirm(
    'Are you sure you want to revoke and delete your personal Gemini API key from this device?'
  );
}

export const SecretsApiKeySection: React.FC = () => {
  const [savedKey, setSavedKey] = useState<string>(() => getPersonalGeminiKey());
  const [remainingSecs, setRemainingSecs] = useState<number>(() =>
    getRemainingRevealSeconds()
  );
  const [revealed, setRevealed] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const syncFromStore = () => {
    const key = getPersonalGeminiKey();
    const rem = getRemainingRevealSeconds();
    setSavedKey(key);
    setRemainingSecs(rem);
    if (rem <= 0) setRevealed(false);
  };

  useEffect(() => {
    window.addEventListener('studyquiz:personal-key-changed', syncFromStore);
    return () => {
      window.removeEventListener('studyquiz:personal-key-changed', syncFromStore);
    };
  }, []);

  // Strict 60-second countdown timer for the Eye reveal window
  useEffect(() => {
    if (!savedKey || remainingSecs <= 0) {
      setRevealed(false);
      return;
    }
    const timer = setInterval(() => {
      const rem = getRemainingRevealSeconds();
      setRemainingSecs(rem);
      if (rem <= 0) {
        setRevealed(false);
        clearInterval(timer);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [savedKey, remainingSecs]);

  const canReveal = Boolean(savedKey) && remainingSecs > 0;

  const handleToggleReveal = () => {
    if (!canReveal) return;
    setRevealed((prev) => !prev);
  };

  const handleRevoke = async () => {
    setRevokeError(null);
    const verified = await verifyDeviceLockBeforeRevoke();
    if (!verified) {
      setRevokeError('Device verification canceled. Key was not removed.');
      return;
    }
    revokePersonalGeminiKey();
    setRevealed(false);
  };

  return (
    <section className="rounded-3xl bg-[#0c0826] border border-cyan-400/25 p-4 shadow-xl space-y-3 text-white">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="p-2 rounded-xl bg-cyan-500/15 text-cyan-300">
            <KeyRound className="w-4 h-4" />
          </span>
          <div>
            <h3 className="text-xs font-bold tracking-widest uppercase text-cyan-300">
              SECRETS
            </h3>
            <p className="text-[11px] text-slate-400">
              Stored privately on this device only (never synced to cloud)
            </p>
          </div>
        </div>
      </div>

      {savedKey ? (
        <div className="space-y-3">
          {/* Key Display Row */}
          <div className="rounded-2xl bg-[#070518] border border-white/10 px-3.5 py-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-mono text-white break-all">
                <span className="text-cyan-300 font-semibold">GEMINI_API_KEY</span>
                <span className="text-slate-400"> - </span>
                <span>{revealed && canReveal ? savedKey : getMaskedGeminiKey(savedKey)}</span>
              </div>
              <div className="text-[10px] mt-1 text-slate-400">
                {canReveal
                  ? `View window open for ${remainingSecs}s`
                  : 'View window permanently locked after 60s for your security'}
              </div>
            </div>

            {/* Eye / Locked Button */}
            <button
              type="button"
              disabled={!canReveal}
              onClick={handleToggleReveal}
              title={
                canReveal
                  ? revealed
                    ? 'Hide API key'
                    : `View API key (${remainingSecs}s left)`
                  : 'View locked (60s window expired)'
              }
              className={`p-2 rounded-xl border shrink-0 transition-colors ${
                canReveal
                  ? 'bg-white/10 hover:bg-white/15 border-cyan-400/30 text-cyan-200'
                  : 'bg-white/5 border-white/10 text-slate-500 cursor-not-allowed'
              }`}
            >
              {!canReveal ? (
                <Lock className="w-4 h-4" />
              ) : revealed ? (
                <EyeOff className="w-4 h-4" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
            </button>
          </div>

          {revokeError && (
            <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-400/30 text-[11px] text-amber-200 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>{revokeError}</span>
            </div>
          )}

          {/* Action Buttons */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setIsModalOpen(true)}
              className="py-2.5 px-3 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white flex items-center justify-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5 text-cyan-300" />
              Change
            </button>
            <button
              type="button"
              onClick={handleRevoke}
              className="py-2.5 px-3 rounded-2xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-xs font-semibold text-rose-200 flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Revoke
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl bg-[#070518] border border-dashed border-white/15 p-3.5 flex items-center justify-between gap-3">
          <div className="text-xs text-slate-300">
            No personal Gemini API key saved. Using shared app key.
          </div>
          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="shrink-0 px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-fuchsia-500 text-slate-950 font-bold text-xs flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Key
          </button>
        </div>
      )}

      {/* Modal for adding/changing key from Settings (no Skip button needed here) */}
      <ApiKeySetupGateModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          syncFromStore();
        }}
        allowSkip={false}
      />
    </section>
  );
};
```

---

### File 4: Backend Verification & Per-Request Routing (`server.ts`)

```ts
import { GoogleGenAI } from '@google/genai';
import type { Request } from 'express';

/**
 * Resolves a per-request GoogleGenAI client in memory using the optional
 * `x-user-gemini-key` header, falling back safely to `process.env.GEMINI_API_KEY`.
 * NEVER logs or persists the user's API key.
 */
export function getGeminiClientForRequest(req: Request): GoogleGenAI {
  const rawHeader = req.headers['x-user-gemini-key'];
  const userKey = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader || '').trim();
  const isValidPrefix = userKey.startsWith('AQ.') || userKey.startsWith('AIza');
  const apiKey = isValidPrefix ? userKey : (process.env.GEMINI_API_KEY || '');
  return new GoogleGenAI({ apiKey });
}

// Live Key Verification Endpoint (NEVER log or persist req.body.apiKey)
app.post('/api/verify-user-key', async (req, res) => {
  const apiKey = String(req.body?.apiKey || '').trim();
  if (!apiKey || (!apiKey.startsWith('AQ.') && !apiKey.startsWith('AIza'))) {
    return res.status(400).json({
      valid: false,
      error: 'API key is not working: Invalid format (must start with AQ. or AIza).',
    });
  }

  try {
    const testAi = new GoogleGenAI({ apiKey });
    const ping = await testAi.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: 'Reply OK',
      config: { maxOutputTokens: 4, thinkingConfig: { thinkingBudget: 0 } },
    });
    if (ping?.text) {
      return res.json({ valid: true });
    }
    return res.status(401).json({
      valid: false,
      error: 'API key is not working: Empty response from Gemini API.',
    });
  } catch (err: any) {
    const msg = String(err?.message || '');
    const reason = msg.includes('403')
      ? 'Permission denied (403). Restrict key to Gemini API or use a new AQ key.'
      : msg.includes('429')
      ? 'Quota exceeded (429) on this API key.'
      : msg.includes('400') || msg.includes('API_KEY_INVALID')
      ? 'Invalid or expired API key.'
      : msg || 'Verification request failed.';
    return res.status(401).json({
      valid: false,
      error: `API key is not working: ${reason}`,
    });
  }
});
```

---

### File 5: Wiring Guide (`src/App.tsx` & `SettingsView.tsx`)

1. **In `src/App.tsx` (Startup Gate):**
   - Add state: `const [showApiKeyGate, setShowApiKeyGate] = useState(false);`
   - Inside a `useEffect` that runs when the user is logged in and **not** inside the Device Assistant Pop-Up overlay:
     ```ts
     useEffect(() => {
       if (!user || isDeviceAssistantOverlay) return;
       let active = true;
       void hydratePersonalGeminiKeyFromDevice().then((key) => {
         if (!active) return;
         if (!key && !isByokSkippedThisSession()) {
           setShowApiKeyGate(true);
         }
       });
       return () => {
         active = false;
       };
     }, [user, isDeviceAssistantOverlay]);
     ```
   - Render `<ApiKeySetupGateModal isOpen={showApiKeyGate} onClose={() => setShowApiKeyGate(false)} allowSkip />` at the root of the authenticated app shell.

2. **In `SettingsView.tsx` (Top of Settings):**
   - Import `SecretsApiKeySection` and render `<SecretsApiKeySection />` at the **very top** of the Settings view, directly above Student Profile.

3. **In Frontend AI Fetch Calls:**
   - Spread `...getPersonalKeyHeaders()` into the `headers` object of every AI API request (Chat, Smartboard, Vision, Quiz, etc.) so `server.ts` routes with the user's personal key when present and falls back to `process.env.GEMINI_API_KEY` otherwise.

4. **Verification:**
   - Run `npx tsc --noEmit` and `npm run build` and confirm both pass with zero errors.
