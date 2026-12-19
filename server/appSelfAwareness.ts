const APP_QUERY_REGEX =
  /\b(app|studyquiz|api\s*key|gemini\s*key|developer\s*key|personal\s*key|play\s*store|google\s*play|update|ota|apk|secret|secrets|jeet\s*mode|smartboard|whiteboard|hinata|pop\s*up|popup|feature|features|kaise\s*kaam|kaun\s*sa\s*api|kaunsi\s*api)\b/i;

export function isAppSelfAwarenessQuery(userText?: string): boolean {
  const text = (userText || '').trim();
  return Boolean(text && APP_QUERY_REGEX.test(text));
}

/**
 * Returns live, accurate StudyQuiz AI system context ONLY when the user asks about
 * the app, API keys, Play Store, updates/OTA, or features. Returns '' (zero extra
 * tokens) for all normal study questions so normal prompts stay maximally fast.
 */
export function buildOnDemandAppContext(params: {
  userText: string;
  isPersonalKey: boolean;
  maskedPersonalKey?: string;
}): string {
  if (!isAppSelfAwarenessQuery(params.userText)) {
    return '';
  }

  const keyStatus = params.isPersonalKey
    ? `ACTIVE API SOURCE: The user is currently running on THEIR OWN PERSONAL Gemini API Key (${params.maskedPersonalKey || 'Personal Key'}) configured in Settings -> SECRETS.`
    : `ACTIVE API SOURCE: The user is currently running on the App's SHARED DEFAULT Developer API Key (they have not added a personal key in Settings -> SECRETS yet).`;

  return `
[VERIFIED STUDYQUIZ AI LIVE CONTEXT — ONLY USE WHEN ANSWERING APP/SYSTEM QUESTIONS]
- ${keyStatus}
- DISTRIBUTION & UPDATES: StudyQuiz AI is NOT published on Google Play Store. It is distributed directly to institute & board students as a signed Android APK via GitHub Releases with built-in In-App OTA Web-Bundle updates (checkable at the bottom of Settings -> "Latest update"). Never tell the user to update from Google Play Store.
- KEY APP FEATURES:
  1. Settings -> SECRETS: Optional Bring-Your-Own-Key (BYOK) supporting Google AI Studio's new "AQ." keys and legacy "AIza" keys, with 60-second reveal lock, biometric/device-lock revoke protection, and device-only privacy.
  2. Jeet Mode (Live AI Class): Multi-scene voice-narrated teaching with dark-theme SVG diagrams, mid-lesson comprehension MCQs, and anytime barge-in doubt clearing.
  3. Classroom Smartboard & Hinata Device Assistant Pop-Up: System-wide floating assistant over any app/PDF/YouTube video.
  4. CBT Quiz Engine, 5-Year PYQ VVI Predictor, Weak Bank, Flashcards, and Friend Challenge.
`;
}
