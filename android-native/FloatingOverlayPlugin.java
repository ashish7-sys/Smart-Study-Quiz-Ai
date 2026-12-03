package com.studyquiz.ai;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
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
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Capacitor Bridge Plugin exposing native Android cross-app Floating Ball + MediaProjection
 * screen capture to the StudyQuiz AI React web layer.
 */
@CapacitorPlugin(
    name = "FloatingOverlay",
    permissions = {
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class FloatingOverlayPlugin extends Plugin {
    private static final String ALERTS_CHANNEL_ID = "studyquiz_real_alerts_v1";
    private static final AtomicInteger ALERT_NOTIFICATION_SEQ = new AtomicInteger(52000);
    private static volatile FloatingOverlayPlugin sActiveInstance = null;
    private static volatile String sPendingAuthRedirectUrl = null;

    private int pendingIntervalSec = 5;
    private int pendingIdleTimeoutSec = 5;
    private float pendingIdleOpacity = 0.10f;
    private boolean pendingAutoDetectChanges = true;
    private boolean pendingAutoScanEnabled = false;
    private String pendingOrbSize = "md";
    private String pendingApiBaseUrl = "";
    private String pendingQuizId = "";
    private String pendingQuizTitle = "";
    private String pendingQuizSubject = "General";
    private int pendingQuestionsPerCapture = 4;
    private int pendingExtractedCount = 0;
    private String pendingExistingQuestionsJson = "";

    public static void handleAuthDeepLink(@Nullable Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data == null) return;
        if (!"com.studyquiz.ai".equalsIgnoreCase(data.getScheme())) return;
        if (!"google-auth".equalsIgnoreCase(data.getHost())) return;

        String urlStr = data.toString();
        sPendingAuthRedirectUrl = urlStr;
        FloatingOverlayPlugin inst = sActiveInstance;
        if (inst != null) {
            JSObject payload = new JSObject();
            payload.put("url", urlStr);
            inst.notifyListeners("googleAuthRedirect", payload);
        }
    }

    private final FloatingOverlayService.ServiceEventListener serviceListener =
        new FloatingOverlayService.ServiceEventListener() {
            @Override
            public void onFrameCaptured(
                String frameId,
                String base64Jpeg,
                boolean manual,
                long timestampMs,
                int capturedCount,
                int skippedCount
            ) {
                JSObject payload = new JSObject();
                payload.put("frameId", frameId);
                payload.put("base64", base64Jpeg);
                payload.put("mimeType", "image/jpeg");
                payload.put("manual", manual);
                payload.put("timestamp", timestampMs);
                payload.put("capturedCount", capturedCount);
                payload.put("skippedCount", skippedCount);
                notifyListeners("screenFrameCaptured", payload);
            }

            @Override
            public void onNativeQuizSynced(
                String quizJson,
                int addedCount,
                String frameId,
                int totalQuestions
            ) {
                JSObject payload = new JSObject();
                payload.put("quizJson", quizJson);
                payload.put("addedCount", addedCount);
                payload.put("frameId", frameId);
                payload.put("totalQuestions", totalQuestions);
                notifyListeners("nativeQuizSynced", payload);
            }

            @Override
            public void onStateChanged(
                boolean running,
                boolean autoScanEnabled,
                int capturedCount,
                int skippedCount,
                @Nullable String reason
            ) {
                JSObject payload = new JSObject();
                payload.put("running", running);
                payload.put("autoScanEnabled", autoScanEnabled);
                payload.put("capturedCount", capturedCount);
                payload.put("skippedCount", skippedCount);
                payload.put("reason", reason != null ? reason : "");
                notifyListeners("overlayStateChanged", payload);
            }

            @Override
            public void onNextQuizRequested(int previousExtractedCount) {
                JSObject payload = new JSObject();
                payload.put("previousExtractedCount", previousExtractedCount);
                payload.put("timestamp", System.currentTimeMillis());
                notifyListeners("nextQuizRequested", payload);
            }
        };

    @Override
    public void load() {
        super.load();
        sActiveInstance = this;
        FloatingOverlayService.setEventListener(serviceListener);
    }

    @Override
    protected void handleOnDestroy() {
        if (sActiveInstance == this) {
            sActiveInstance = null;
        }
        FloatingOverlayService.setEventListener(null);
        super.handleOnDestroy();
    }

    private boolean isOverlayGranted() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return true;
        }
        return Settings.canDrawOverlays(getContext());
    }

    private boolean isNotificationGranted() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return true;
        }
        return ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        JSObject res = new JSObject();
        res.put("overlayGranted", isOverlayGranted());
        res.put("notificationGranted", isNotificationGranted());
        res.put("running", FloatingOverlayService.isRunning());
        res.put("autoScanEnabled", FloatingOverlayService.isAutoScanEnabled());
        res.put("capturedCount", FloatingOverlayService.getCapturedCount());
        res.put("skippedCount", FloatingOverlayService.getSkippedCount());
        res.put("pendingCount", FloatingOverlayService.countPendingFrames(getContext()));
        call.resolve(res);
    }

    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        if (isOverlayGranted()) {
            JSObject res = new JSObject();
            res.put("overlayGranted", true);
            call.resolve(res);
            return;
        }
        try {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + getContext().getPackageName())
            );
            startActivityForResult(call, intent, "onOverlayPermissionResult");
        } catch (Exception e) {
            call.reject("Could not open Android Overlay permission settings: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void onOverlayPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject res = new JSObject();
        res.put("overlayGranted", isOverlayGranted());
        call.resolve(res);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (isNotificationGranted()) {
            JSObject res = new JSObject();
            res.put("granted", true);
            call.resolve(res);
            return;
        }
        requestPermissionForAlias("notifications", call, "onNotificationPermissionResult");
    }

    @PermissionCallback
    private void onNotificationPermissionResult(PluginCall call) {
        if (call == null) return;
        JSObject res = new JSObject();
        res.put("granted", isNotificationGranted());
        call.resolve(res);
    }

    @PluginMethod
    public void startOverlaySession(PluginCall call) {
        if (!isOverlayGranted()) {
            call.reject("OVERLAY_PERMISSION_REQUIRED");
            return;
        }

        pendingIntervalSec = call.getInt("intervalSec", 5);
        pendingIdleTimeoutSec = call.getInt("idleTimeoutSec", 5);
        Double opacityObj = call.getDouble("idleOpacity", 0.10);
        pendingIdleOpacity = opacityObj != null ? opacityObj.floatValue() : 0.10f;
        pendingAutoDetectChanges = Boolean.TRUE.equals(call.getBoolean("autoDetectChangesOnly", true));
        pendingAutoScanEnabled = Boolean.TRUE.equals(call.getBoolean("autoScanEnabled", false));
        String sizeVal = call.getString("orbSize", "md");
        pendingOrbSize = sizeVal != null ? sizeVal : "md";
        String apiVal = call.getString("apiBaseUrl", "");
        pendingApiBaseUrl = apiVal != null ? apiVal : "";
        String qidVal = call.getString("quizId", "");
        pendingQuizId = qidVal != null ? qidVal : "";
        String qtitleVal = call.getString("quizTitle", "");
        pendingQuizTitle = qtitleVal != null ? qtitleVal : "";
        String qsubjVal = call.getString("quizSubject", "General");
        pendingQuizSubject = qsubjVal != null ? qsubjVal : "General";
        pendingQuestionsPerCapture = call.getInt("questionsPerCapture", 4);
        pendingExtractedCount = call.getInt("extractedCount", 0);
        String existingVal = call.getString("existingQuestionsJson", "");
        pendingExistingQuestionsJson = existingVal != null ? existingVal : "";

        MediaProjectionManager mpm =
            (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (mpm == null) {
            call.reject("Screen capture service is unavailable on this Android device.");
            return;
        }

        try {
            Intent captureIntent = mpm.createScreenCaptureIntent();
            startActivityForResult(call, captureIntent, "onScreenCaptureResult");
        } catch (Exception e) {
            call.reject("Could not launch Android screen capture prompt: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void onScreenCaptureResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Screen capture permission was cancelled.");
            return;
        }

        FloatingOverlayService.setEventListener(serviceListener);

        Intent svcIntent = new Intent(getContext(), FloatingOverlayService.class);
        svcIntent.setAction(FloatingOverlayService.ACTION_START);
        svcIntent.putExtra(FloatingOverlayService.EXTRA_RESULT_CODE, result.getResultCode());
        svcIntent.putExtra(FloatingOverlayService.EXTRA_RESULT_DATA, result.getData());
        svcIntent.putExtra(FloatingOverlayService.EXTRA_INTERVAL_SEC, pendingIntervalSec);
        svcIntent.putExtra(FloatingOverlayService.EXTRA_IDLE_TIMEOUT_SEC, pendingIdleTimeoutSec);
        svcIntent.putExtra(FloatingOverlayService.EXTRA_IDLE_OPACITY, pendingIdleOpacity);
        svcIntent.putExtra(FloatingOverlayService.EXTRA_AUTO_DETECT_CHANGES, pendingAutoDetectChanges);
        svcIntent.putExtra(FloatingOverlayService.EXTRA_AUTO_SCAN_ENABLED, pendingAutoScanEnabled);
        svcIntent.putExtra(FloatingOverlayService.EXTRA_ORB_SIZE, pendingOrbSize);
        if (!pendingApiBaseUrl.isEmpty()) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_API_BASE_URL, pendingApiBaseUrl);
        }
        if (!pendingQuizId.isEmpty()) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_QUIZ_ID, pendingQuizId);
        }
        if (!pendingQuizTitle.isEmpty()) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_QUIZ_TITLE, pendingQuizTitle);
        }
        if (!pendingQuizSubject.isEmpty()) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_QUIZ_SUBJECT, pendingQuizSubject);
        }
        svcIntent.putExtra(FloatingOverlayService.EXTRA_QUESTIONS_PER_CAPTURE, pendingQuestionsPerCapture);
        svcIntent.putExtra(FloatingOverlayService.EXTRA_EXTRACTED_COUNT, pendingExtractedCount);
        if (!pendingExistingQuestionsJson.isEmpty()) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_EXISTING_QUESTIONS_JSON, pendingExistingQuestionsJson);
        }

        try {
            ContextCompat.startForegroundService(getContext(), svcIntent);
            JSObject res = new JSObject();
            res.put("started", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Failed to start Floating Overlay Service: " + e.getMessage());
        }
    }

    private boolean safeDispatchToRunningService(Intent svcIntent) {
        if (!FloatingOverlayService.isRunning()) {
            return false;
        }
        try {
            getContext().startService(svcIntent);
            return true;
        } catch (IllegalStateException | SecurityException ignored) {
            try {
                ContextCompat.startForegroundService(getContext(), svcIntent);
                return true;
            } catch (Exception ignored2) {
                return false;
            }
        } catch (Exception ignored) {
            return false;
        }
    }

    @PluginMethod
    public void stopOverlaySession(PluginCall call) {
        try {
            Intent svcIntent = new Intent(getContext(), FloatingOverlayService.class);
            svcIntent.setAction(FloatingOverlayService.ACTION_STOP);
            getContext().startService(svcIntent);
        } catch (Exception ignored) {
            try {
                getContext().stopService(new Intent(getContext(), FloatingOverlayService.class));
            } catch (Exception ignored2) {}
        }
        JSObject res = new JSObject();
        res.put("stopped", true);
        call.resolve(res);
    }

    @PluginMethod
    public void captureNow(PluginCall call) {
        if (!FloatingOverlayService.isRunning()) {
            call.reject("Floating Ball is not currently active.");
            return;
        }
        Intent svcIntent = new Intent(getContext(), FloatingOverlayService.class);
        svcIntent.setAction(FloatingOverlayService.ACTION_CAPTURE_NOW);
        boolean sent = safeDispatchToRunningService(svcIntent);
        if (!sent) {
            call.reject("Could not reach active Floating Overlay Service.");
            return;
        }
        JSObject res = new JSObject();
        res.put("triggered", true);
        call.resolve(res);
    }

    @PluginMethod
    public void setAutoScan(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        if (FloatingOverlayService.isRunning()) {
            Intent svcIntent = new Intent(getContext(), FloatingOverlayService.class);
            svcIntent.setAction(FloatingOverlayService.ACTION_SET_AUTOSCAN);
            svcIntent.putExtra(FloatingOverlayService.EXTRA_AUTO_SCAN_ENABLED, enabled);
            safeDispatchToRunningService(svcIntent);
        }
        JSObject res = new JSObject();
        res.put("autoScanEnabled", enabled);
        call.resolve(res);
    }

    @PluginMethod
    public void nextQuiz(PluginCall call) {
        if (FloatingOverlayService.isRunning()) {
            Intent svcIntent = new Intent(getContext(), FloatingOverlayService.class);
            svcIntent.setAction(FloatingOverlayService.ACTION_NEXT_QUIZ);
            safeDispatchToRunningService(svcIntent);
        }
        call.resolve(new JSObject().put("triggered", true));
    }

    @PluginMethod
    public void updateStatus(PluginCall call) {
        if (!FloatingOverlayService.isRunning()) {
            call.resolve(new JSObject().put("updated", false));
            return;
        }
        Intent svcIntent = new Intent(getContext(), FloatingOverlayService.class);
        svcIntent.setAction(FloatingOverlayService.ACTION_UPDATE_STATUS);
        Integer extracted = call.getInt("extractedCount");
        if (extracted != null) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_EXTRACTED_COUNT, extracted);
        }
        String statusText = call.getString("statusText");
        if (statusText != null) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_STATUS_TEXT, statusText);
        }
        String apiBaseUrl = call.getString("apiBaseUrl");
        if (apiBaseUrl != null && !apiBaseUrl.isEmpty()) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_API_BASE_URL, apiBaseUrl);
        }
        String quizId = call.getString("quizId");
        if (quizId != null && !quizId.isEmpty()) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_QUIZ_ID, quizId);
        }
        String quizTitle = call.getString("quizTitle");
        if (quizTitle != null && !quizTitle.isEmpty()) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_QUIZ_TITLE, quizTitle);
        }
        String quizSubject = call.getString("quizSubject");
        if (quizSubject != null && !quizSubject.isEmpty()) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_QUIZ_SUBJECT, quizSubject);
        }
        Integer qPerCapture = call.getInt("questionsPerCapture");
        if (qPerCapture != null) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_QUESTIONS_PER_CAPTURE, qPerCapture);
        }
        String existingJson = call.getString("existingQuestionsJson");
        if (existingJson != null) {
            svcIntent.putExtra(FloatingOverlayService.EXTRA_EXISTING_QUESTIONS_JSON, existingJson);
        }
        boolean sent = safeDispatchToRunningService(svcIntent);
        call.resolve(new JSObject().put("updated", sent));
    }

    @PluginMethod
    public void minimizeApp(PluginCall call) {
        try {
            Activity act = getActivity();
            if (act != null) {
                act.moveTaskToBack(true);
            }
            call.resolve(new JSObject().put("minimized", true));
        } catch (Exception e) {
            call.reject("Could not minimize app: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getPendingFrames(PluginCall call) {
        List<FloatingOverlayService.PendingFrameRecord> records =
            FloatingOverlayService.readPendingFrames(getContext());
        JSArray arr = new JSArray();
        for (FloatingOverlayService.PendingFrameRecord rec : records) {
            JSObject item = new JSObject();
            item.put("frameId", rec.frameId);
            item.put("base64", rec.base64);
            item.put("mimeType", "image/jpeg");
            item.put("manual", rec.manual);
            item.put("timestamp", rec.timestampMs);
            arr.put(item);
        }
        JSObject res = new JSObject();
        res.put("frames", arr);
        call.resolve(res);
    }

    @PluginMethod
    public void ackFrame(PluginCall call) {
        String frameId = call.getString("frameId");
        if (frameId != null && !frameId.isEmpty()) {
            FloatingOverlayService.deletePendingFrame(getContext(), frameId);
        }
        call.resolve(new JSObject().put("acked", true));
    }

    @PluginMethod
    public void clearPendingFrames(PluginCall call) {
        FloatingOverlayService.clearAllPendingFrames(getContext());
        call.resolve(new JSObject().put("cleared", true));
    }

    @PluginMethod
    public void consumeSyncedQuizzes(PluginCall call) {
        List<String> synced = FloatingOverlayService.consumeSyncedQuizzes(getContext());
        JSArray arr = new JSArray();
        for (String json : synced) {
            arr.put(json);
        }
        JSObject res = new JSObject();
        res.put("quizzes", arr);
        call.resolve(res);
    }

    @PluginMethod
    public void openGoogleAuthInBrowser(PluginCall call) {
        String url = call.getString("url", "").trim();
        if (url.isEmpty() || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("Invalid Google Auth URL.");
            return;
        }
        try {
            sPendingAuthRedirectUrl = null;
            Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(browserIntent);
            call.resolve(new JSObject().put("opened", true));
        } catch (Exception e) {
            call.reject("Could not open system browser for Google Sign-In: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getPendingAuthRedirect(PluginCall call) {
        String pending = sPendingAuthRedirectUrl;
        sPendingAuthRedirectUrl = null;
        JSObject res = new JSObject();
        res.put("url", pending != null ? pending : "");
        call.resolve(res);
    }

    @PluginMethod
    public void showLocalNotification(PluginCall call) {
        String title = call.getString("title", "").trim();
        String body = call.getString("body", "").trim();
        if (title.isEmpty() && body.isEmpty()) {
            call.resolve(new JSObject().put("shown", false));
            return;
        }
        if (!isNotificationGranted()) {
            call.resolve(new JSObject().put("shown", false).put("reason", "permission_denied"));
            return;
        }

        try {
            Context ctx = getContext();
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) {
                call.resolve(new JSObject().put("shown", false));
                return;
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel channel = new NotificationChannel(
                    ALERTS_CHANNEL_ID,
                    "StudyQuiz AI Alerts",
                    NotificationManager.IMPORTANCE_DEFAULT
                );
                channel.setDescription("Real alerts for saved quizzes, app updates, shared quizzes & daily revision.");
                nm.createNotificationChannel(channel);
            }

            Intent openIntent = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
            if (openIntent == null) {
                openIntent = new Intent(ctx, MainActivity.class);
            }
            openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            int notifId = call.getInt("id", ALERT_NOTIFICATION_SEQ.incrementAndGet());
            PendingIntent contentPi = PendingIntent.getActivity(ctx, notifId, openIntent, piFlags);

            NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, ALERTS_CHANNEL_ID)
                .setSmallIcon(ctx.getApplicationInfo().icon != 0 ? ctx.getApplicationInfo().icon : android.R.drawable.ic_dialog_info)
                .setContentTitle(title.isEmpty() ? "StudyQuiz AI" : title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setAutoCancel(true)
                .setContentIntent(contentPi);

            nm.notify(notifId, builder.build());
            call.resolve(new JSObject().put("shown", true).put("id", notifId));
        } catch (Exception e) {
            call.resolve(new JSObject().put("shown", false).put("error", e.getMessage()));
        }
    }
}
