import { Capacitor } from '@capacitor/core';
import { initializeApp } from 'firebase/app';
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
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { DEFAULT_PRODUCTION_API_URL } from './config/appVersion';
import {
  isNativeAndroidOverlayAvailable,
  nativeFloatingOverlay,
} from './services/nativeFloatingOverlay';

const app = initializeApp(firebaseConfig);
const MOBILE_GOOGLE_STATE_KEY = 'sq_mobile_google_auth_state';
const CUSTOM_API_URL_KEY = 'studyquiz_custom_api_url';

export function isNativeCapacitorApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

// Enable offline persistent local cache so Firestore works offline and on any connection (mobile data, Wi-Fi, Bluetooth tethering)
function initOfflineCapableFirestore(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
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
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export const FIREBASE_CONSOLE_UPGRADE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;
export const FIREBASE_AUTH_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;
export const FIREBASE_AUTH_DOMAINS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;

function getMobileGoogleBridgeOrigin(): string {
  if (typeof window !== 'undefined') {
    const custom = window.localStorage.getItem(CUSTOM_API_URL_KEY)?.trim().replace(/\/+$/, '');
    if (custom && /^https:\/\//i.test(custom)) return custom;
  }
  const envUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/+$/, '');
  if (envUrl && /^https:\/\//i.test(envUrl)) return envUrl;
  return DEFAULT_PRODUCTION_API_URL;
}

function createAuthNonce(): string {
  try {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export async function completeGoogleAuthCallbackUrl(callbackUrl: string): Promise<User | null> {
  if (!callbackUrl || !callbackUrl.startsWith('com.studyquiz.ai://google-auth')) {
    return null;
  }
  const hashIdx = callbackUrl.indexOf('#');
  const queryIdx = callbackUrl.indexOf('?');
  const rawParams =
    hashIdx >= 0
      ? callbackUrl.slice(hashIdx + 1)
      : queryIdx >= 0
      ? callbackUrl.slice(queryIdx + 1)
      : '';
  const params = new URLSearchParams(rawParams);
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

  window.sessionStorage.removeItem(MOBILE_GOOGLE_STATE_KEY);
  const credential = GoogleAuthProvider.credential(idToken || null, accessToken || null);
  const res = await signInWithCredential(auth, credential);
  return res.user;
}

/**
 * Signs in with Google on BOTH Web (direct popup) and installed Android APK
 * (opens real Chrome browser so Google never shows 403 disallowed_useragent,
 * then returns cleanly via com.studyquiz.ai://google-auth deep link).
 */
export async function signInWithGooglePopup(): Promise<User> {
  if (!isNativeCapacitorApp()) {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  }

  if (!isNativeAndroidOverlayAvailable()) {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  }

  const state = createAuthNonce();
  window.sessionStorage.setItem(MOBILE_GOOGLE_STATE_KEY, state);
  const bridgeOrigin = getMobileGoogleBridgeOrigin();
  const authUrl = `${bridgeOrigin}/?mobileGoogleAuth=1&state=${encodeURIComponent(state)}`;

  return new Promise<User>((resolve, reject) => {
    let settled = false;
    let subHandle: { remove: () => Promise<void> } | null = null;

    const cleanup = () => {
      window.removeEventListener('focus', checkPendingOnResume);
      document.removeEventListener('visibilitychange', checkPendingOnResume);
      window.clearTimeout(timeoutId);
      void subHandle?.remove().catch(() => {});
    };

    const finishSuccess = (user: User) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(user);
    };

    const finishError = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const handleUrl = async (url: string) => {
      if (!url || settled) return;
      try {
        const user = await completeGoogleAuthCallbackUrl(url);
        if (user) {
          finishSuccess(user);
        }
      } catch (err) {
        finishError(err);
      }
    };

    const checkPendingOnResume = () => {
      if (settled || document.visibilityState === 'hidden') return;
      void nativeFloatingOverlay
        .getPendingAuthRedirect()
        .then((url) => {
          if (url) {
            void handleUrl(url);
          }
        })
        .catch(() => {});
    };

    const timeoutId = window.setTimeout(() => {
      finishError(new Error('Google Sign-In timed out. Please try again or use Email & Password.'));
    }, 180_000);

    window.addEventListener('focus', checkPendingOnResume);
    document.addEventListener('visibilitychange', checkPendingOnResume);

    void nativeFloatingOverlay
      .onGoogleAuthRedirect(({ url }) => {
        void handleUrl(url);
      })
      .then((handle) => {
        subHandle = handle;
        return nativeFloatingOverlay.openGoogleAuthInBrowser(authUrl);
      })
      .catch((err) => {
        finishError(err);
      });
  });
}

export async function triggerBrowserGoogleRedirect(): Promise<void> {
  await signInWithRedirect(auth, googleProvider);
}

export async function consumeBrowserGoogleRedirect() {
  return getRedirectResult(auth);
}

export async function signInWithEmailPassword(email: string, password: string): Promise<User> {
  const result = await signInWithEmailAndPassword(auth, email.trim(), password);
  return result.user;
}

export async function signUpWithEmailPassword(email: string, password: string): Promise<User> {
  const result = await createUserWithEmailAndPassword(auth, email.trim(), password);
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
  return auth.currentUser;
}

export async function sendPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export function formatFirebaseAuthError(error: unknown): {
  message: string;
  needsConsoleEnable?: boolean;
  needsDomainAllowlist?: boolean;
} {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const codeMatch = raw.match(/\((auth\/[a-z0-9-]+)\)/i);
  const code = codeMatch ? codeMatch[1].toLowerCase() : '';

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
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore currently in offline cache mode.');
    }
  }
}

void testConnection();
