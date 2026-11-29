import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

export interface NativeOverlayPermissionsState {
  overlayGranted: boolean;
  notificationGranted: boolean;
  running: boolean;
  autoScanEnabled: boolean;
  capturedCount: number;
  skippedCount: number;
  pendingCount: number;
}

export interface NativeCapturedFrame {
  frameId: string;
  base64: string;
  mimeType: 'image/jpeg';
  manual: boolean;
  timestamp: number;
  capturedCount?: number;
  skippedCount?: number;
}

export interface NativeQuizSyncedEvent {
  quizJson: string;
  addedCount: number;
  frameId: string;
  totalQuestions: number;
}

export interface NativeOverlayStateEvent {
  running: boolean;
  autoScanEnabled: boolean;
  capturedCount: number;
  skippedCount: number;
  reason?: string;
}

export interface StartNativeOverlayOptions {
  intervalSec: number;
  idleTimeoutSec: number;
  idleOpacity: number;
  autoDetectChangesOnly: boolean;
  autoScanEnabled: boolean;
  orbSize: 'sm' | 'md' | 'lg';
  apiBaseUrl?: string;
  quizId?: string;
  quizTitle?: string;
  quizSubject?: string;
  questionsPerCapture?: number;
  extractedCount?: number;
  existingQuestionsJson?: string;
}

export interface UpdateNativeOverlayOptions {
  extractedCount?: number;
  statusText?: string;
  apiBaseUrl?: string;
  quizId?: string;
  quizTitle?: string;
  quizSubject?: string;
  questionsPerCapture?: number;
  existingQuestionsJson?: string;
}

