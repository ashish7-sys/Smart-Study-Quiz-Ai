import { Capacitor } from '@capacitor/core';
import { initializeApp, onLog } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  setLogLevel,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  clearFirestoreQuotaPause,
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  markFirestoreQuotaExceeded,
} from './utils/firestoreQuotaGuard';
import {
  isNativeAndroidGoogleAuthAvailable,
  nativeGoogleAuth,
} from './services/nativeGoogleAuth';

const STALE_FIRESTORE_QUEUE_FLAG_KEY = 'sq_firestore_clear_queue_v1';

function hasStaleFirestoreQueueFlag(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STALE_FIRESTORE_QUEUE_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

function markStaleFirestoreWriteQueue(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STALE_FIRESTORE_QUEUE_FLAG_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}

function purgeStaleFirestoreIndexedDbAsync(): void {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return;
  const dbName = `firestore/[DEFAULT]/${firebaseConfig.projectId}.${firebaseConfig.firestoreDatabaseId}/main`;
  try {
    indexedDB.deleteDatabase(dbName);
    window.localStorage.removeItem(STALE_FIRESTORE_QUEUE_FLAG_KEY);
  } catch {
    // Non-fatal if browser denies IndexedDB deletion
  }
}

// Suppress Firebase's built-in console handler because @firebase/logger invokes BOTH
// _userLogHandler (onLog) AND _logHandler (default console output), which previously
// duplicated every single SDK error. Passing { level: 'error' } to onLog ensures we
// still receive 100% of error-level SDK logs and emit each genuine error exactly once.
setLogLevel('silent');

let firestoreNetworkPausedForQuota = false;
let loggedQuotaPauseNoticeThisSession = false;
let loggedOfflineNoticeThisSession = false;

function isTransientFirestoreOfflineError(errorOrMessage: unknown): boolean {
  const code =
    typeof errorOrMessage === 'object' && errorOrMessage !== null && 'code' in errorOrMessage
      ? String((errorOrMessage as { code?: unknown }).code || '').toLowerCase()
      : '';
  if (code === 'unavailable' || code === 'firestore/unavailable') {
    return true;
  }
  const text = (
    errorOrMessage instanceof Error
      ? errorOrMessage.message
      : typeof errorOrMessage === 'string'
        ? errorOrMessage
        : ''
  ).toLowerCase();
  return (
    text.includes('could not reach cloud firestore backend') ||
    text.includes('[code=unavailable]') ||
    text.includes('code=unavailable') ||
    text.includes('the client is offline') ||
    text.includes('failed to get document because the client is offline')
  );
}

// Register Firebase SDK log interceptor BEFORE initializing Firestore so even the very first
// orphaned IndexedDB mutation-queue replay hitting resource-exhausted immediately trips the
// circuit breaker and disables Firestore network retries without spamming console.error.
onLog(
  ({ level, message, args }) => {
    const fullText = [message, ...args.map((a) => (typeof a === 'string' ? a : ''))].join(' ');
    const isQuotaMsg = isFirestoreQuotaExceededError(fullText);
    const isBackoffAfterQuota =
      (isFirestoreQuotaPaused() || firestoreNetworkPausedForQuota) &&
      fullText.toLowerCase().includes('maximum backoff delay');

    if (isQuotaMsg || isBackoffAfterQuota) {
      if (isQuotaMsg) {
        markFirestoreQuotaExceeded(
          'Firestore free daily write quota reached. Local saving continues and cloud sync will resume after midnight Pacific.'
        );
      }
      queueMicrotask(() => {
        void pauseFirestoreNetworkForQuota();
      });
      if (!loggedQuotaPauseNoticeThisSession) {
        loggedQuotaPauseNoticeThisSession = true;
        console.warn(
          '[StudyQuiz AI] Firestore daily free-tier write quota reached; cloud sync paused locally until midnight Pacific.'
        );
      }
      return;
    }

    if (isTransientFirestoreOfflineError(fullText)) {
      if (!loggedOfflineNoticeThisSession) {
        loggedOfflineNoticeThisSession = true;
        console.warn(
          '[StudyQuiz AI] Cloud Firestore temporarily unreachable; operating from local cache until connection returns.'
        );
      }
      return;
    }

    if (level === 'error') {
      console.error(message, ...args);
    }
  },
  { level: 'error' }
);

const app = initializeApp(firebaseConfig);
const MOBILE_GOOGLE_STATE_KEY = 'sq_mobile_google_auth_state';
const CACHED_AUTH_SESSION_KEY = 'studyquiz_cached_auth_session_v1';

export interface CachedAuthSession {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  savedAt: number;
}

export function loadCachedAuthSession(): CachedAuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHED_AUTH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedAuthSession> | null;
    if (!parsed || typeof parsed.uid !== 'string' || !parsed.uid.trim()) {
      return null;
    }
    return {
      uid: parsed.uid.trim(),
      email: typeof parsed.email === 'string' ? parsed.email : null,
      displayName: typeof parsed.displayName === 'string' ? parsed.displayName : null,
      photoURL: typeof parsed.photoURL === 'string' ? parsed.photoURL : null,
      emailVerified: Boolean(parsed.emailVerified),
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveCachedAuthSession(
  user: Pick<User, 'uid' | 'email' | 'displayName' | 'photoURL' | 'emailVerified'>
): CachedAuthSession | null {
  if (typeof window === 'undefined' || !user?.uid) return null;
  const session: CachedAuthSession = {
    uid: user.uid,
    email: user.email ?? null,
    displayName: user.displayName ?? null,
    photoURL: user.photoURL ?? null,
    emailVerified: Boolean(user.emailVerified),
    savedAt: Date.now(),
  };
  try {
    window.localStorage.setItem(CACHED_AUTH_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota errors
  }
  return session;
}

export function clearCachedAuthSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(CACHED_AUTH_SESSION_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function isExplicitUnauthorizedAuthError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error ?? '').toLowerCase();
  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : 0;

  if (status === 401) return true;
  if (
    code === 'auth/user-token-expired' ||
    code === 'auth/invalid-user-token' ||
    code === 'auth/user-disabled' ||
    code === 'auth/user-not-found' ||
    code === 'auth/id-token-revoked'
  ) {
    return true;
  }
  return (
    msg.includes('auth/user-token-expired') ||
    msg.includes('auth/invalid-user-token') ||
    msg.includes('auth/user-disabled') ||
    msg.includes('auth/user-not-found') ||
    msg.includes('auth/id-token-revoked')
  );
}

/**
 * Non-blocking background verification of the active Firebase user token.
 * NEVER flags offline/network/cold-start errors as unauthorized.
 */
export async function verifyFirebaseUserInBackground(
  user: User
): Promise<'valid' | 'unauthorized' | 'network-error'> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'network-error';
  }
  try {
    await user.getIdTokenResult(false);
    await user.reload();
    return 'valid';
  } catch (err) {
    if (isExplicitUnauthorizedAuthError(err)) {
      return 'unauthorized';
    }
    return 'network-error';
  }
}

