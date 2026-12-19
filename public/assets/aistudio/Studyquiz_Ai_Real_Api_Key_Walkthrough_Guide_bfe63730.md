# StudyQuiz AI — Upgraded Interactive 5-Step Mobile Google AI Studio API Key Walkthrough

This package contains:
1. **Flexible Google AI Studio Setup Prompt** (copy-paste directly into Google AI Studio chat)
2. **Complete Production-Ready React + TypeScript Component** (`src/components/ApiKeyWalkthroughGuide.tsx`) — zero extra dependencies, self-contained animations & crisp SVGs, 100% matching the approved interactive mobile preview.

---

## 1. Ready-to-Paste Google AI Studio Setup Prompt

```text
Upgrade ONLY the animated API Key walkthrough preview box inside our existing "Please paste your API KEY" BYOK modal to our new bright, interactive 5-step mobile Google AI Studio walkthrough (`src/components/ApiKeyWalkthroughGuide.tsx`), without changing our dark purple/navy modal layout, API key input box, Verify & Save logic, About card, Skip button, or Settings SECRETS card.

Requirements:
1. Create or replace `src/components/ApiKeyWalkthroughGuide.tsx` using the exact React + TypeScript code provided below (or adapt cleanly if your file path differs).
2. Wire `<ApiKeyWalkthroughGuide />` inside the existing BYOK API Key setup modal right where the previous walkthrough animation box renders (below "HOW CAN I FIND MY API KEY" and above the "About" card).
3. Keep all 5 real mobile Google AI Studio steps exact:
   - Step 1 (`aistudio.google.com/welcome`): Highlight white "Get started" button with animated tap pointer & cyan ripple.
   - Step 2 (`accounts.google.com/v3/signin`): Live-typing `yourname@gmail.com` + highlighted blue "Next" pill.
   - Step 3 (`aistudio.google.com/apps?pli=1`): Highlight top-left circular Menu (`≡`) button with amber glow.
   - Step 4 (`aistudio.google.com/apps?pli=1`): Smooth slide-in left sidebar drawer with highlighted bottom-right Key icon AND a blurred `PRIVATE` account pill (NEVER display any real user name or Gmail).
   - Step 5 (`aistudio.google.com/api-keys`): Mobile "Default Gemini Key" card (`...7xKp`, `Free tier`) with highlighted Copy icon that live-morphs into `✓ Copied!` + green confirmation toast. Do NOT include any "Create API key" step because Google AI Studio auto-creates the default key on first login.
4. Keep every highlighted button interactive (tapping it advances the walkthrough immediately), preserve Story-style top progress bars, Play/Pause, Prev/Next, and hover-pause, and ensure TypeScript build (`npm run build`) passes cleanly with zero console or timer-leak issues.
```

---

## 2. Complete React + TypeScript Component

**File:** `src/components/ApiKeyWalkthroughGuide.tsx`

