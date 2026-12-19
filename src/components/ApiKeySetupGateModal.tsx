import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { getActiveApiBaseUrl, getCandidateApiBaseUrls } from '../services/api';
import { verifyGeminiKeyDirectly } from '../services/directUserGemini';
import {
  isNativeHinataAssistantAvailable,
  nativeHinataAssistant,
} from '../services/nativeHinataAssistant';
import { resolveSmartboardBackendHttpUrl } from '../utils/apiBase';
import {
  analyzeGeminiKeyFormat,
  sanitizeGeminiKeyInput,
  savePersonalGeminiKey,
  skipByokForCurrentSession,
} from '../utils/userApiKeyStore';
import { ApiKeyWalkthroughGuide } from './ApiKeyWalkthroughGuide';

interface ApiKeySetupGateModalProps {
  isOpen: boolean;
  onClose: () => void;
  allowSkip?: boolean;
}

const AI_STUDIO_HOME_URL = 'https://aistudio.google.com';
const AI_STUDIO_APIKEY_URL = 'https://aistudio.google.com/apikey';

function resolveVerifyCandidateUrls(): string[] {
  const candidates = getCandidateApiBaseUrls(getActiveApiBaseUrl());
  const normalized = candidates
    .map((c) => {
      if (!c) {
        return resolveSmartboardBackendHttpUrl({ activeApiBase: '' }).replace(/\/$/, '');
      }
      return c.replace(/\/$/, '');
    })
    .filter((u, idx, arr) => arr.indexOf(u) === idx);
  return normalized.length > 0 ? normalized : [''];
}

