import React, { useEffect, useRef, useState } from 'react';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { CheckCircle2, ExternalLink, Loader2 } from 'lucide-react';
import {
  auth,
  consumeBrowserGoogleRedirect,
  FIREBASE_AUTH_DOMAINS_URL,
  formatFirebaseAuthError,
  googleProvider,
  triggerBrowserGoogleRedirect,
} from '../firebase';
import { StudyQuizLogoMark } from './MascotAndIcons';

interface MobileGoogleAuthBridgeProps {
  stateParam: string;
}

const BRIDGE_STATE_KEY = 'sq_bridge_pending_state';

/**
 * Lightweight System-Browser Google Sign-In Bridge for the installed StudyQuiz AI Android APK.
 * Opened in Chrome via https://studyquiz-ai-api.onrender.com/?mobileGoogleAuth=1&state=...
 * so Google never triggers 403 disallowed_useragent, then hands the verified Google OAuth
 * idToken/accessToken back to the Android APK via com.studyquiz.ai://google-auth#...
 */
export function MobileGoogleAuthBridge({ stateParam }: MobileGoogleAuthBridgeProps) {
  const [status, setStatus] = useState<'checking' | 'ready' | 'redirecting' | 'done' | 'error'>(
    'checking'
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsDomainAllowlist, setNeedsDomainAllowlist] = useState(false);
  const [returnDeepLink, setReturnDeepLink] = useState<string | null>(null);
  const autoTriggeredRef = useRef(false);

  const effectiveState =
    stateParam ||
    (typeof window !== 'undefined' ? window.sessionStorage.getItem(BRIDGE_STATE_KEY) || '' : '');

  const handoffTokensToApp = (idToken: string | null, accessToken: string | null) => {
    const fragment = new URLSearchParams();
    if (effectiveState) fragment.set('state', effectiveState);
    if (idToken) fragment.set('idToken', idToken);
    if (accessToken) fragment.set('accessToken', accessToken);
    const deepLink = `com.studyquiz.ai://google-auth#${fragment.toString()}`;
    window.sessionStorage.removeItem(BRIDGE_STATE_KEY);
    setReturnDeepLink(deepLink);
    setStatus('done');
    window.location.href = deepLink;
  };

  useEffect(() => {
    if (stateParam) {
      window.sessionStorage.setItem(BRIDGE_STATE_KEY, stateParam);
    }
    let cancelled = false;

    const run = async () => {
      try {
        const redirectResult = await consumeBrowserGoogleRedirect();
        if (cancelled) return;
        if (redirectResult) {
          const cred = GoogleAuthProvider.credentialFromResult(redirectResult);
          if (cred?.idToken || cred?.accessToken) {
            handoffTokensToApp(cred.idToken ?? null, cred.accessToken ?? null);
            return;
          }
        }
        setStatus('ready');
      } catch (err) {
        if (cancelled) return;
        const formatted = formatFirebaseAuthError(err);
        setErrorMsg(formatted.message);
        setNeedsDomainAllowlist(Boolean(formatted.needsDomainAllowlist));
        setStatus('error');
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateParam]);

  const handleStartGoogle = async () => {
    if (autoTriggeredRef.current && status === 'redirecting') return;
    autoTriggeredRef.current = true;
    setErrorMsg(null);
    setNeedsDomainAllowlist(false);
    setStatus('redirecting');
    if (effectiveState) {
      window.sessionStorage.setItem(BRIDGE_STATE_KEY, effectiveState);
    }

    try {
      const result = await signInWithPopup(auth, googleProvider);
      const cred = GoogleAuthProvider.credentialFromResult(result);
      if (cred?.idToken || cred?.accessToken) {
        handoffTokensToApp(cred.idToken ?? null, cred.accessToken ?? null);
        return;
      }
      await triggerBrowserGoogleRedirect();
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err ?? '');
      if (raw.includes('popup-blocked') || raw.includes('popup-closed')) {
        try {
          await triggerBrowserGoogleRedirect();
          return;
        } catch (redirectErr) {
          const formatted = formatFirebaseAuthError(redirectErr);
          setErrorMsg(formatted.message);
          setNeedsDomainAllowlist(Boolean(formatted.needsDomainAllowlist));
          setStatus('error');
          return;
        }
      }
      const formatted = formatFirebaseAuthError(err);
      setErrorMsg(formatted.message);
      setNeedsDomainAllowlist(Boolean(formatted.needsDomainAllowlist));
      setStatus('error');
    }
  };

  const handleDirectRedirect = async () => {
    setErrorMsg(null);
    setNeedsDomainAllowlist(false);
    setStatus('redirecting');
    if (effectiveState) {
      window.sessionStorage.setItem(BRIDGE_STATE_KEY, effectiveState);
    }
    try {
      await triggerBrowserGoogleRedirect();
    } catch (err) {
      const formatted = formatFirebaseAuthError(err);
      setErrorMsg(formatted.message);
      setNeedsDomainAllowlist(Boolean(formatted.needsDomainAllowlist));
      setStatus('error');
    }
  };

  return (
    <div className="cosmic-canvas flex min-h-screen w-screen flex-col items-center justify-center px-4 py-10 text-slate-900 dark:text-white">
      <div className="glass-card w-full max-w-md rounded-3xl border border-purple-500/35 p-6 text-center shadow-2xl">
        <div className="mx-auto flex justify-center">
          <StudyQuizLogoMark className="h-14 w-14 shadow-[0_0_24px_rgba(168,85,247,0.5)]" />
        </div>
        <h1 className="mt-4 font-display text-2xl font-bold">StudyQuiz AI</h1>
        <p className="mt-1.5 text-xs text-slate-600 dark:text-indigo-200/80">
          Secure Google Sign-In for your StudyQuiz AI Android app
        </p>

        <div className="mt-6 space-y-3">
          {status === 'checking' || status === 'redirecting' ? (
            <div className="flex flex-col items-center gap-2 py-4">
              <Loader2 className="h-6 w-6 animate-spin text-purple-500 dark:text-cyan-400" />
              <p className="text-xs font-medium text-slate-600 dark:text-indigo-200">
                {status === 'checking'
                  ? 'Completing Google Sign-In...'
                  : 'Opening Google account picker...'}
              </p>
            </div>
          ) : status === 'done' && returnDeepLink ? (
            <div className="space-y-3">
              <div className="flex items-center justify-center gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs font-semibold text-emerald-700 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Google Sign-In successful! Returning to StudyQuiz AI...</span>
              </div>
              <a
                href={returnDeepLink}
                className="start-studying-card flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold text-white"
              >
                <span>Open StudyQuiz AI App</span>
                <ExternalLink className="h-4 w-4" />
              </a>
            </div>
          ) : (
            <>
              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-left text-xs leading-relaxed text-rose-600 dark:text-rose-200"
                >
                  <p>{errorMsg}</p>
                  {needsDomainAllowlist && (
                    <a
                      href={FIREBASE_AUTH_DOMAINS_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2 inline-flex items-center gap-1 font-bold text-cyan-600 underline dark:text-cyan-300"
                    >
                      <span>Add {window.location.hostname} in Firebase Authorized Domains</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleDirectRedirect()}
                className="flex w-full items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-sm font-bold text-slate-900 shadow-md transition-all hover:bg-slate-50 active:scale-[0.99]"
              >
                <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.29A7.18 7.18 0 0 1 4.9 12c0-.79.14-1.56.38-2.29V6.61H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.1z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.76c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1c.95-2.84 3.6-4.95 6.72-4.95z"
                  />
                </svg>
                <span>Choose Google Account</span>
              </button>
              <button
                type="button"
                onClick={() => void handleStartGoogle()}
                className="w-full text-[11px] font-medium text-slate-500 hover:underline dark:text-indigo-200/70"
              >
                Or sign in with popup
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