export function isNativeCapacitorApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

// Enable offline persistent local cache when quota is healthy; fall back to memoryLocalCache
// whenever quota is paused or recovering from a stuck IndexedDB write queue so orphaned mutations
// from prior sessions NEVER replay and spam resource-exhausted / backoff console errors.
function initOfflineCapableFirestore(): Firestore {
  const quotaPaused = isFirestoreQuotaPaused();
  const hadStaleQueue = hasStaleFirestoreQueueFlag();

  if (hadStaleQueue && !quotaPaused) {
    purgeStaleFirestoreIndexedDbAsync();
  }

  try {
    return initializeFirestore(
      app,
      {
        // Force HTTP long-polling because streaming WebChannel (CI=0) frequently aborts
        // and invalidates the session (404 / code=unavailable) behind proxies, iframes,
        // and Android WebView networks.
        experimentalForceLongPolling: true,
        localCache:
          quotaPaused || hadStaleQueue
            ? memoryLocalCache()
            : persistentLocalCache({
                tabManager: persistentMultipleTabManager(),
              }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

// CRITICAL: Pass firebaseConfig.firestoreDatabaseId so Firestore connects to the provisioned database
export const db = initOfflineCapableFirestore();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

/**
 * Stops Firestore's background write stream & backoff retries immediately when the free-tier
 * daily write quota is exhausted. Local offline storage keeps working seamlessly until
 * quota resets at midnight Pacific.
 */
export async function pauseFirestoreNetworkForQuota(): Promise<void> {
  markStaleFirestoreWriteQueue();
  setLogLevel('silent');
  if (firestoreNetworkPausedForQuota) return;
  firestoreNetworkPausedForQuota = true;
  try {
    await disableNetwork(db);
  } catch {
    // Ignore if already offline/disabled
  }
}

export async function resumeFirestoreNetworkAfterQuota(): Promise<void> {
  clearFirestoreQuotaPause();
  firestoreNetworkPausedForQuota = false;
  loggedQuotaPauseNoticeThisSession = false;
  loggedOfflineNoticeThisSession = false;
  // Keep default SDK logHandler silent so our onLog handler remains the single deduplicated logger
  setLogLevel('silent');
  try {
    await enableNetwork(db);
  } catch {
    // Ignore if already enabled
  }
}

if (isFirestoreQuotaPaused()) {
  void pauseFirestoreNetworkForQuota();
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  if (isFirestoreQuotaExceededError(error)) {
    markFirestoreQuotaExceeded(
      'Firestore free daily write quota reached. Local saving continues and cloud sync will resume after midnight Pacific.'
    );
    void pauseFirestoreNetworkForQuota();
  }
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  if (isFirestoreQuotaExceededError(error)) {
    console.warn('Firestore Quota Paused: ', JSON.stringify(errInfo));
  } else if (isTransientFirestoreOfflineError(error)) {
    console.warn('Firestore Offline: ', JSON.stringify(errInfo));
  } else {
    console.error('Firestore Error: ', JSON.stringify(errInfo));
  }
  throw new Error(JSON.stringify(errInfo));
}

export const FIREBASE_CONSOLE_UPGRADE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;
export const FIREBASE_AUTH_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;
export const FIREBASE_AUTH_DOMAINS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;
export const FIREBASE_ANDROID_SETTINGS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/settings/general`;

let activeMobileAuthCancel: (() => void) | null = null;

export function isMobileGoogleAuthInProgress(): boolean {
  return activeMobileAuthCancel !== null;
}

export function cancelPendingMobileGoogleAuth(): void {
  const cancel = activeMobileAuthCancel;
  activeMobileAuthCancel = null;
  cancel?.();
}

function parseCallbackParams(callbackUrl: string): URLSearchParams {
  const merged = new URLSearchParams();
  const hashIdx = callbackUrl.indexOf('#');
  const queryIdx = callbackUrl.indexOf('?');

  const queryPart =
    queryIdx >= 0
      ? callbackUrl.slice(queryIdx + 1, hashIdx >= 0 && hashIdx > queryIdx ? hashIdx : undefined)
      : '';
  const hashPart = hashIdx >= 0 ? callbackUrl.slice(hashIdx + 1) : '';

  if (queryPart) {
    new URLSearchParams(queryPart).forEach((v, k) => merged.set(k, v));
  }
  if (hashPart) {
    new URLSearchParams(hashPart).forEach((v, k) => merged.set(k, v));
  }
  return merged;
}

async function signInWithGoogleTokens(idToken: string, accessToken: string): Promise<User> {
  window.sessionStorage.removeItem(MOBILE_GOOGLE_STATE_KEY);
  const credential = GoogleAuthProvider.credential(idToken || null, accessToken || null);
  const res = await signInWithCredential(auth, credential);
  saveCachedAuthSession(res.user);
  return res.user;
}

export async function completeGoogleAuthCallbackUrl(callbackUrl: string): Promise<User | null> {
  if (!callbackUrl || !callbackUrl.startsWith('com.studyquiz.ai://google-auth')) {
    return null;
  }
  const params = parseCallbackParams(callbackUrl);
  const errorParam = params.get('error');
  if (errorParam) {
    throw new Error(errorParam);
  }

  const returnedState = params.get('state') || '';
  const expectedState = window.sessionStorage.getItem(MOBILE_GOOGLE_STATE_KEY) || '';
  if (expectedState && returnedState && returnedState !== expectedState) {
    throw new Error('Google Sign-In verification failed (state mismatch). Please try again.');
  }

  const idToken = params.get('idToken')?.trim() || '';
  const accessToken = params.get('accessToken')?.trim() || '';
  if (!idToken && !accessToken) {
    throw new Error('Google Sign-In returned without a token. Please try again.');
  }

  return signInWithGoogleTokens(idToken, accessToken);
}

/**
 * Signs in with Google on BOTH Web (direct popup) and installed Android APK
 * (native Android Jetpack Credential Manager — opens the built-in Gmail account
 * picker sheet directly inside the app with zero browser/Render redirects,
 * then signs straight into Firebase Auth via GoogleAuthProvider.credential).
 */
export async function signInWithGooglePopup(): Promise<User> {
  if (!isNativeCapacitorApp()) {
    const result = await signInWithPopup(auth, googleProvider);
    saveCachedAuthSession(result.user);
    return result.user;
  }

  if (!isNativeAndroidGoogleAuthAvailable()) {
    const result = await signInWithPopup(auth, googleProvider);
    saveCachedAuthSession(result.user);
    return result.user;
  }

  const webClientId = String(
    (firebaseConfig as { oAuthClientId?: string }).oAuthClientId || ''
  ).trim();
  if (!webClientId) {
    throw new Error('Google Sign-In Web Client ID is missing from Firebase configuration.');
  }

  cancelPendingMobileGoogleAuth();

  let cancelledByUser = false;
  const cancelThis = () => {
    cancelledByUser = true;
    void nativeGoogleAuth.cancelSignIn().catch(() => {});
  };
  activeMobileAuthCancel = cancelThis;

  try {
    const nativeResult = await nativeGoogleAuth.signIn(webClientId);
    if (cancelledByUser) {
      throw new Error('USER_CANCELLED');
    }
    const idToken = (nativeResult?.idToken || '').trim();
    if (!idToken) {
      throw new Error('Google Sign-In did not return a valid token. Please try again.');
    }
    const credential = GoogleAuthProvider.credential(idToken);
    const credResult = await signInWithCredential(auth, credential);
    saveCachedAuthSession(credResult.user);
    return credResult.user;
  } finally {
    if (activeMobileAuthCancel === cancelThis) {
      activeMobileAuthCancel = null;
    }
  }
}

export async function triggerBrowserGoogleRedirect(): Promise<void> {
  await signInWithRedirect(auth, googleProvider);
}

export async function consumeBrowserGoogleRedirect() {
  return getRedirectResult(auth);
}

export async function signInWithEmailPassword(email: string, password: string): Promise<User> {
  const result = await signInWithEmailAndPassword(auth, email.trim(), password);
  saveCachedAuthSession(result.user);
  return result.user;
}

export async function signUpWithEmailPassword(email: string, password: string): Promise<User> {
  const result = await createUserWithEmailAndPassword(auth, email.trim(), password);
  saveCachedAuthSession(result.user);
  try {
    await sendEmailVerification(result.user);
  } catch {
    // Non-fatal if verification email rate-limited; user can continue right away
  }
  return result.user;
}

export async function resendVerificationEmail(): Promise<void> {
  if (!auth.currentUser) return;
  await sendEmailVerification(auth.currentUser);
}

export async function reloadCurrentUser(): Promise<User | null> {
  if (!auth.currentUser) return null;
  await auth.currentUser.reload();
  if (auth.currentUser) {
    saveCachedAuthSession(auth.currentUser);
  }
  return auth.currentUser;
}

export async function sendPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function signOutFirebase(): Promise<void> {
  // Synchronously wipe cached local session first so user stays logged out even if offline or app closes immediately
  clearCachedAuthSession();
  if (isNativeAndroidGoogleAuthAvailable()) {
    await nativeGoogleAuth.signOut().catch(() => {});
  }
  await signOut(auth);
}

export function formatFirebaseAuthError(error: unknown): {
  message: string;
  needsConsoleEnable?: boolean;
  needsDomainAllowlist?: boolean;
  needsAndroidSha1Setup?: boolean;
  androidSha1?: string;
} {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const codeMatch = raw.match(/\((auth\/[a-z0-9-]+)\)/i);
  const code = codeMatch ? codeMatch[1].toLowerCase() : '';

  if (raw.includes('USER_CANCELLED')) {
    return { message: 'Google Sign-In was cancelled.' };
  }
  if (raw.includes('SHA1_CONFIG_REQUIRED|')) {
    const [, sha1 = ''] = raw.split('|');
    return {
      message:
        'One-time Firebase setup needed for native Android Google Sign-In: Add Android app "com.studyquiz.ai" with the SHA-1 fingerprint below in Firebase Console → Project Settings.',
      needsAndroidSha1Setup: true,
      androidSha1: sha1.trim() || undefined,
    };
  }
  if (code === 'auth/unauthorized-domain' || raw.includes('auth/unauthorized-domain')) {
    return {
      message:
        'This domain needs to be added once in Firebase Console → Authentication → Settings → Authorized domains (e.g. studyquiz-ai-api.onrender.com).',
      needsDomainAllowlist: true,
    };
  }
  if (code === 'auth/operation-not-allowed' || raw.includes('PASSWORD_LOGIN_DISABLED')) {
    return {
      message:
        'Email & Password sign-in needs to be turned on once in your Firebase Console (Authentication → Sign-in method → Email/Password → Enable).',
      needsConsoleEnable: true,
    };
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return { message: 'Sign-in popup was closed before completing.' };
  }
  if (code === 'auth/popup-blocked') {
    return { message: 'Popup was blocked by your browser. Please allow popups for this site and try again.' };
  }
  if (code === 'auth/invalid-email') {
    return { message: 'Please enter a valid email address.' };
  }
  if (code === 'auth/weak-password') {
    return { message: 'Password must be at least 6 characters long.' };
  }
  if (code === 'auth/email-already-in-use') {
    return { message: 'An account with this email already exists. Switch to "Sign In" or use "Continue with Google".' };
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return {
      message:
        'Incorrect email or password. Tip: Your Gmail account password does not automatically work here — if this email was signed in with Google before, tap "Continue with Google" above or tap "Forgot password?" to set a StudyQuiz password.',
    };
  }
  if (code === 'auth/too-many-requests') {
    return { message: 'Too many attempts. Please wait a minute and try again.' };
  }
  if (code === 'auth/network-request-failed') {
    return { message: 'Network error. Please check your internet connection (Mobile Data / Wi-Fi) and try again.' };
  }
  return { message: raw || 'Unable to sign in right now. Please try again.' };
}

async function testConnection(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (isFirestoreQuotaPaused()) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('the client is offline')), 4000);
      if (typeof timer === 'object' && timer !== null && 'unref' in timer) {
        (timer as { unref: () => void }).unref();
      }
    });
    await Promise.race([
      getDocFromServer(doc(db, 'test', 'connection')),
      timeoutPromise,
    ]);
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markFirestoreQuotaExceeded();
      void pauseFirestoreNetworkForQuota();
      return;
    }
    if (isTransientFirestoreOfflineError(error)) {
      if (!loggedOfflineNoticeThisSession) {
        loggedOfflineNoticeThisSession = true;
        console.warn('Firestore currently in offline cache mode.');
      }
    }
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

void testConnection();