interface FloatingOverlayPluginInterface {
  checkPermissions(): Promise<NativeOverlayPermissionsState>;
  requestOverlayPermission(): Promise<{ overlayGranted: boolean }>;
  requestNotificationPermission(): Promise<{ granted: boolean }>;
  startOverlaySession(options: StartNativeOverlayOptions): Promise<{ started: boolean }>;
  stopOverlaySession(): Promise<{ stopped: boolean }>;
  captureNow(): Promise<{ triggered: boolean }>;
  setAutoScan(options: { enabled: boolean }): Promise<{ autoScanEnabled: boolean }>;
  nextQuiz(): Promise<{ triggered: boolean }>;
  updateStatus(options: UpdateNativeOverlayOptions): Promise<{ updated: boolean }>;
  minimizeApp(): Promise<{ minimized: boolean }>;
  getPendingFrames(): Promise<{ frames: NativeCapturedFrame[] }>;
  ackFrame(options: { frameId: string }): Promise<{ acked: boolean }>;
  clearPendingFrames(): Promise<{ cleared: boolean }>;
  consumeSyncedQuizzes(): Promise<{ quizzes: string[] }>;
  openGoogleAuthInBrowser(options: { url: string }): Promise<{ opened: boolean }>;
  getPendingAuthRedirect(): Promise<{ url: string }>;
  showLocalNotification(options: {
    title: string;
    body: string;
    id?: number;
  }): Promise<{ shown: boolean; id?: number }>;
  addListener(
    eventName: 'screenFrameCaptured',
    listenerFunc: (frame: NativeCapturedFrame) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'nativeQuizSynced',
    listenerFunc: (payload: NativeQuizSyncedEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'overlayStateChanged',
    listenerFunc: (state: NativeOverlayStateEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'nextQuizRequested',
    listenerFunc: (payload: { previousExtractedCount?: number; timestamp?: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'googleAuthRedirect',
    listenerFunc: (payload: { url: string }) => void
  ): Promise<PluginListenerHandle>;
}

const FloatingOverlayPlugin = registerPlugin<FloatingOverlayPluginInterface>('FloatingOverlay');

export function isNativeAndroidOverlayAvailable(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === 'android' &&
      Capacitor.isPluginAvailable('FloatingOverlay')
    );
  } catch {
    return false;
  }
}

export const nativeFloatingOverlay = {
  isAvailable(): boolean {
    return isNativeAndroidOverlayAvailable();
  },

  async checkPermissions(): Promise<NativeOverlayPermissionsState> {
    return FloatingOverlayPlugin.checkPermissions();
  },

  async requestOverlayPermission(): Promise<{ overlayGranted: boolean }> {
    return FloatingOverlayPlugin.requestOverlayPermission();
  },

  async requestNotificationPermission(): Promise<{ granted: boolean }> {
    return FloatingOverlayPlugin.requestNotificationPermission();
  },

  async startOverlaySession(options: StartNativeOverlayOptions): Promise<{ started: boolean }> {
    return FloatingOverlayPlugin.startOverlaySession(options);
  },

  async stopOverlaySession(): Promise<{ stopped: boolean }> {
    return FloatingOverlayPlugin.stopOverlaySession();
  },

  async captureNow(): Promise<{ triggered: boolean }> {
    return FloatingOverlayPlugin.captureNow();
  },

  async setAutoScan(enabled: boolean): Promise<{ autoScanEnabled: boolean }> {
    return FloatingOverlayPlugin.setAutoScan({ enabled });
  },

  async nextQuiz(): Promise<{ triggered: boolean }> {
    return FloatingOverlayPlugin.nextQuiz();
  },

  async updateStatus(options: UpdateNativeOverlayOptions): Promise<{ updated: boolean }> {
    return FloatingOverlayPlugin.updateStatus(options);
  },

  async minimizeApp(): Promise<{ minimized: boolean }> {
    return FloatingOverlayPlugin.minimizeApp();
  },

  async getPendingFrames(): Promise<NativeCapturedFrame[]> {
    const res = await FloatingOverlayPlugin.getPendingFrames();
    return Array.isArray(res?.frames) ? res.frames : [];
  },

  async ackFrame(frameId: string): Promise<void> {
    await FloatingOverlayPlugin.ackFrame({ frameId });
  },

  async clearPendingFrames(): Promise<void> {
    await FloatingOverlayPlugin.clearPendingFrames();
  },

  async consumeSyncedQuizzes(): Promise<string[]> {
    const res = await FloatingOverlayPlugin.consumeSyncedQuizzes();
    return Array.isArray(res?.quizzes) ? res.quizzes : [];
  },

  async openGoogleAuthInBrowser(url: string): Promise<{ opened: boolean }> {
    return FloatingOverlayPlugin.openGoogleAuthInBrowser({ url });
  },

  async getPendingAuthRedirect(): Promise<string> {
    const res = await FloatingOverlayPlugin.getPendingAuthRedirect();
    return typeof res?.url === 'string' ? res.url : '';
  },

  async showLocalNotification(options: {
    title: string;
    body: string;
    id?: number;
  }): Promise<{ shown: boolean; id?: number }> {
    return FloatingOverlayPlugin.showLocalNotification(options);
  },

  async onFrameCaptured(
    listener: (frame: NativeCapturedFrame) => void
  ): Promise<PluginListenerHandle> {
    return FloatingOverlayPlugin.addListener('screenFrameCaptured', listener);
  },

  async onNativeQuizSynced(
    listener: (payload: NativeQuizSyncedEvent) => void
  ): Promise<PluginListenerHandle> {
    return FloatingOverlayPlugin.addListener('nativeQuizSynced', listener);
  },

  async onStateChanged(
    listener: (state: NativeOverlayStateEvent) => void
  ): Promise<PluginListenerHandle> {
    return FloatingOverlayPlugin.addListener('overlayStateChanged', listener);
  },

  async onNextQuizRequested(
    listener: (payload: { previousExtractedCount?: number; timestamp?: number }) => void
  ): Promise<PluginListenerHandle> {
    return FloatingOverlayPlugin.addListener('nextQuizRequested', listener);
  },

  async onGoogleAuthRedirect(
    listener: (payload: { url: string }) => void
  ): Promise<PluginListenerHandle> {
    return FloatingOverlayPlugin.addListener('googleAuthRedirect', listener);
  },
};