```tsx
import React, { useEffect, useState, useCallback, useRef } from 'react';

export interface ApiKeyWalkthroughGuideProps {
  className?: string;
  autoPlayMs?: number;
}

interface WalkthroughStepMeta {
  step: number;
  url: string;
  title: string;
  caption: string;
}

const STEPS: WalkthroughStepMeta[] = [
  {
    step: 1,
    url: 'aistudio.google.com/welcome',
    title: 'Tap "Get started"',
    caption: 'Google AI Studio khulne par white "Get started" button par tap karein.',
  },
  {
    step: 2,
    url: 'accounts.google.com/v3/signin',
    title: 'Sign in with Google',
    caption: 'Apna Gmail ID daalein aur blue "Next" button dabakar login karein.',
  },
  {
    step: 3,
    url: 'aistudio.google.com/apps?pli=1',
    title: 'Tap Top-Left Menu (≡)',
    caption: 'Home screen khulne ke baad top-left corner mein bane Menu (≡) icon par tap karein.',
  },
  {
    step: 4,
    url: 'aistudio.google.com/apps?pli=1',
    title: 'Tap Key Icon at Bottom',
    caption: 'Sidebar khulne par neeche right side mein bane Key icon par tap karein.',
  },
  {
    step: 5,
    url: 'aistudio.google.com/api-keys',
    title: 'Tap Copy Icon (Copy → ✓)',
    caption: 'Default Gemini Key ke bagal mein bane Copy icon par tap karein aur app mein Paste kar dein!',
  },
];

const AiStudioLogoIcon = () => (
  <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect width="24" height="24" rx="6" fill="#ffffff" />
    <path
      d="M8.2 8.2C8.2 7.1 9.1 6.2 10.2 6.2H15.8C16.9 6.2 17.8 7.1 17.8 8.2C17.8 9.3 16.9 10.2 15.8 10.2H11.5L15.8 13.8C16.9 13.8 17.8 14.7 17.8 15.8C17.8 16.9 16.9 17.8 15.8 17.8H8.2C7.1 17.8 6.2 16.9 6.2 15.8C6.2 14.7 7.1 13.8 8.2 13.8H12.5L8.2 10.2V8.2Z"
      fill="#111827"
    />
  </svg>
);

const GoogleGIcon = () => (
  <svg className="h-5 w-5" viewBox="0 0 48 48" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

const MenuIcon = () => (
  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
    <line x1="4" y1="7" x2="20" y2="7" />
    <line x1="4" y1="12" x2="20" y2="12" />
    <line x1="4" y1="17" x2="20" y2="17" />
  </svg>
);

const LoginArrowIcon = () => (
  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
    <polyline points="10 17 15 12 10 7" />
    <line x1="15" y1="12" x2="3" y2="12" />
  </svg>
);

const SettingsIcon = () => (
  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09c-.66 0-1.25.4-1.51 1z" />
  </svg>
);

const BellIcon = () => (
  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
  </svg>
);

const SearchIcon = () => (
  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="8" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);

const KeyIcon = () => (
  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="7.5" cy="15.5" r="4.5" />
    <path d="m21 2-9.6 9.6" />
    <path d="m15.5 7.5 3 3L22 7l-3-3" />
  </svg>
);

const CopyIcon = () => (
  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="9" width="13" height="13" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

const CheckIcon = () => (
  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const ChartIcon = () => (
  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <line x1="18" y1="20" x2="18" y2="10" />
    <line x1="12" y1="20" x2="12" y2="4" />
    <line x1="6" y1="20" x2="6" y2="14" />
  </svg>
);

const DbIcon = () => (
  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <ellipse cx="12" cy="5" rx="9" ry="3" />
    <path d="M3 5v14c0 1.66 4.03 3 9 3s9-1.34 9-3V5" />
    <path d="M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3" />
  </svg>
);

const ShieldIcon = () => (
  <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
  </svg>
);

const TapPointerIcon = () => (
  <svg className="h-5 w-5 drop-shadow-[0_3px_6px_rgba(0,0,0,0.65)]" viewBox="0 0 24 24" fill="#ffffff" stroke="#0f172a" strokeWidth="1.6" aria-hidden="true">
    <path d="M9 11V4.5a1.5 1.5 0 0 1 3 0V9m0 0a1.5 1.5 0 0 1 3 0v1m0 0a1.5 1.5 0 0 1 3 0v1.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-2.2a6 6 0 0 1-4.8-2.4l-2.6-3.5a1.5 1.5 0 0 1 2.2-2L9 14v-3z" />
  </svg>
);

export const ApiKeyWalkthroughGuide: React.FC<ApiKeyWalkthroughGuideProps> = ({
  className = '',
  autoPlayMs = 4600,
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [typedEmail, setTypedEmail] = useState('');
  const [copiedDemo, setCopiedDemo] = useState(false);
  const [barCycleKey, setBarCycleKey] = useState(0);
  const intervalRef = useRef<number | null>(null);

  const isAutoPaused = paused || hovered;
  const currentStep = STEPS[activeIndex];

  const goToStep = useCallback((idx: number) => {
    setActiveIndex((idx + STEPS.length) % STEPS.length);
    setBarCycleKey((k) => k + 1);
  }, []);

  // Auto-advance timer
  useEffect(() => {
    if (intervalRef.current) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (isAutoPaused) return;

    intervalRef.current = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % STEPS.length);
      setBarCycleKey((k) => k + 1);
    }, autoPlayMs);

    return () => {
      if (intervalRef.current) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [isAutoPaused, autoPlayMs, barCycleKey]);

  // Step 2 live typing animation
  useEffect(() => {
    if (activeIndex !== 1) {
      setTypedEmail('');
      return;
    }
    const target = 'yourname@gmail.com';
    let i = 0;
    let timeoutId: number;

    const tick = () => {
      setTypedEmail(target.slice(0, i));
      if (i < target.length) {
        i += 1;
        timeoutId = window.setTimeout(tick, 55);
      }
    };
    tick();

    return () => window.clearTimeout(timeoutId);
  }, [activeIndex, barCycleKey]);

  // Step 5 live Copy -> ✓ Copied! animation
  useEffect(() => {
    if (activeIndex !== 4) {
      setCopiedDemo(false);
      return;
    }
    setCopiedDemo(false);
    const timeoutId = window.setTimeout(() => setCopiedDemo(true), 1500);
    return () => window.clearTimeout(timeoutId);
  }, [activeIndex, barCycleKey]);

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`relative w-full overflow-hidden rounded-[20px] border border-cyan-300/50 bg-[#17113d] shadow-[0_0_40px_rgba(56,189,248,0.2),0_14px_38px_rgba(0,0,0,0.5)] ${className}`}
    >
      {/* Scoped keyframes so no global CSS edits are required */}
      <style>{`
        @keyframes sqStageFadeIn {
          from { opacity: 0; transform: translateY(6px) scale(0.985); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes sqDrawerSlideIn {
          from { transform: translateX(-100%); opacity: 0.4; }
          to { transform: translateX(0); opacity: 1; }
        }
        @keyframes sqProgressFill {
          from { width: 0%; }
          to { width: 100%; }
        }
        @keyframes sqCyanGlow {
          0% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0.9), 0 0 20px rgba(56, 189, 248, 0.5); }
          70% { box-shadow: 0 0 0 11px rgba(56, 189, 248, 0), 0 0 24px rgba(56, 189, 248, 0.25); }
          100% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0), 0 0 20px rgba(56, 189, 248, 0.5); }
        }
        @keyframes sqAmberGlow {
          0% { box-shadow: 0 0 0 0 rgba(251, 191, 36, 0.92), 0 0 20px rgba(251, 191, 36, 0.55); }
          70% { box-shadow: 0 0 0 11px rgba(251, 191, 36, 0), 0 0 24px rgba(251, 191, 36, 0.25); }
          100% { box-shadow: 0 0 0 0 rgba(251, 191, 36, 0), 0 0 20px rgba(251, 191, 36, 0.55); }
        }
        @keyframes sqEmeraldGlow {
          0% { box-shadow: 0 0 0 0 rgba(52, 211, 153, 0.92), 0 0 20px rgba(52, 211, 153, 0.55); }
          70% { box-shadow: 0 0 0 11px rgba(52, 211, 153, 0), 0 0 24px rgba(52, 211, 153, 0.25); }
          100% { box-shadow: 0 0 0 0 rgba(52, 211, 153, 0), 0 0 20px rgba(52, 211, 153, 0.55); }
        }
        @keyframes sqFloatCenter {
          0%, 100% { transform: translate(-50%, 0px); }
          50% { transform: translate(-50%, -4px); }
        }
        @keyframes sqFloatSide {
          0%, 100% { transform: translateX(0px); }
          50% { transform: translateX(4px); }
        }
        @keyframes sqTapPress {
          0%, 100% { transform: translate(0, 0) scale(1); }
          45% { transform: translate(-2px, -2px) scale(0.86); }
          60% { transform: translate(0, 0) scale(1); }
        }
        @keyframes sqTapRipple {
          0% { transform: scale(0.4); opacity: 0.9; }
          75% { transform: scale(2.1); opacity: 0; }
          100% { transform: scale(2.1); opacity: 0; }
        }
        .sq-stage-enter { animation: sqStageFadeIn 300ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
        .sq-drawer-enter { animation: sqDrawerSlideIn 420ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
        .sq-hl-cyan { animation: sqCyanGlow 1.5s infinite; }
        .sq-hl-amber { animation: sqAmberGlow 1.5s infinite; }
        .sq-hl-emerald { animation: sqEmeraldGlow 1.5s infinite; }
        .sq-bob-center { animation: sqFloatCenter 1.4s ease-in-out infinite; }
        .sq-bob-side { animation: sqFloatSide 1.4s ease-in-out infinite; }
        .sq-tap-finger { animation: sqTapPress 1.5s ease-in-out infinite; }
        .sq-ripple-ring { animation: sqTapRipple 1.5s cubic-bezier(0.22, 1, 0.36, 1) infinite; }
      `}</style>

      {/* Top Bright Mobile Browser Header + Story Progress Bars */}
      <div className="border-b border-white/15 bg-gradient-to-r from-[#241963] via-[#1d1452] to-[#241963] px-3 pt-2.5 pb-2">
        <div className="mb-2 grid grid-cols-5 gap-1.5">
          {STEPS.map((item, idx) => {
            const isPast = idx < activeIndex;
            const isCurrent = idx === activeIndex;
            return (
              <button
                key={item.step}
                type="button"
                onClick={() => goToStep(idx)}
                aria-label={`Go to Step ${item.step}`}
                className="h-1.5 w-full overflow-hidden rounded-full bg-white/20 transition hover:bg-white/30"
              >
                {isPast && (
                  <div className="h-full w-full rounded-full bg-gradient-to-r from-cyan-300 to-fuchsia-400" />
                )}
                {isCurrent && (
                  <div
                    key={`${activeIndex}-${barCycleKey}`}
                    style={{
                      animation: `sqProgressFill ${autoPlayMs}ms linear forwards`,
                      animationPlayState: isAutoPaused ? 'paused' : 'running',
                    }}
                    className="h-full rounded-full bg-gradient-to-r from-cyan-300 via-sky-300 to-fuchsia-400"
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.8)]" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.8)]" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
          </div>

          <div className="flex min-w-0 max-w-[66%] items-center gap-1.5 rounded-full border border-cyan-300/35 bg-white/15 px-2.5 py-0.5 shadow-inner">
            <svg className="h-2.5 w-2.5 shrink-0 text-emerald-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="11" width="18" height="11" rx="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            <span className="truncate font-mono text-[10px] font-semibold text-white">
              {currentStep.url}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Play walkthrough' : 'Pause walkthrough'}
            className="flex h-6 w-6 items-center justify-center rounded-lg border border-white/25 bg-white/15 text-white transition hover:bg-white/25 active:scale-95"
          >
            {paused ? (
              <svg className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <polygon points="6 4 20 12 6 20 6 4" />
              </svg>
            ) : (
              <svg className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {/* Bright Interactive Mobile Screen Stage */}
      <div className="relative flex h-[304px] flex-col justify-center overflow-hidden bg-gradient-to-b from-[#262b3a] via-[#212533] to-[#1c202d] p-3 text-white">
        {/* STEP 1: Welcome -> Tap "Get started" */}
        {activeIndex === 0 && (
          <div key="step-1" className="sq-stage-enter flex h-full flex-col justify-between rounded-xl border border-white/20 bg-gradient-to-b from-[#2a2f3f] to-[#212533] p-3.5 shadow-inner">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AiStudioLogoIcon />
                <span className="text-xs font-bold tracking-tight text-white">Google AI Studio</span>
              </div>
              <span className="text-slate-300"><MenuIcon /></span>
            </div>

            <div className="my-2">
              <h3 className="text-[17px] font-bold leading-[1.18] tracking-tight text-white">
                Try, build and ship with Google&apos;s latest AI models
              </h3>
              <p className="mt-1.5 text-[10px] leading-relaxed text-slate-300">
                Explore every Google DeepMind model and get your free Gemini API key.
              </p>
            </div>

            <div className="relative flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => goToStep(1)}
                className="group relative cursor-pointer focus:outline-none"
              >
                <span className="sq-bob-center pointer-events-none absolute -top-7 left-1/2 whitespace-nowrap rounded-full bg-cyan-300 px-2.5 py-0.5 text-[9px] font-black text-slate-950 shadow-[0_4px_14px_rgba(56,189,248,0.6)]">
                  Tap here
                </span>
                <span className="sq-hl-cyan relative inline-flex items-center gap-1.5 rounded-xl border-2 border-cyan-300 bg-white px-3.5 py-2 text-[11px] font-extrabold text-slate-950 transition group-active:scale-95">
                  <LoginArrowIcon />
                  <span>Get started</span>
                </span>
                <span className="sq-ripple-ring pointer-events-none absolute -bottom-1 right-2 h-4 w-4 rounded-full border-2 border-cyan-300" />
                <span className="sq-tap-finger pointer-events-none absolute -bottom-3 -right-1">
                  <TapPointerIcon />
                </span>
              </button>

              <span className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-[10.5px] font-semibold text-slate-200">
                Read the docs →
              </span>
            </div>

            <div className="mt-3 flex items-center gap-1.5 rounded-xl bg-white/10 p-1 text-[9.5px]">
              <span className="rounded-full bg-white px-2.5 py-0.5 font-bold text-slate-900 shadow-sm">For tinkerers</span>
              <span className="px-2 text-slate-200">For builders</span>
              <span className="px-1.5 text-slate-300">Developers</span>
            </div>
          </div>
        )}

        {/* STEP 2: Google Sign-In */}
        {activeIndex === 1 && (
          <div key="step-2" className="sq-stage-enter flex h-full flex-col justify-between rounded-xl border border-white/20 bg-gradient-to-b from-[#2a2f3f] to-[#212533] p-4 shadow-inner">
            <div>
              <div className="mb-2 flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-md">
                  <GoogleGIcon />
                </div>
                <div>
                  <h3 className="text-base font-bold leading-tight text-white">Sign in</h3>
                  <p className="text-[10.5px] text-slate-300">to continue to Google AI Studio</p>
                </div>
              </div>

              <div className="relative mt-4">
                <span className="absolute -top-2 left-2.5 rounded bg-[#262b3a] px-1 text-[9px] font-bold text-cyan-300">
                  Email or phone
                </span>
                <div className="flex items-center rounded-lg border-2 border-cyan-400 bg-[#1a1e2a] px-3 py-2.5 font-mono text-[11.5px] text-white shadow-[0_0_18px_rgba(56,189,248,0.22)]">
                  <span>{typedEmail}</span>
                  <span className="ml-0.5 inline-block h-3.5 w-[2px] animate-pulse bg-cyan-300" />
                </div>
              </div>
              <p className="mt-1.5 text-[10px] font-semibold text-sky-300">Forgot email?</p>
            </div>

            <div className="mt-3 flex items-center justify-between">
              <span className="text-[10.5px] font-semibold text-sky-300">Create account</span>
              <button
                type="button"
                onClick={() => goToStep(2)}
                className="group relative cursor-pointer focus:outline-none"
              >
                <span className="sq-bob-center pointer-events-none absolute -top-7 left-1/2 whitespace-nowrap rounded-full bg-cyan-300 px-2.5 py-0.5 text-[9px] font-black text-slate-950 shadow-[0_4px_14px_rgba(56,189,248,0.6)]">
                  Tap Next
                </span>
                <span className="sq-hl-cyan inline-flex rounded-full border-2 border-cyan-200 bg-[#93c5fd] px-5 py-1.5 text-[11px] font-extrabold text-slate-950 transition group-active:scale-95">
                  Next
                </span>
                <span className="sq-ripple-ring pointer-events-none absolute -bottom-1 right-2 h-4 w-4 rounded-full border-2 border-cyan-300" />
                <span className="sq-tap-finger pointer-events-none absolute -bottom-3 -right-1">
                  <TapPointerIcon />
                </span>
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: Mobile Home -> Tap Top-Left Menu (≡) */}
        {activeIndex === 2 && (
          <div key="step-3" className="sq-stage-enter flex h-full flex-col justify-between rounded-xl border border-white/20 bg-gradient-to-b from-[#2a2f3f] to-[#212533] p-3.5 shadow-inner">
            <div className="flex items-center justify-between">
              <div className="relative flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => goToStep(3)}
                  className="group relative cursor-pointer focus:outline-none"
                >
                  <span className="sq-hl-amber flex h-9 w-9 items-center justify-center rounded-full border-2 border-amber-300 bg-amber-400/25 text-amber-200 transition group-active:scale-90">
                    <MenuIcon />
                  </span>
                  <span className="sq-ripple-ring pointer-events-none absolute inset-0 rounded-full border-2 border-amber-300" />
                  <span className="sq-tap-finger pointer-events-none absolute -bottom-2.5 -right-2">
                    <TapPointerIcon />
                  </span>
                </button>
                <span className="sq-bob-side rounded-full bg-amber-300 px-2.5 py-0.5 text-[9.5px] font-black text-slate-950 shadow-[0_4px_14px_rgba(251,191,36,0.5)]">
                  ← Tap Menu
                </span>
              </div>

              <span className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/10 text-slate-200">
                <SettingsIcon />
              </span>
            </div>

            <div className="my-2 text-center">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-400/45 bg-fuchsia-500/20 px-2.5 py-0.5 text-[9.5px] font-semibold text-fuchsia-100">
                <span className="h-2 w-2 rounded-full bg-fuchsia-400 shadow-[0_0_8px_#e879f9]" />
                Try Gemini Helium
              </span>
              <h3 className="mt-2 text-[16px] font-bold text-white">Build your ideas with Gemini</h3>
            </div>

            <div className="rounded-2xl border border-white/15 bg-[#313649] p-3 shadow-md">
              <p className="text-[10.5px] text-slate-300">What do you want to build today?</p>
              <div className="mt-3 flex items-center justify-between">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15 text-xs font-bold text-white">+</span>
                <div className="flex items-center gap-1.5 text-[10px] text-slate-200">
                  <span className="font-medium">Default ▾</span>
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15 text-[10px]">✦</span>
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15 text-[10px]">↑</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STEP 4: Slide-In Sidebar Drawer -> Tap Key Icon (Gmail Strictly Hidden) */}
        {activeIndex === 3 && (
          <div key="step-4" className="sq-stage-enter grid h-full grid-cols-[196px_1fr] overflow-hidden rounded-xl border border-white/20 bg-[#181c28] shadow-inner">
            <div className="sq-drawer-enter flex flex-col justify-between border-r border-white/15 bg-gradient-to-b from-[#2b3042] to-[#232838] p-2.5 shadow-2xl">
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <AiStudioLogoIcon />
                    <span className="text-[11px] font-bold text-white">Google AI Studio</span>
                  </div>
                  <span className="text-[10px] text-slate-400">≡‹</span>
                </div>

                <p className="mb-1 text-[8px] font-bold tracking-wider text-slate-400">EXPLORE</p>
                <div className="space-y-0.5 text-[10px] text-slate-200">
                  <div className="rounded px-1.5 py-0.5">Playground</div>
                  <div className="rounded px-1.5 py-0.5">Images · Video · Audio</div>
                </div>

                <p className="mb-1 mt-2 text-[8px] font-bold tracking-wider text-slate-400">BUILD</p>
                <div className="space-y-0.5 text-[10px] text-slate-200">
                  <div className="rounded px-1.5 py-0.5">+ New app</div>
                  <div className="rounded px-1.5 py-0.5">My apps · Gallery</div>
                </div>
              </div>

              <div className="mt-2 border-t border-white/15 pt-2">
                <div className="relative flex items-center justify-between px-1">
                  <span className="text-slate-400"><BellIcon /></span>
                  <span className="text-slate-400"><SettingsIcon /></span>
                  <span className="text-slate-400"><SearchIcon /></span>

                  <button
                    type="button"
                    onClick={() => goToStep(4)}
                    className="group relative cursor-pointer focus:outline-none"
                  >
                    <span className="sq-bob-center pointer-events-none absolute -top-7 left-1/2 whitespace-nowrap rounded-full bg-cyan-300 px-2 py-0.5 text-[8.5px] font-black text-slate-950 shadow-[0_4px_12px_rgba(56,189,248,0.6)]">
                      Tap Key
                    </span>
                    <span className="sq-hl-cyan flex h-7 w-7 items-center justify-center rounded-lg border-2 border-cyan-300 bg-cyan-400/25 text-cyan-100 transition group-active:scale-90">
                      <KeyIcon />
                    </span>
                    <span className="sq-ripple-ring pointer-events-none absolute inset-0 rounded-lg border-2 border-cyan-300" />
                    <span className="sq-tap-finger pointer-events-none absolute -bottom-2.5 -right-2">
                      <TapPointerIcon />
                    </span>
                  </button>
                </div>

                {/* Privacy-Redacted Account Pill (No personal Gmail ever rendered) */}
                <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2 py-1.5">
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-400/25 text-indigo-200">
                    <ShieldIcon />
                  </span>
                  <span className="h-2.5 w-20 rounded-full bg-slate-300/35 blur-[2px]" />
                  <span className="ml-auto rounded bg-white/10 px-1.5 py-0.5 text-[7.5px] font-bold tracking-wide text-slate-300">
                    PRIVATE
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-col items-center justify-center bg-[#141824]/85 p-2 text-center">
              <div className="rounded-xl border border-cyan-300/40 bg-cyan-400/15 px-2.5 py-2 text-[9.5px] font-bold leading-snug text-cyan-100 shadow-lg">
                Key icon se seedha
                <br />
                <span className="text-white">API Keys</span> khulta hai
              </div>
            </div>
          </div>
        )}

        {/* STEP 5: API Keys Card -> Tap Copy Icon (Live Copy -> ✓ Morph) */}
        {activeIndex === 4 && (
          <div key="step-5" className="sq-stage-enter flex h-full flex-col justify-between rounded-xl border border-white/20 bg-gradient-to-b from-[#2a2f3f] to-[#212533] p-3.5 shadow-inner">
            <div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15 text-white">
                    <MenuIcon />
                  </span>
                  <h3 className="text-sm font-extrabold text-white">API Keys</h3>
                </div>
                <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[9px] font-medium text-slate-200">
                  All projects ▾
                </span>
              </div>

              <div className="mt-2 flex items-center gap-1.5 text-[9.5px]">
                <span className="text-slate-300">Group by</span>
                <span className="rounded-full bg-white/20 px-2 py-0.5 font-bold text-white">• API Key</span>
                <span className="rounded-full bg-white/5 px-2 py-0.5 text-slate-400">Project</span>
              </div>

              <div className="mt-2.5 rounded-2xl border border-emerald-400/55 bg-[#2f3548] p-3 shadow-lg">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs font-extrabold text-sky-300">...7xKp</p>
                    <p className="text-[10px] font-semibold text-white">Default Gemini Key</p>
                  </div>

                  <div className="relative flex items-center gap-2 text-slate-300">
                    <button
                      type="button"
                      onClick={() => setCopiedDemo(true)}
                      className="group relative cursor-pointer focus:outline-none"
                    >
                      <span className="sq-bob-center pointer-events-none absolute -top-7 left-1/2 whitespace-nowrap rounded-full bg-emerald-300 px-2 py-0.5 text-[8.5px] font-black text-slate-950 shadow-[0_4px_12px_rgba(52,211,153,0.6)]">
                        {copiedDemo ? '✓ Copied!' : 'Tap Copy'}
                      </span>
                      <span
                        className={`sq-hl-emerald flex h-7 w-7 items-center justify-center rounded-lg border-2 border-emerald-300 transition group-active:scale-90 ${
                          copiedDemo
                            ? 'bg-emerald-400 text-slate-950'
                            : 'bg-emerald-400/25 text-emerald-100'
                        }`}
                      >
                        {copiedDemo ? <CheckIcon /> : <CopyIcon />}
                      </span>
                      <span className="sq-ripple-ring pointer-events-none absolute inset-0 rounded-lg border-2 border-emerald-300" />
                      <span className="sq-tap-finger pointer-events-none absolute -bottom-2.5 -right-2">
                        <TapPointerIcon />
                      </span>
                    </button>
                    <span className="text-xs font-bold">$</span>
                    <ChartIcon />
                    <DbIcon />
                    <span className="text-xs font-bold">⋮</span>
                  </div>
                </div>

                <div className="mt-2.5 space-y-1 border-t border-white/10 pt-2 text-[9.5px]">
                  <div className="flex justify-between">
                    <span className="text-slate-300">Project</span>
                    <span className="font-semibold text-sky-300">Default Gemini Project</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-300">Billing tier</span>
                    <span className="font-semibold text-emerald-300">Free tier</span>
                  </div>
                </div>
              </div>
            </div>

            <div
              className={`mt-2 flex items-center justify-center gap-1.5 rounded-xl border py-1.5 text-[10px] font-extrabold transition-all ${
                copiedDemo
                  ? 'border-emerald-300/60 bg-emerald-400/25 text-emerald-100 shadow-[0_0_16px_rgba(52,211,153,0.3)]'
                  : 'border-emerald-300/35 bg-emerald-400/15 text-emerald-100/70'
              }`}
            >
              {copiedDemo && <CheckIcon />}
              <span>
                {copiedDemo
                  ? 'Copied! Ab upar box mein Paste & Verify karein'
                  : 'Copy icon par tap karein → Key clipboard mein save hogi'}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Caption & Controls */}
      <div className="border-t border-cyan-300/30 bg-gradient-to-r from-[#1c1450] via-[#251a66] to-[#1c1450] px-3.5 py-3 text-white">
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="rounded-full bg-gradient-to-r from-cyan-300 to-sky-400 px-2 py-0.5 text-[9.5px] font-black tracking-wide text-slate-950 shadow-[0_0_12px_rgba(56,189,248,0.45)]">
                STEP {currentStep.step}/5
              </span>
              <p className="truncate text-[12.5px] font-extrabold text-white">{currentStep.title}</p>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-indigo-100/95">{currentStep.caption}</p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => goToStep(activeIndex - 1)}
              aria-label="Previous step"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-purple-200/35 bg-white/15 text-white transition hover:bg-white/25 active:scale-95"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => goToStep(activeIndex + 1)}
              aria-label="Next step"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-cyan-300/45 bg-cyan-400/20 text-cyan-100 transition hover:bg-cyan-400/35 active:scale-95"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between text-[9.5px] font-medium text-indigo-200/80">
          <span className="flex items-center gap-1">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-400" />
            Highlighted button par tap karke bhi try karein
          </span>
          <span className="font-mono text-[9px] text-cyan-200/90">
            {paused ? 'PAUSED' : 'AUTO'}
          </span>
        </div>
      </div>
    </div>
  );
};

export default ApiKeyWalkthroughGuide;
```