export const ApiKeySetupGateModal: React.FC<ApiKeySetupGateModalProps> = ({
  isOpen,
  onClose,
  allowSkip = true,
}) => {
  const [inputKey, setInputKey] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const inputKeyRef = useRef('');
  const isComposingRef = useRef(false);

  const normalizePastedText = (raw: string): string =>
    sanitizeGeminiKeyInput(raw.replace(/[\r\n]+/g, ''));

  const syncKeyValue = (raw: string, opts?: { preserveDuringComposition?: boolean }) => {
    const nextValue =
      opts?.preserveDuringComposition && isComposingRef.current
        ? raw
        : normalizePastedText(raw);
    if (nextValue !== inputKeyRef.current) {
      inputKeyRef.current = nextValue;
      setInputKey(nextValue);
      setApiError(null);
    }
  };

  useEffect(() => {
    if (!isOpen || allowSkip) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [allowSkip, isOpen, onClose]);

  // Android WebView / Samsung Keyboard / Gboard clipboard chips insert pinned keys via
  // InputConnection.commitText without reliably firing React's onChange or paste event.
  // Poll the live DOM input value while the modal is open so the green tick and Verify
  // button activate instantaneously after any clipboard paste.
  useEffect(() => {
    if (!isOpen) {
      inputKeyRef.current = '';
      isComposingRef.current = false;
      return;
    }
    const id = window.setInterval(() => {
      const domVal = inputRef.current?.value;
      if (typeof domVal === 'string') {
        const cleanDom = sanitizeGeminiKeyInput(domVal.replace(/[\r\n]+/g, ''));
        const cleanState = sanitizeGeminiKeyInput(inputKeyRef.current.replace(/[\r\n]+/g, ''));
        if (cleanDom !== cleanState) {
          inputKeyRef.current = isComposingRef.current ? domVal : cleanDom;
          setInputKey(inputKeyRef.current);
          setApiError(null);
        }
      }
    }, 150);
    return () => window.clearInterval(id);
  }, [isOpen]);

  if (!isOpen || typeof document === 'undefined') return null;

  const cleanInputKey = sanitizeGeminiKeyInput(inputKey);
  const analysis = analyzeGeminiKeyFormat(cleanInputKey);

  const handlePaste = async () => {
    setApiError(null);

    // 1. Native Android ClipboardManager bridge (100% reliable on Android APK!)
    if (isNativeHinataAssistantAvailable()) {
      const nativeText = await nativeHinataAssistant.readClipboard();
      if (nativeText) {
        isComposingRef.current = false;
        syncKeyValue(nativeText);
        return;
      }
    }

    // 2. Standard browser Clipboard API
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        isComposingRef.current = false;
        syncKeyValue(text);
        return;
      }
    } catch {
      // Android WebView often blocks navigator.clipboard.readText()
    }

    // 3. Fallback: focus input so the mobile keyboard clipboard bar pops right up
    inputRef.current?.focus();
    setApiError('Clipboard button blocked on this device — tap and hold inside the box above to Paste.');
  };

  const handleVerifyAndSave = async () => {
    const liveKey = sanitizeGeminiKeyInput(
      (inputRef.current?.value || inputKey).replace(/[\r\n]+/g, '')
    );
    const liveAnalysis = analyzeGeminiKeyFormat(liveKey);
    if (liveKey !== inputKeyRef.current) {
      inputKeyRef.current = liveKey;
      setInputKey(liveKey);
    }
    if (!liveAnalysis.isValidFormat || verifying) return;
    setVerifying(true);
    setApiError(null);
    const keyToVerify = liveKey;
    try {
      // 1. Direct verification to Google REST (works in BOTH Browser & Android APK even if Render is sleeping or on an older deploy)
      const directResult = await verifyGeminiKeyDirectly(keyToVerify);
      if (directResult.valid) {
        savePersonalGeminiKey(keyToVerify);
        inputKeyRef.current = '';
        setInputKey('');
        onClose();
        return;
      }

      // If Google explicitly responded (e.g. 401/403/400/429), show Google's exact error right away
      if (!directResult.networkError) {
        setApiError(
          directResult.error ||
            'API key is not working. Please verify your key in Google AI Studio and try again.'
        );
        return;
      }

      // 2. Fallback: only if direct Google request hit a network/firewall error, try backend candidates
      let lastBackendError = directResult.error || 'Unable to reach verification server.';
      for (const base of resolveVerifyCandidateUrls()) {
        try {
          const res = await fetch(`${base}/api/verify-user-key`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ apiKey: keyToVerify }),
          });
          const data = (await res.json().catch(() => ({}))) as { valid?: boolean; error?: string };
          if (res.ok && data?.valid) {
            savePersonalGeminiKey(keyToVerify);
            inputKeyRef.current = '';
            setInputKey('');
            onClose();
            return;
          }
          if (res.status !== 404 && data?.error) {
            lastBackendError = data.error;
            break;
          }
        } catch {
          // try next backend candidate
        }
      }
      setApiError(lastBackendError);
    } finally {
      setVerifying(false);
    }
  };

  const handleSkip = () => {
    skipByokForCurrentSession();
    onClose();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="byok-gate-modal-title"
      data-testid="byok-gate-modal"
      className="fixed inset-0 z-[130] flex items-center justify-center overflow-y-auto bg-[#070518]/90 p-3 text-white backdrop-blur-md"
    >
      <div className="my-auto w-full max-w-lg space-y-4 rounded-3xl border border-cyan-400/30 bg-[#0c0826] p-5 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-xl bg-cyan-500/20 p-2 text-cyan-300">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <h2
              id="byok-gate-modal-title"
              className="text-base font-bold tracking-wide text-white"
            >
              Please paste your API KEY
            </h2>
          </div>
          {!allowSkip && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-white/5 p-1.5 text-slate-300 hover:bg-white/10"
              aria-label="Close modal"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Input Box with Instant Format Analysis & Green Tick */}
        <div className="space-y-2">
          <div className="relative flex items-center">
            <input
              ref={inputRef}
              type="text"
              data-testid="byok-key-input"
              value={inputKey}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => {
                syncKeyValue(e.target.value, { preserveDuringComposition: true });
              }}
              onInput={(e) => {
                syncKeyValue((e.target as HTMLInputElement).value, {
                  preserveDuringComposition: true,
                });
              }}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={(e) => {
                isComposingRef.current = false;
                syncKeyValue((e.target as HTMLInputElement).value);
              }}
              onKeyUp={(e) => {
                syncKeyValue((e.target as HTMLInputElement).value, {
                  preserveDuringComposition: true,
                });
              }}
              onPaste={(e) => {
                const pasted =
                  e.clipboardData?.getData('text/plain') ||
                  e.clipboardData?.getData('text') ||
                  '';
                if (pasted) {
                  e.preventDefault();
                  isComposingRef.current = false;
                  syncKeyValue(pasted);
                  return;
                }
                // Let native Android WebView paste complete, then sync live DOM value
                window.requestAnimationFrame(() => {
                  syncKeyValue(inputRef.current?.value ?? '');
                });
                window.setTimeout(() => {
                  syncKeyValue(inputRef.current?.value ?? '');
                }, 60);
              }}
              placeholder="Paste your AQ.... or AIza... Gemini API key"
              className="w-full rounded-2xl border border-white/15 bg-[#070518] py-3 pr-20 pl-3.5 font-mono text-xs text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
            />
            <div className="absolute right-2.5 flex items-center gap-1.5">
              {cleanInputKey.length > 0 &&
                (analysis.isValidFormat ? (
                  <CheckCircle2
                    data-testid="byok-format-valid"
                    className="h-5 w-5 text-emerald-400"
                    aria-label="Valid API key format"
                  />
                ) : (
                  <XCircle
                    data-testid="byok-format-invalid"
                    className="h-5 w-5 text-rose-400"
                    aria-label="Invalid API key format"
                  />
                ))}
              <button
                type="button"
                onClick={() => void handlePaste()}
                className="rounded-lg bg-white/10 p-1.5 text-cyan-300 hover:bg-white/15"
                title="Paste from clipboard"
                aria-label="Paste from clipboard"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {analysis.message && (
            <div
              data-testid="byok-format-message"
              className={`px-1 text-[11px] ${
                analysis.isValidFormat ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {analysis.message}
            </div>
          )}

          {apiError && (
            <div
              role="alert"
              data-testid="byok-api-error"
              className="rounded-xl border border-rose-400/35 bg-rose-500/15 p-2.5 text-xs text-rose-200"
            >
              {apiError}
            </div>
          )}

          <button
            type="button"
            data-testid="byok-verify-save-btn"
            disabled={!analysis.isValidFormat || verifying}
            onClick={() => void handleVerifyAndSave()}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-cyan-500 to-fuchsia-500 py-3 text-xs font-bold text-slate-950 shadow-lg transition hover:brightness-110 disabled:opacity-40"
          >
            {verifying ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Checking API key status...
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" />
                Verify &amp; Save API Key
              </>
            )}
          </button>
        </div>

        {/* Middle Guide: Steps above + Animated 5-Step Interactive Walkthrough */}
        <div className="space-y-3 pt-1">
          {/* Steps with exact links */}
          <div className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
            <div className="text-[11px] font-bold tracking-wider text-cyan-300 uppercase">
              HOW CAN I FIND MY API KEY
            </div>
            <ul className="space-y-2 text-xs leading-relaxed text-slate-200">
              <li className="flex items-start gap-1.5">
                <span className="shrink-0 text-amber-300">☆</span>
                <span>
                  Click on this link{' '}
                  <a
                    href={AI_STUDIO_APIKEY_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 break-all font-semibold text-cyan-300 underline underline-offset-2 hover:text-cyan-200"
                  >
                    Find API Key
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </span>
              </li>

              <li className="flex items-start gap-1.5">
                <span className="shrink-0 text-amber-300">☆</span>
                <span>
                  Login on{' '}
                  <a
                    href={AI_STUDIO_HOME_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-fuchsia-300 underline underline-offset-2 hover:text-fuchsia-200"
                  >
                    Google AI Studio
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>{' '}
                  <span className="text-[11px] text-slate-400">
                    (your default API key is already auto-created on first login)
                  </span>
                </span>
              </li>

              <li className="flex items-start gap-1.5">
                <span className="shrink-0 text-amber-300">☆</span>
                <span>Copy API key</span>
              </li>

              <li className="flex items-start gap-1.5">
                <span className="shrink-0 text-amber-300">☆</span>
                <span>Paste here</span>
              </li>
            </ul>
          </div>

          {/* 5-Step Interactive Google AI Studio Walkthrough Preview */}
          <ApiKeyWalkthroughGuide />
        </div>

        {/* Bottom About Section */}
        <div className="space-y-1.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <span className="text-cyan-300">○</span> About
          </div>
          <ul className="space-y-1 pl-1 text-[11px] text-slate-300">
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
              data-testid="byok-skip-btn"
              onClick={handleSkip}
              className="w-full rounded-2xl border border-white/10 bg-white/5 py-2.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/10"
            >
              Skip for now
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

export default ApiKeySetupGateModal;
