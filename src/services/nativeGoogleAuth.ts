import { Capacitor, registerPlugin } from '@capacitor/core';

export interface NativeGoogleSignInResult {
  idToken: string;
  email: string;
  displayName: string;
  photoUrl: string;
}

interface GoogleAuthPluginInterface {
  signIn(options: { serverClientId: string }): Promise<NativeGoogleSignInResult>;
  signOut(): Promise<{ signedOut: boolean }>;
  cancelSignIn(): Promise<{ cancelled: boolean }>;
  getSigningSha1(): Promise<{ sha1: string; packageName: string }>;
}

const GoogleAuthNative = registerPlugin<GoogleAuthPluginInterface>('GoogleAuth');

export function isNativeAndroidGoogleAuthAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export const nativeGoogleAuth = {
  signIn(serverClientId: string): Promise<NativeGoogleSignInResult> {
    return GoogleAuthNative.signIn({ serverClientId });
  },
  signOut(): Promise<{ signedOut: boolean }> {
    return GoogleAuthNative.signOut();
  },
  cancelSignIn(): Promise<{ cancelled: boolean }> {
    return GoogleAuthNative.cancelSignIn();
  },
  getSigningSha1(): Promise<{ sha1: string; packageName: string }> {
    return GoogleAuthNative.getSigningSha1();
  },
};
