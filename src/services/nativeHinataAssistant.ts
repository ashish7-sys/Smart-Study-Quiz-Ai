import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isNativeCapacitorApp } from '../firebase';

const FIRST_LAUNCH_PERMS_KEY = 'studyquiz_all_permissions_setup_done_v1';

export interface HinataAssistantStatus {
  hasOverlayPermission: boolean;
  isDefaultAssistant: boolean;
  isRunning: boolean;
  hasScreenCapture: boolean;
  hasCameraPermission?: boolean;
  hasMicrophonePermission?: boolean;
  hasNotificationPermission?: boolean;
  permissionsSetupDone?: boolean;
}

export interface HinataScreenCaptureEvent {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png';
  source: 'assist_screenshot' | 'media_projection' | 'manual_crop';
  prompt?: string;
}

export interface HinataAssistLaunchEvent {
  launchedFromAssist: boolean;
  hasScreenshot: boolean;
  imageBase64?: string;
  mimeType?: 'image/jpeg' | 'image/png';
}

export interface HinataAiChatHandoffEvent {
  hasHandoff: boolean;
  prompt: string;
  images: Array<{
    data: string;
    mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  }>;
  openWhiteboard?: boolean;
}

interface HinataAssistantPluginInterface {
  getStatus(): Promise<HinataAssistantStatus>;
  requestAllRuntimePermissions(): Promise<{
    camera: boolean;
    microphone: boolean;
    notifications: boolean;
  }>;
  requestOverlayPermission(): Promise<{ granted: boolean }>;
  requestMicrophonePermission(): Promise<{ granted: boolean }>;
  requestCameraPermission(): Promise<{ granted: boolean }>;
  openDefaultAssistantSettings(): Promise<{ opened: boolean }>;
  setApiBaseUrl(options: { apiBaseUrl: string }): Promise<{ saved: boolean }>;
  markPermissionsSetupDone(): Promise<{ saved: boolean }>;
  startMinimizedSticker(): Promise<{ started: boolean }>;
  stopSticker(): Promise<{ stopped: boolean }>;
  startScreenSelection(): Promise<{ started: boolean; needsProjection?: boolean }>;
  requestInputFocus(): Promise<{ focused: boolean }>;
  consumePendingAssistLaunch(): Promise<HinataAssistLaunchEvent>;
  consumePendingAiChatHandoff(): Promise<HinataAiChatHandoffEvent>;
  readClipboard(): Promise<{ text: string }>;
  addListener(
    eventName: 'hinataOpenSheet',
    listenerFunc: (data: { source?: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'hinataScreenSelected',
    listenerFunc: (data: HinataScreenCaptureEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'hinataStickerClosed',
    listenerFunc: () => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'hinataOpenAiChat',
    listenerFunc: (data: HinataAiChatHandoffEvent) => void
  ): Promise<PluginListenerHandle>;
}

const HinataAssistantNative =
  registerPlugin<HinataAssistantPluginInterface>('HinataAssistant');

export function isNativeHinataAssistantAvailable(): boolean {
  return isNativeCapacitorApp();
}

export function isFirstLaunchPermissionsDoneLocally(): boolean {
  try {
    return window.localStorage.getItem(FIRST_LAUNCH_PERMS_KEY) === 'true';
  } catch {
    return false;
  }
}

export function markFirstLaunchPermissionsDoneLocally(): void {
  try {
    window.localStorage.setItem(FIRST_LAUNCH_PERMS_KEY, 'true');
  } catch {
    // ignore storage errors
  }
}

export const nativeHinataAssistant = {
  async getStatus(): Promise<HinataAssistantStatus> {
    if (!isNativeHinataAssistantAvailable()) {
      return {
        hasOverlayPermission: false,
        isDefaultAssistant: false,
        isRunning: false,
        hasScreenCapture: false,
        hasCameraPermission: false,
        hasMicrophonePermission: false,
        hasNotificationPermission: false,
        permissionsSetupDone: true,
      };
    }
    try {
      return await HinataAssistantNative.getStatus();
    } catch {
      return {
        hasOverlayPermission: false,
        isDefaultAssistant: false,
        isRunning: false,
        hasScreenCapture: false,
        permissionsSetupDone: false,
      };
    }
  },

  async requestAllRuntimePermissions(): Promise<{
    camera: boolean;
    microphone: boolean;
    notifications: boolean;
  }> {
    if (!isNativeHinataAssistantAvailable()) {
      return { camera: true, microphone: true, notifications: true };
    }
    try {
      return await HinataAssistantNative.requestAllRuntimePermissions();
    } catch {
      return { camera: false, microphone: false, notifications: false };
    }
  },

  async requestOverlayPermission(): Promise<boolean> {
    if (!isNativeHinataAssistantAvailable()) return false;
    try {
      const res = await HinataAssistantNative.requestOverlayPermission();
      return Boolean(res?.granted);
    } catch {
      return false;
    }
  },

  async requestMicrophonePermission(): Promise<boolean> {
    if (!isNativeHinataAssistantAvailable()) return true;
    try {
      const res = await HinataAssistantNative.requestMicrophonePermission();
      return Boolean(res?.granted);
    } catch {
      return false;
    }
  },

  async requestCameraPermission(): Promise<boolean> {
    if (!isNativeHinataAssistantAvailable()) return true;
    try {
      const res = await HinataAssistantNative.requestCameraPermission();
      return Boolean(res?.granted);
    } catch {
      return false;
    }
  },

  async openDefaultAssistantSettings(): Promise<boolean> {
    if (!isNativeHinataAssistantAvailable()) return false;
    try {
      const res = await HinataAssistantNative.openDefaultAssistantSettings();
      return Boolean(res?.opened);
    } catch {
      return false;
    }
  },

  async setApiBaseUrl(apiBaseUrl: string): Promise<void> {
    if (!isNativeHinataAssistantAvailable() || !apiBaseUrl) return;
    try {
      await HinataAssistantNative.setApiBaseUrl({ apiBaseUrl });
    } catch {
      // ignore
    }
  },

  async markPermissionsSetupDone(): Promise<void> {
    markFirstLaunchPermissionsDoneLocally();
    if (!isNativeHinataAssistantAvailable()) return;
    try {
      await HinataAssistantNative.markPermissionsSetupDone();
    } catch {
      // ignore
    }
  },

  async startMinimizedSticker(): Promise<boolean> {
    if (!isNativeHinataAssistantAvailable()) return false;
    try {
      const res = await HinataAssistantNative.startMinimizedSticker();
      return Boolean(res?.started);
    } catch {
      return false;
    }
  },

  async stopSticker(): Promise<void> {
    if (!isNativeHinataAssistantAvailable()) return;
    try {
      await HinataAssistantNative.stopSticker();
    } catch {
      // ignore
    }
  },

  async startScreenSelection(): Promise<{ started: boolean; needsProjection?: boolean }> {
    if (!isNativeHinataAssistantAvailable()) {
      return { started: false };
    }
    try {
      return await HinataAssistantNative.startScreenSelection();
    } catch {
      return { started: false };
    }
  },

  async consumePendingAssistLaunch(): Promise<HinataAssistLaunchEvent> {
    if (!isNativeHinataAssistantAvailable()) {
      return { launchedFromAssist: false, hasScreenshot: false };
    }
    try {
      return await HinataAssistantNative.consumePendingAssistLaunch();
    } catch {
      return { launchedFromAssist: false, hasScreenshot: false };
    }
  },

  async requestInputFocus(): Promise<void> {
    if (!isNativeHinataAssistantAvailable()) return;
    try {
      await HinataAssistantNative.requestInputFocus();
    } catch {
      // ignore if native bridge does not implement yet
    }
  },

  async consumePendingAiChatHandoff(): Promise<HinataAiChatHandoffEvent> {
    if (!isNativeHinataAssistantAvailable()) {
      return { hasHandoff: false, prompt: '', images: [], openWhiteboard: false };
    }
    try {
      const res = await HinataAssistantNative.consumePendingAiChatHandoff();
      return {
        hasHandoff: Boolean(res?.hasHandoff),
        prompt: typeof res?.prompt === 'string' ? res.prompt : '',
        images: Array.isArray(res?.images) ? res.images : [],
        openWhiteboard: Boolean(res?.openWhiteboard),
      };
    } catch {
      return { hasHandoff: false, prompt: '', images: [], openWhiteboard: false };
    }
  },

  async readClipboard(): Promise<string> {
    if (!isNativeHinataAssistantAvailable()) return '';
    try {
      const res = await HinataAssistantNative.readClipboard();
      return typeof res?.text === 'string' ? res.text.trim() : '';
    } catch {
      return '';
    }
  },

  async onOpenSheet(cb: (data: { source?: string }) => void): Promise<PluginListenerHandle | null> {
    if (!isNativeHinataAssistantAvailable()) return null;
    try {
      return await HinataAssistantNative.addListener('hinataOpenSheet', cb);
    } catch {
      return null;
    }
  },

  async onScreenSelected(
    cb: (data: HinataScreenCaptureEvent) => void
  ): Promise<PluginListenerHandle | null> {
    if (!isNativeHinataAssistantAvailable()) return null;
    try {
      return await HinataAssistantNative.addListener('hinataScreenSelected', cb);
    } catch {
      return null;
    }
  },

  async onStickerClosed(cb: () => void): Promise<PluginListenerHandle | null> {
    if (!isNativeHinataAssistantAvailable()) return null;
    try {
      return await HinataAssistantNative.addListener('hinataStickerClosed', cb);
    } catch {
      return null;
    }
  },

  async onOpenAiChat(
    cb: (data: HinataAiChatHandoffEvent) => void
  ): Promise<PluginListenerHandle | null> {
    if (!isNativeHinataAssistantAvailable()) return null;
    try {
      return await HinataAssistantNative.addListener('hinataOpenAiChat', cb);
    } catch {
      return null;
    }
  },
};
