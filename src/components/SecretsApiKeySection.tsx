import React, { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  getMaskedGeminiKey,
  getPersonalGeminiKey,
  getRemainingRevealSeconds,
  revokePersonalGeminiKey,
} from '../utils/userApiKeyStore';
import { ApiKeySetupGateModal } from './ApiKeySetupGateModal';

interface NativeBiometricPluginLike {
  verifyIdentity?: (opts: {
    reason: string;
    title: string;
    subtitle: string;
    useFallback: boolean;
  }) => Promise<void>;
  authenticate?: (opts: {
    reason: string;
    allowDeviceCredential: boolean;
  }) => Promise<void>;
}

/**
 * Attempts native Android Fingerprint / Face / Device PIN verification via Capacitor
 * biometric plugins if available. Returns 'verified' | 'canceled' | 'unavailable'.
 */
async function tryNativeBiometricCheck(): Promise<'verified' | 'canceled' | 'unavailable'> {
  if (typeof window === 'undefined') return 'unavailable';
  try {
    const plugins = (window as unknown as {
      Capacitor?: {
        Plugins?: {
          NativeBiometric?: NativeBiometricPluginLike;
          BiometricAuth?: NativeBiometricPluginLike;
        };
      };
    })?.Capacitor?.Plugins;
    const biometric = plugins?.NativeBiometric || plugins?.BiometricAuth;

    if (biometric?.verifyIdentity) {
      await biometric.verifyIdentity({
        reason: 'Confirm your identity to revoke your personal Gemini API key',
        title: 'Device Authentication Required',
        subtitle: 'Verify fingerprint, face, or device PIN',
        useFallback: true,
      });
      return 'verified';
    }

    if (biometric?.authenticate) {
      await biometric.authenticate({
        reason: 'Confirm your identity to revoke your personal Gemini API key',
        allowDeviceCredential: true,
      });
      return 'verified';
    }
  } catch {
    return 'canceled';
  }

  return 'unavailable';
}

export const SecretsApiKeySection: React.FC = () => {
  const [savedKey, setSavedKey] = useState<string>(() => getPersonalGeminiKey());
  const [remainingSecs, setRemainingSecs] = useState<number>(() =>
    getRemainingRevealSeconds()
  );
  const [revealed, setRevealed] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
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
    const timer = window.setInterval(() => {
      const rem = getRemainingRevealSeconds();
      setRemainingSecs(rem);
      if (rem <= 0) {
        setRevealed(false);
        window.clearInterval(timer);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [savedKey, remainingSecs]);

  const canReveal = Boolean(savedKey) && remainingSecs > 0;

  const handleToggleReveal = () => {
    if (!canReveal) return;
    setRevealed((prev) => !prev);
  };

  const handleRevokeClick = async () => {
    setRevokeError(null);
    const nativeStatus = await tryNativeBiometricCheck();
    if (nativeStatus === 'verified') {
      revokePersonalGeminiKey();
      setRevealed(false);
      setConfirmingRevoke(false);
      return;
    }
    if (nativeStatus === 'canceled') {
      setRevokeError('Device verification canceled. Key was not removed.');
      return;
    }
    // In-app confirmation fallback for web / iframe environments without native biometric bridge
    setConfirmingRevoke(true);
  };

  const handleConfirmRevoke = () => {
    setRevokeError(null);
    revokePersonalGeminiKey();
    setRevealed(false);
    setConfirmingRevoke(false);
  };

  return (
    <section
      data-testid="settings-secrets-section"
      className="mb-5 space-y-3 rounded-3xl border border-cyan-400/25 bg-[#0c0826] p-4 text-white shadow-xl"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="rounded-xl bg-cyan-500/15 p-2 text-cyan-300">
            <KeyRound className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-xs font-bold tracking-widest text-cyan-300 uppercase">
              SECRETS
            </h2>
            <p className="text-[11px] text-slate-400">
              Stored privately on this device only (never synced to cloud)
            </p>
          </div>
        </div>
      </div>

      {savedKey ? (
        <div className="space-y-3">
          {/* Key Display Row */}
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#070518] px-3.5 py-3">
            <div className="min-w-0">
              <div
                data-testid="secrets-key-display"
                className="break-all font-mono text-xs text-white"
              >
                <span className="font-semibold text-cyan-300">GEMINI_API_KEY</span>
                <span className="text-slate-400"> - </span>
                <span>{revealed && canReveal ? savedKey : getMaskedGeminiKey(savedKey)}</span>
              </div>
              <div
                data-testid="secrets-view-window-status"
                className="mt-1 text-[10px] text-slate-400"
              >
                {canReveal
                  ? `View window open for ${remainingSecs}s`
                  : 'View window permanently locked after 60s for your security'}
              </div>
            </div>

            {/* Eye / Locked Button */}
            <button
              type="button"
              data-testid="secrets-eye-btn"
              disabled={!canReveal}
              onClick={handleToggleReveal}
              aria-label={
                canReveal
                  ? revealed
                    ? 'Hide API key'
                    : `View API key (${remainingSecs}s left)`
                  : 'View locked (60s window expired)'
              }
              title={
                canReveal
                  ? revealed
                    ? 'Hide API key'
                    : `View API key (${remainingSecs}s left)`
                  : 'View locked (60s window expired)'
              }
              className={`shrink-0 rounded-xl border p-2 transition-colors ${
                canReveal
                  ? 'border-cyan-400/30 bg-white/10 text-cyan-200 hover:bg-white/15'
                  : 'cursor-not-allowed border-white/10 bg-white/5 text-slate-500'
              }`}
            >
              {!canReveal ? (
                <Lock className="h-4 w-4" />
              ) : revealed ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>

          {revokeError && (
            <div className="flex items-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-500/15 p-2.5 text-[11px] text-amber-200">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              <span>{revokeError}</span>
            </div>
          )}

          {confirmingRevoke && (
            <div
              role="alertdialog"
              aria-label="Confirm revoking personal API key"
              className="space-y-2 rounded-2xl border border-rose-400/40 bg-rose-950/35 p-3 text-xs text-rose-100"
            >
              <p className="font-semibold">
                Confirm revoking and deleting your personal Gemini API key from this device?
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="secrets-confirm-revoke-btn"
                  onClick={handleConfirmRevoke}
                  className="flex-1 rounded-xl bg-rose-500 px-3 py-2 text-xs font-bold text-white hover:bg-rose-400"
                >
                  Confirm Revoke
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingRevoke(false)}
                  className="flex-1 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              data-testid="secrets-change-btn"
              onClick={() => {
                setConfirmingRevoke(false);
                setIsModalOpen(true);
              }}
              className="flex items-center justify-center gap-1.5 rounded-2xl border border-white/15 bg-white/10 px-3 py-2.5 text-xs font-semibold text-white hover:bg-white/15"
            >
              <RefreshCw className="h-3.5 w-3.5 text-cyan-300" />
              Change
            </button>
            <button
              type="button"
              data-testid="secrets-revoke-btn"
              onClick={() => void handleRevokeClick()}
              className="flex items-center justify-center gap-1.5 rounded-2xl border border-rose-400/35 bg-rose-500/15 px-3 py-2.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Revoke
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-white/15 bg-[#070518] p-3.5">
          <div className="text-xs text-slate-300">
            No personal Gemini API key saved. Using shared app key.
          </div>
          <button
            type="button"
            data-testid="secrets-add-key-btn"
            onClick={() => setIsModalOpen(true)}
            className="flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-fuchsia-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:brightness-110"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Key
          </button>
        </div>
      )}

      {/* Modal for adding/changing key from Settings (no Skip button) */}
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

export default SecretsApiKeySection;
