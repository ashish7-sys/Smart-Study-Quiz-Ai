package com.studyquiz.ai;

import android.Manifest;
import android.app.Activity;
import android.app.role.RoleManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.service.voice.VoiceInteractionService;
import android.util.Base64;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.WebView;
import androidx.activity.result.ActivityResult;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Independent Capacitor Bridge Plugin for the Gemini-style Hinata Assist Overlay &
 * One-Time First-Launch Permissions setup.
 *
 * Completely separate from FloatingOverlayPlugin (Question Finder) — zero shared state,
 * zero shared services, zero coupling.
 */
@CapacitorPlugin(
    name = "HinataAssistant",
    permissions = {
        @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera"),
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class HinataAssistantPlugin extends Plugin {
    public static final String ACTION_HINATA_ASSIST = "com.studyquiz.ai.ACTION_HINATA_ASSIST";
    public static final String ACTION_OPEN_AI_CHAT = "com.studyquiz.ai.ACTION_OPEN_AI_CHAT";
    public static final String EXTRA_LAUNCHED_FROM_ASSIST = "hinata_launched_from_assist";
    public static final String EXTRA_OPEN_AI_CHAT = "hinata_open_ai_chat";
    public static final String PREFS_NAME = "hinata_assist_prefs";
    public static final String PREF_API_BASE_URL = "api_base_url";
    public static final String PREF_PERMISSIONS_SETUP_DONE = "permissions_setup_done";
    public static final String DEFAULT_API_BASE_URL =
        "https://ais-pre-t2ddydp2sfh2gcp5a6gs64-129876694118.asia-southeast1.run.app";
    public static final String FALLBACK_API_BASE_URL =
        "https://studyquiz-ai-api.onrender.com";

    private static final long ASSIST_SCREENSHOT_TTL_MS = 15_000L;

    private static final Object ASSIST_LOCK = new Object();
    private static volatile HinataAssistantPlugin sActiveInstance = null;
    private static volatile boolean sPendingAssistLaunch = false;
    private static volatile Bitmap sCachedAssistBitmap = null;
    private static volatile long sCachedAssistBitmapTs = 0L;
    private static volatile String sPendingAssistPreviewBase64 = null;

    // In-RAM handoff payload for "ASK IN APP" -> opens MainActivity AI Chat directly with prompt & images
    private static volatile boolean sHasPendingAiChatHandoff = false;
    private static volatile String sPendingAiChatPrompt = "";
    private static volatile boolean sPendingAiChatOpenWhiteboard = false;
    private static final List<String> sPendingAiChatImagesBase64 = new ArrayList<>();

    @Override
    public void load() {
        super.load();
        sActiveInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (sActiveInstance == this) {
            sActiveInstance = null;
        }
        super.handleOnDestroy();
    }

    public static boolean isValidPublicHttpsUrl(@Nullable String raw) {
        if (raw == null) return false;
        String trimmed = raw.trim().replaceAll("/+$", "");
        if (!trimmed.startsWith("https://")) return false;
        try {
            Uri uri = Uri.parse(trimmed);
            String host = uri.getHost();
            if (host == null || host.trim().isEmpty()) return false;
            String lower = host.trim().toLowerCase(java.util.Locale.US);
            if (
                lower.equals("localhost")
                    || lower.equals("127.0.0.1")
                    || lower.equals("0.0.0.0")
                    || lower.equals("10.0.2.2")
                    || lower.endsWith(".local")
            ) {
                return false;
            }
            return lower.contains(".");
        } catch (Throwable ignored) {
            return false;
        }
    }

    public static String getStoredApiBaseUrl(Context context) {
        if (context == null) return DEFAULT_API_BASE_URL;
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String saved = prefs.getString(PREF_API_BASE_URL, "");
            if (isValidPublicHttpsUrl(saved)) {
                return saved.trim().replaceAll("/+$", "");
            }
        } catch (Throwable ignored) {}
        return DEFAULT_API_BASE_URL;
    }

    public static void saveStoredApiBaseUrl(Context context, String url) {
        if (context == null || !isValidPublicHttpsUrl(url)) return;
        String trimmed = url.trim().replaceAll("/+$", "");
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(PREF_API_BASE_URL, trimmed).apply();
        } catch (Throwable ignored) {}
    }

    /**
     * Stores the RAM screenshot delivered by Android's VoiceInteractionSession.onHandleScreenshot().
     * Never writes anything to external storage or device gallery.
     * Also immediately pre-connects & warms up StudyQuiz AI the exact instant the Home button is held!
     */
    public static void deliverAssistLaunch(Context context, @Nullable Bitmap screenshot) {
        if (context != null) {
            HinataAssistActivity.prewarmServerStatic(context.getApplicationContext());
        }
        Bitmap safeCopy = null;
        if (screenshot != null && !screenshot.isRecycled()) {
            try {
                // Always copy to software ARGB_8888 because Android 10+ / Samsung One UI often
                // delivers Bitmap.Config.HARDWARE from onHandleScreenshot(), which cannot be
                // cropped or JPEG-compressed directly without throwing IllegalStateException.
                safeCopy = screenshot.copy(Bitmap.Config.ARGB_8888, false);
            } catch (Throwable ignored) {
                safeCopy = null;
            }
        }

        synchronized (ASSIST_LOCK) {
            recycleAssistBitmapLocked();
            sCachedAssistBitmap = safeCopy;
            sCachedAssistBitmapTs = safeCopy != null ? System.currentTimeMillis() : 0L;
            sPendingAssistPreviewBase64 = null;
            sPendingAssistLaunch = false;
        }
    }

    /**
     * Strictly clears and recycles any in-RAM screenshot bitmaps and temporary overlay session
     * whenever the user fully closes the overlay or dismisses the Hinata sticker.
     */
    public static void clearAssistMemory() {
        synchronized (ASSIST_LOCK) {
            recycleAssistBitmapLocked();
            sPendingAssistPreviewBase64 = null;
            sPendingAssistLaunch = false;
        }
        HinataAssistActivity.clearSessionState();
    }

    /**
     * Clears ONLY the cached assist screenshot without clearing the active chat session turns.
     * Called whenever the user minimizes or asks to "Select from Screen" again so the next
     * selection ALWAYS captures the live CURRENT screen instead of the initial screenshot.
     */
    public static void clearCachedAssistBitmapOnly() {
        synchronized (ASSIST_LOCK) {
            recycleAssistBitmapLocked();
        }
    }

    private static void recycleAssistBitmapLocked() {
        if (sCachedAssistBitmap != null && !sCachedAssistBitmap.isRecycled()) {
            try {
                sCachedAssistBitmap.recycle();
            } catch (Throwable ignored) {}
        }
        sCachedAssistBitmap = null;
        sCachedAssistBitmapTs = 0L;
    }

    /**
     * Stages typed prompt + up to 10 selected/attached images in RAM for the "ASK IN APP" button,
     * avoiding Android Binder 1MB Intent extra limits, and immediately notifies the WebView if live.
     */
    public static void stagePendingAiChatHandoff(@Nullable String prompt, @Nullable List<String> imagesBase64) {
        stagePendingAiChatHandoff(prompt, imagesBase64, false);
    }

    public static void stagePendingAiChatHandoff(
        @Nullable String prompt,
        @Nullable List<String> imagesBase64,
        boolean openWhiteboard
    ) {
        synchronized (ASSIST_LOCK) {
            sHasPendingAiChatHandoff = true;
            sPendingAiChatPrompt = prompt != null ? prompt.trim() : "";
            sPendingAiChatOpenWhiteboard = openWhiteboard;
            sPendingAiChatImagesBase64.clear();
            if (imagesBase64 != null) {
                for (String b64 : imagesBase64) {
                    if (b64 != null && !b64.isEmpty() && sPendingAiChatImagesBase64.size() < HinataAssistActivity.MAX_POPUP_IMAGES) {
                        sPendingAiChatImagesBase64.add(b64);
                    }
                }
            }
        }
    }

    private static JSObject buildPendingAiChatHandoffPayloadLocked(boolean clearAfterBuild) {
        JSObject res = new JSObject();
        res.put("hasHandoff", sHasPendingAiChatHandoff);
        res.put("prompt", sPendingAiChatPrompt != null ? sPendingAiChatPrompt : "");
        res.put("openWhiteboard", sPendingAiChatOpenWhiteboard);
        JSArray imgs = new JSArray();
        for (String b64 : sPendingAiChatImagesBase64) {
            if (b64 == null || b64.isEmpty()) continue;
            JSObject item = new JSObject();
            item.put("data", b64);
            item.put("mimeType", "image/jpeg");
            imgs.put(item);
        }
        res.put("images", imgs);
        if (clearAfterBuild) {
            sHasPendingAiChatHandoff = false;
            sPendingAiChatPrompt = "";
            sPendingAiChatOpenWhiteboard = false;
            sPendingAiChatImagesBase64.clear();
        }
        return res;
    }

    /**
     * Called from MainActivity.onCreate / onNewIntent when launched via "ASK IN APP"
     * or if a device routes ACTION_ASSIST directly to MainActivity instead of VoiceInteractionSession.
     */
    public static void handleAssistIntent(@Nullable Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        boolean isOpenAiChatAction =
            ACTION_OPEN_AI_CHAT.equals(action)
                || intent.getBooleanExtra(EXTRA_OPEN_AI_CHAT, false);
        if (isOpenAiChatAction) {
            HinataAssistantPlugin inst = sActiveInstance;
            if (inst != null) {
                JSObject payload = null;
                synchronized (ASSIST_LOCK) {
                    if (sHasPendingAiChatHandoff) {
                        payload = buildPendingAiChatHandoffPayloadLocked(true);
                    } else {
                        payload = new JSObject();
                        payload.put("hasHandoff", true);
                        payload.put("prompt", "");
                        payload.put("images", new JSArray());
                    }
                }
                try {
                    inst.notifyListeners("hinataOpenAiChat", payload, true);
                } catch (Throwable ignored) {}
            } else {
                // App cold-starting: ensure flag stays true so JS consumePendingAiChatHandoff() picks it up on mount
                synchronized (ASSIST_LOCK) {
                    sHasPendingAiChatHandoff = true;
                }
            }
            return;
        }

        boolean isAssistAction =
            Intent.ACTION_ASSIST.equals(action)
                || ACTION_HINATA_ASSIST.equals(action)
                || intent.getBooleanExtra(EXTRA_LAUNCHED_FROM_ASSIST, false);
        if (!isAssistAction) return;

        HinataAssistantPlugin inst = sActiveInstance;
        if (inst != null && inst.getContext() != null) {
            launchNativeAssistOverlay(inst.getContext(), HinataAssistActivity.MODE_ASSIST_FRESH);
        }
    }

    public static void launchNativeAssistOverlay(Context context, String mode) {
        if (context == null) return;
        try {
            Intent overlayIntent = new Intent(context, HinataAssistActivity.class);
            overlayIntent.setAction(ACTION_HINATA_ASSIST);
            overlayIntent.putExtra(HinataAssistActivity.EXTRA_OPEN_MODE, mode);
            overlayIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
                    | Intent.FLAG_ACTIVITY_NO_ANIMATION
            );
            context.startActivity(overlayIntent);
        } catch (Throwable ignored) {}
    }

    @Nullable
    public static Bitmap getFreshAssistBitmapCopy() {
        synchronized (ASSIST_LOCK) {
            if (sCachedAssistBitmap == null || sCachedAssistBitmap.isRecycled()) {
                return null;
            }
            if (System.currentTimeMillis() - sCachedAssistBitmapTs > ASSIST_SCREENSHOT_TTL_MS) {
                recycleAssistBitmapLocked();
                return null;
            }
            try {
                return sCachedAssistBitmap.copy(Bitmap.Config.ARGB_8888, false);
            } catch (Throwable ignored) {
                return null;
            }
        }
    }

    /**
     * Returns a copy of the fresh VoiceInteraction screenshot ONCE and immediately clears
     * the static cache so subsequent "Select from Screen" taps always capture the live current screen.
     */
    @Nullable
    public static Bitmap consumeFreshAssistBitmapCopy() {
        synchronized (ASSIST_LOCK) {
            if (sCachedAssistBitmap == null || sCachedAssistBitmap.isRecycled()) {
                return null;
            }
            if (System.currentTimeMillis() - sCachedAssistBitmapTs > ASSIST_SCREENSHOT_TTL_MS) {
                recycleAssistBitmapLocked();
                return null;
            }
            Bitmap copy = null;
            try {
                copy = sCachedAssistBitmap.copy(Bitmap.Config.ARGB_8888, false);
            } catch (Throwable ignored) {
                copy = null;
            }
            recycleAssistBitmapLocked();
            return copy;
        }
    }

    public static void emitOpenSheet(Context context, String source) {
        // Reopen the transparent native overlay activity directly over the current app (NEVER opaque MainActivity!)
        launchNativeAssistOverlay(context, HinataAssistActivity.MODE_RESUME_FROM_STICKER);
    }

    public static void emitScreenSelected(
        Context context,
        String imageBase64,
        String mimeType,
        String source
    ) {
        if (context == null) return;
        try {
            Intent overlayIntent = new Intent(context, HinataAssistActivity.class);
            overlayIntent.setAction(ACTION_HINATA_ASSIST);
            overlayIntent.putExtra(HinataAssistActivity.EXTRA_OPEN_MODE, HinataAssistActivity.MODE_CROPPED_IMAGE);
            overlayIntent.putExtra(HinataAssistActivity.EXTRA_CROPPED_BASE64, imageBase64);
            overlayIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
                    | Intent.FLAG_ACTIVITY_NO_ANIMATION
            );
            context.startActivity(overlayIntent);
        } catch (Throwable ignored) {}
    }

    public static void emitStickerClosed() {
        clearAssistMemory();
        HinataAssistantPlugin inst = sActiveInstance;
        if (inst != null) {
            inst.notifyListeners("hinataStickerClosed", new JSObject());
        }
    }

    private boolean isOverlayGranted() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        return Settings.canDrawOverlays(getContext());
    }

    private boolean isCameraGranted() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.CAMERA)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isMicrophoneGranted() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isNotificationGranted() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isDefaultAssistantSelected() {
        try {
            Context ctx = getContext();
            if (ctx == null) return false;
            ComponentName serviceComponent = new ComponentName(ctx, MyVoiceInteractionService.class);
            if (VoiceInteractionService.isActiveService(ctx, serviceComponent)) {
                return true;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                RoleManager roleManager = (RoleManager) ctx.getSystemService(Context.ROLE_SERVICE);
                if (roleManager != null && roleManager.isRoleHeld(RoleManager.ROLE_ASSISTANT)) {
                    return true;
                }
            }
            String pkg = ctx.getPackageName();
            String assistant = Settings.Secure.getString(ctx.getContentResolver(), "assistant");
            if (assistant != null && assistant.contains(pkg)) return true;
            String voiceSvc = Settings.Secure.getString(
                ctx.getContentResolver(),
                "voice_interaction_service"
            );
            return voiceSvc != null && voiceSvc.contains(pkg);
        } catch (Throwable ignored) {
            return false;
        }
    }

    private boolean isPermissionsSetupDone() {
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            return prefs.getBoolean(PREF_PERMISSIONS_SETUP_DONE, false);
        } catch (Throwable ignored) {
            return false;
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject res = new JSObject();
        res.put("hasOverlayPermission", isOverlayGranted());
        res.put("isDefaultAssistant", isDefaultAssistantSelected());
        res.put("isRunning", HinataAssistantService.isStickerVisible());
        res.put("hasScreenCapture", HinataAssistantService.hasActiveProjection());
        res.put("hasCameraPermission", isCameraGranted());
        res.put("hasMicrophonePermission", isMicrophoneGranted());
        res.put("hasNotificationPermission", isNotificationGranted());
        res.put("permissionsSetupDone", isPermissionsSetupDone());
        call.resolve(res);
    }

    @PluginMethod
    public void readClipboard(PluginCall call) {
        String text = "";
        try {
            Context ctx = getContext();
            if (ctx != null) {
                ClipboardManager clipboard =
                    (ClipboardManager) ctx.getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard != null && clipboard.hasPrimaryClip()) {
                    ClipData clip = clipboard.getPrimaryClip();
                    if (clip != null && clip.getItemCount() > 0) {
                        CharSequence seq = clip.getItemAt(0).coerceToText(ctx);
                        if (seq != null) {
                            text = seq.toString().trim();
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
            text = "";
        }
        call.resolve(new JSObject().put("text", text));
    }

    @PluginMethod
    public void requestAllRuntimePermissions(PluginCall call) {
        List<String> aliases = new ArrayList<>();
        if (!isCameraGranted()) aliases.add("camera");
        if (!isMicrophoneGranted()) aliases.add("microphone");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !isNotificationGranted()) {
            aliases.add("notifications");
        }
        if (aliases.isEmpty()) {
            JSObject res = new JSObject();
            res.put("camera", true);
            res.put("microphone", true);
            res.put("notifications", true);
            call.resolve(res);
            return;
        }
        requestPermissionForAliases(
            aliases.toArray(new String[0]),
            call,
            "onAllRuntimePermissionsResult"
        );
    }

    @PermissionCallback
    private void onAllRuntimePermissionsResult(PluginCall call) {
        if (call == null) return;
        JSObject res = new JSObject();
        res.put("camera", isCameraGranted());
        res.put("microphone", isMicrophoneGranted());
        res.put("notifications", isNotificationGranted());
        call.resolve(res);
    }

    @PluginMethod
    public void setApiBaseUrl(PluginCall call) {
        String url = call.getString("apiBaseUrl", "");
        saveStoredApiBaseUrl(getContext(), url);
        call.resolve(new JSObject().put("saved", true));
    }

    @PluginMethod
    public void markPermissionsSetupDone(PluginCall call) {
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putBoolean(PREF_PERMISSIONS_SETUP_DONE, true).apply();
        } catch (Throwable ignored) {}
        call.resolve(new JSObject().put("saved", true));
    }

    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        if (isOverlayGranted()) {
            call.resolve(new JSObject().put("granted", true));
            return;
        }
        try {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + getContext().getPackageName())
            );
            startActivityForResult(call, intent, "onOverlayPermissionResult");
        } catch (Exception e) {
            call.reject("Could not open Android overlay permission settings: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void onOverlayPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        call.resolve(new JSObject().put("granted", isOverlayGranted()));
    }

    @PluginMethod
    public void requestMicrophonePermission(PluginCall call) {
        if (isMicrophoneGranted()) {
            call.resolve(new JSObject().put("granted", true));
            return;
        }
        requestPermissionForAlias("microphone", call, "onMicrophonePermissionResult");
    }

    @PermissionCallback
    private void onMicrophonePermissionResult(PluginCall call) {
        if (call == null) return;
        call.resolve(new JSObject().put("granted", isMicrophoneGranted()));
    }

    @PluginMethod
    public void requestCameraPermission(PluginCall call) {
        if (isCameraGranted()) {
            call.resolve(new JSObject().put("granted", true));
            return;
        }
        requestPermissionForAlias("camera", call, "onCameraPermissionResult");
    }

    @PermissionCallback
    private void onCameraPermissionResult(PluginCall call) {
        if (call == null) return;
        call.resolve(new JSObject().put("granted", isCameraGranted()));
    }

    @PluginMethod
    public void openDefaultAssistantSettings(PluginCall call) {
        Context ctx = getContext();
        String[] actions = new String[] {
            Settings.ACTION_VOICE_INPUT_SETTINGS,
            "android.settings.MANAGE_DEFAULT_APPS_SETTINGS",
            Settings.ACTION_SETTINGS
        };
        for (String action : actions) {
            try {
                Intent intent = new Intent(action);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                call.resolve(new JSObject().put("opened", true));
                return;
            } catch (Exception ignored) {}
        }
        call.resolve(new JSObject().put("opened", false));
    }

    @PluginMethod
    public void startMinimizedSticker(PluginCall call) {
        if (!isOverlayGranted()) {
            call.reject("OVERLAY_PERMISSION_REQUIRED");
            return;
        }
        try {
            Intent svc = new Intent(getContext(), HinataAssistantService.class);
            svc.setAction(HinataAssistantService.ACTION_SHOW_STICKER);
            getContext().startService(svc);

            Activity act = getActivity();
            if (act != null) {
                act.moveTaskToBack(true);
            }
            call.resolve(new JSObject().put("started", true));
        } catch (Exception e) {
            call.reject("Could not start Hinata sticker overlay: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopSticker(PluginCall call) {
        try {
            Intent svc = new Intent(getContext(), HinataAssistantService.class);
            svc.setAction(HinataAssistantService.ACTION_STOP);
            getContext().startService(svc);
        } catch (Exception ignored) {
            try {
                getContext().stopService(new Intent(getContext(), HinataAssistantService.class));
            } catch (Exception ignored2) {}
        }
        clearAssistMemory();
        call.resolve(new JSObject().put("stopped", true));
    }

    @PluginMethod
    public void startScreenSelection(PluginCall call) {
        if (!isOverlayGranted()) {
            call.reject("OVERLAY_PERMISSION_REQUIRED");
            return;
        }
        // Always clear any stale cached initial screenshot so "Select from Screen" captures the CURRENT live screen
        clearCachedAssistBitmapOnly();
        if (HinataAssistantService.hasActiveProjection()) {
            try {
                Activity act = getActivity();
                if (act != null) act.moveTaskToBack(true);
                Intent svc = new Intent(getContext(), HinataAssistantService.class);
                svc.setAction(HinataAssistantService.ACTION_START_SELECT_LIVE);
                getContext().startService(svc);
                call.resolve(new JSObject().put("started", true).put("needsProjection", false));
                return;
            } catch (Exception e) {
                call.reject("Could not open live screen selector: " + e.getMessage());
                return;
            }
        }
        MediaProjectionManager mpm =
            (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (mpm == null) {
            call.reject("Screen capture service is unavailable on this device.");
            return;
        }
        try {
            Intent captureIntent = mpm.createScreenCaptureIntent();
            startActivityForResult(call, captureIntent, "onHinataScreenCaptureResult");
        } catch (Exception e) {
            call.reject("Could not open Android screen capture prompt: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void onHinataScreenCaptureResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.resolve(new JSObject().put("started", false).put("needsProjection", true));
            return;
        }
        try {
            Intent svc = new Intent(getContext(), HinataAssistantService.class);
            svc.setAction(HinataAssistantService.ACTION_START_PROJECTION_AND_SELECT);
            svc.putExtra(HinataAssistantService.EXTRA_RESULT_CODE, result.getResultCode());
            svc.putExtra(HinataAssistantService.EXTRA_RESULT_DATA, result.getData());
            ContextCompat.startForegroundService(getContext(), svc);
            Activity act = getActivity();
            if (act != null) act.moveTaskToBack(true);
            call.resolve(new JSObject().put("started", true).put("needsProjection", true));
        } catch (Exception e) {
            call.reject("Could not start Hinata screen capture: " + e.getMessage());
        }
    }

    @PluginMethod
    public void consumePendingAssistLaunch(PluginCall call) {
        boolean launched;
        String previewBase64;
        synchronized (ASSIST_LOCK) {
            launched = sPendingAssistLaunch;
            previewBase64 = sPendingAssistPreviewBase64;
            sPendingAssistLaunch = false;
            sPendingAssistPreviewBase64 = null;
        }
        JSObject res = new JSObject();
        res.put("launchedFromAssist", launched);
        res.put("hasScreenshot", previewBase64 != null && !previewBase64.isEmpty());
        if (previewBase64 != null && !previewBase64.isEmpty()) {
            res.put("imageBase64", previewBase64);
            res.put("mimeType", "image/jpeg");
        }
        call.resolve(res);
    }

    @PluginMethod
    public void requestInputFocus(PluginCall call) {
        Activity act = getActivity();
        if (act == null) {
            call.resolve(new JSObject().put("focused", false));
            return;
        }
        act.runOnUiThread(() -> {
            try {
                if (act.getWindow() != null) {
                    act.getWindow().clearFlags(
                        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                            | WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM
                    );
                    act.getWindow().setSoftInputMode(
                        WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
                            | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
                    );
                }
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null) {
                    webView.setFocusable(true);
                    webView.setFocusableInTouchMode(true);
                    webView.requestFocus();
                    webView.requestFocusFromTouch();
                    InputMethodManager imm =
                        (InputMethodManager) act.getSystemService(Context.INPUT_METHOD_SERVICE);
                    if (imm != null) {
                        imm.showSoftInput(webView, InputMethodManager.SHOW_IMPLICIT);
                    }
                }
                call.resolve(new JSObject().put("focused", true));
            } catch (Throwable ignored) {
                call.resolve(new JSObject().put("focused", false));
            }
        });
    }

    @PluginMethod
    public void consumePendingAiChatHandoff(PluginCall call) {
        JSObject res;
        synchronized (ASSIST_LOCK) {
            res = buildPendingAiChatHandoffPayloadLocked(true);
        }
        call.resolve(res);
    }

    @Nullable
    public static String encodeBitmapJpeg(@Nullable Bitmap bmp, int maxDimension, int quality) {
        if (bmp == null || bmp.isRecycled()) return null;
        Bitmap toEncode = bmp;
        boolean scaled = false;
        try {
            int w = bmp.getWidth();
            int h = bmp.getHeight();
            if (w <= 0 || h <= 0) return null;
            int longest = Math.max(w, h);
            if (longest > maxDimension) {
                float scale = (float) maxDimension / (float) longest;
                int nw = Math.max(1, Math.round(w * scale));
                int nh = Math.max(1, Math.round(h * scale));
                toEncode = Bitmap.createScaledBitmap(bmp, nw, nh, true);
                scaled = (toEncode != bmp);
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            toEncode.compress(Bitmap.CompressFormat.JPEG, quality, baos);
            return Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (scaled && toEncode != null && !toEncode.isRecycled()) {
                toEncode.recycle();
            }
        }
    }
}
