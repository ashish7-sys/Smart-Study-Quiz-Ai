package com.studyquiz.ai;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.SweepGradient;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.net.Uri;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Random;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native Android ForegroundService providing a 100% AUTOMATIC Continuous Background Scanning
 * Floating AI Orb (WindowManager.TYPE_APPLICATION_OVERLAY) + MediaProjection over YouTube,
 * PW, Unacademy, Chrome, PDFs, or any study app.
 *
 * Strict Orb Controls:
 *  - Runs hands-free automatic frame capture + pixel-difference check every intervalSec (default 6s, min 5s).
 *  - Single Tap on Orb: PAUSE / RESUME automatic scanning (stops/starts rotating neon ring). Never manual screenshot.
 *  - Long Press on Orb: Opens StudyQuiz AI directly to the live quiz.
 *  - Idle Transparency: Fades smoothly from 100% to 10% after idleTimeoutSec without touch; wakes on touch.
 *  - Drag to Bottom Dismiss Zone: Stops MediaProjection, closes session cleanly, removes orb.
 */
public class FloatingOverlayService extends Service {
    private static final String TAG = "StudyQuizFloating";

    public static final String ACTION_START = "com.studyquiz.ai.action.START_FLOATING_OVERLAY";
    public static final String ACTION_STOP = "com.studyquiz.ai.action.STOP_FLOATING_OVERLAY";
    public static final String ACTION_CAPTURE_NOW = "com.studyquiz.ai.action.CAPTURE_NOW";
    public static final String ACTION_SET_AUTOSCAN = "com.studyquiz.ai.action.SET_AUTOSCAN";
    public static final String ACTION_TOGGLE_PAUSE = "com.studyquiz.ai.action.TOGGLE_PAUSE";
    public static final String ACTION_NEXT_QUIZ = "com.studyquiz.ai.action.NEXT_QUIZ";
    public static final String ACTION_UPDATE_STATUS = "com.studyquiz.ai.action.UPDATE_STATUS";

    public static final String EXTRA_RESULT_CODE = "result_code";
    public static final String EXTRA_RESULT_DATA = "result_data";
    public static final String EXTRA_INTERVAL_SEC = "interval_sec";
    public static final String EXTRA_IDLE_TIMEOUT_SEC = "idle_timeout_sec";
    public static final String EXTRA_IDLE_OPACITY = "idle_opacity";
    public static final String EXTRA_AUTO_DETECT_CHANGES = "auto_detect_changes";
    public static final String EXTRA_AUTO_SCAN_ENABLED = "auto_scan_enabled";
    public static final String EXTRA_ORB_SIZE = "orb_size";
    public static final String EXTRA_EXTRACTED_COUNT = "extracted_count";
    public static final String EXTRA_STATUS_TEXT = "status_text";
    public static final String EXTRA_API_BASE_URL = "api_base_url";
    public static final String EXTRA_QUIZ_ID = "quiz_id";
    public static final String EXTRA_QUIZ_TITLE = "quiz_title";
    public static final String EXTRA_QUIZ_SUBJECT = "quiz_subject";
    public static final String EXTRA_QUESTIONS_PER_CAPTURE = "questions_per_capture";
    public static final String EXTRA_EXISTING_QUESTIONS_JSON = "existing_questions_json";

    private static final String CHANNEL_ID = "studyquiz_floating_capture_v1";
    private static final int NOTIFICATION_ID = 49021;
    private static final String PENDING_DIR_NAME = "sq_captured_frames";
    private static final String SYNCED_QUIZ_DIR_NAME = "sq_native_synced_quizzes";
    private static final int MAX_PENDING_FRAMES = 8;
    private static final int MAX_QUIZ_QUESTIONS = 200;
    private static final long FIRST_TIME_AUTO_START_DELAY_MS = 60_000L;
    private static final long ACTION_MENU_AUTO_DISMISS_MS = 6_000L;

    public interface ServiceEventListener {
        void onFrameCaptured(
            String frameId,
            String base64Jpeg,
            boolean manual,
            long timestampMs,
            int capturedCount,
            int skippedCount
        );

        void onNativeQuizSynced(
            String quizJson,
            int addedCount,
            String frameId,
            int totalQuestions
        );

        void onStateChanged(
            boolean running,
            boolean autoScanEnabled,
            int capturedCount,
            int skippedCount,
            @Nullable String reason
        );

        void onNextQuizRequested(int previousExtractedCount);
    }

    private static volatile boolean sRunning = false;
    private static volatile boolean sAutoScanEnabled = false;
    private static volatile int sCapturedCount = 0;
    private static volatile int sSkippedCount = 0;
    private static volatile int sExtractedQuestionsCount = 0;
    private static volatile ServiceEventListener sListener = null;

    public static void setEventListener(@Nullable ServiceEventListener listener) {
        sListener = listener;
    }

    public static boolean isRunning() {
        return sRunning;
    }

    public static boolean isAutoScanEnabled() {
        return sAutoScanEnabled;
    }

    public static int getCapturedCount() {
        return sCapturedCount;
    }

    public static int getSkippedCount() {
        return sSkippedCount;
    }

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private ExecutorService ioExecutor;
    private ExecutorService extractionExecutor;
    private HandlerThread imageThread;
    private Handler imageHandler;

    private final Object sessionLock = new Object();
    private String apiBaseUrl = "";
    private String activeQuizId = "";
    private String activeQuizTitle = "Live Screen Study";
    private String activeQuizSubject = "General";
    private int questionsPerCapture = 4;
    private final List<String> sessionExistingQuestions = new ArrayList<>();

    private WindowManager windowManager;
    private MediaProjection mediaProjection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;

    private FloatingOrbView orbView;
    private WindowManager.LayoutParams orbParams;

    private View trashZoneView;
    private TextView trashZoneLabel;
    private WindowManager.LayoutParams trashParams;

    private View actionMenuView;
    private WindowManager.LayoutParams actionMenuParams;

    private final Object frameLock = new Object();
    private Bitmap latestScreenBitmap;
    private long lastImageCopyMs = 0L;
    private byte[] lastSentSignature = null;

    private int screenWidth = 1080;
    private int screenHeight = 1920;
    private int captureWidth = 720;
    private int captureHeight = 1280;
    private int screenDensityDpi = DisplayMetrics.DENSITY_DEFAULT;

    private int intervalSec = 5;
    private int idleTimeoutSec = 5;
    private float idleOpacity = 0.10f;
    private boolean autoDetectChangesOnly = true;
    private String orbSize = "md";

    private boolean isDragging = false;
    private boolean inDismissZone = false;
    private boolean isOrbIdleFaded = false;
    // First-time-only 1-minute auto-start safety net (never re-fires after user manually pauses)
    private boolean hasEverStartedRecording = false;

    private final Runnable firstTimeAutoStartRunnable = new Runnable() {
        @Override
        public void run() {
            if (sRunning && !sAutoScanEnabled && !hasEverStartedRecording) {
                hasEverStartedRecording = true;
                applyAutoScanState(true);
            }
        }
    };

    private final Runnable actionMenuAutoDismissRunnable = new Runnable() {
        @Override
        public void run() {
            hideActionMenu();
            scheduleIdleFade();
        }
    };

    private final Runnable idleFadeRunnable = new Runnable() {
        @Override
        public void run() {
            if (orbView != null && !isDragging && actionMenuView == null) {
                isOrbIdleFaded = true;
                orbView.animate().alpha(idleOpacity).setDuration(380).start();
            }
        }
    };

    private final Runnable autoScanRunnable = new Runnable() {
        @Override
        public void run() {
            if (!sRunning) return;
            if (sAutoScanEnabled) {
                captureChangedFrameAutomatically();
            }
            mainHandler.postDelayed(this, Math.max(5, intervalSec) * 1000L);
        }
    };

    private final Random hinataBlinkRandom = new Random();
    private final Runnable hinataBlinkEndRunnable = new Runnable() {
        @Override
        public void run() {
            if (orbView != null) {
                orbView.setBlinking(false);
            }
            if (!sRunning || sAutoScanEnabled) return;
            // ~22% chance of a natural gentle double-blink
            if (hinataBlinkRandom.nextInt(100) < 22) {
                mainHandler.postDelayed(hinataDoubleBlinkRunnable, 150L);
            } else {
                scheduleNextHinataBlink();
            }
        }
    };

    private final Runnable hinataDoubleBlinkEndRunnable = new Runnable() {
        @Override
        public void run() {
            if (orbView != null) {
                orbView.setBlinking(false);
            }
            if (sRunning && !sAutoScanEnabled) {
                scheduleNextHinataBlink();
            }
        }
    };

    private final Runnable hinataDoubleBlinkRunnable = new Runnable() {
        @Override
        public void run() {
            if (!sRunning || sAutoScanEnabled || orbView == null) return;
            orbView.setBlinking(true);
            mainHandler.postDelayed(hinataDoubleBlinkEndRunnable, 135L);
        }
    };

    private final Runnable hinataBlinkStartRunnable = new Runnable() {
        @Override
        public void run() {
            if (!sRunning || sAutoScanEnabled || orbView == null) return;
            if (!isOrbIdleFaded) {
                orbView.setBlinking(true);
                mainHandler.postDelayed(hinataBlinkEndRunnable, 155L);
            } else {
                scheduleNextHinataBlink();
            }
        }
    };

    private void scheduleNextHinataBlink() {
        cancelHinataBlink();
        if (!sRunning || sAutoScanEnabled) return;
        long delayMs = 3100L + hinataBlinkRandom.nextInt(2600);
        mainHandler.postDelayed(hinataBlinkStartRunnable, delayMs);
    }

    private void cancelHinataBlink() {
        mainHandler.removeCallbacks(hinataBlinkStartRunnable);
        mainHandler.removeCallbacks(hinataBlinkEndRunnable);
        mainHandler.removeCallbacks(hinataDoubleBlinkRunnable);
        mainHandler.removeCallbacks(hinataDoubleBlinkEndRunnable);
        if (orbView != null) {
            orbView.setBlinking(false);
        }
    }

    private final Runnable ringAnimRunnable = new Runnable() {
        @Override
        public void run() {
            if (!sRunning || orbView == null) return;
            if (sAutoScanEnabled) {
                orbView.advanceRingAngle();
                mainHandler.postDelayed(this, 36L);
            }
        }
    };

    private final MediaProjection.Callback projectionCallback = new MediaProjection.Callback() {
        @Override
        public void onStop() {
            Log.i(TAG, "MediaProjection stopped by system/user");
            mainHandler.post(() -> stopSessionInternal("projection_stopped"));
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        ioExecutor = Executors.newSingleThreadExecutor();
        extractionExecutor = Executors.newSingleThreadExecutor();
        imageThread = new HandlerThread("StudyQuizImageCapture");
        imageThread.start();
        imageHandler = new Handler(imageThread.getLooper());
        createNotificationChannel();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopSessionInternal("user_stopped");
            return START_NOT_STICKY;
        }

        if (ACTION_TOGGLE_PAUSE.equals(action)) {
            if (sRunning) {
                toggleAutoScanPaused();
            }
            return START_STICKY;
        }

        if (ACTION_NEXT_QUIZ.equals(action)) {
            if (sRunning) {
                triggerNextQuizFromOverlay();
            }
            return START_STICKY;
        }

        if (ACTION_SET_AUTOSCAN.equals(action)) {
            if (sRunning) {
                boolean next = intent.getBooleanExtra(EXTRA_AUTO_SCAN_ENABLED, true);
                applyAutoScanState(next);
            }
            return START_STICKY;
        }

        if (ACTION_CAPTURE_NOW.equals(action)) {
            // Kept for backward compatibility; uses automatic change-aware flow
            if (sRunning && sAutoScanEnabled) {
                captureChangedFrameAutomatically();
            }
            return START_STICKY;
        }

        if (ACTION_UPDATE_STATUS.equals(action)) {
            applySessionExtras(intent);
            if (intent.hasExtra(EXTRA_EXTRACTED_COUNT)) {
                int nextCount = intent.getIntExtra(EXTRA_EXTRACTED_COUNT, sExtractedQuestionsCount);
                boolean increased = nextCount > sExtractedQuestionsCount;
                updateOrbQuestionBadge(nextCount, increased);
            }
            updateNotification();
            return START_STICKY;
        }

        // ACTION_START: Must immediately call startForeground() BEFORE MediaProjection on Android 14+
        startForegroundCompat(buildNotification());

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            Log.e(TAG, "SYSTEM_ALERT_WINDOW permission not granted");
            stopSessionInternal("overlay_permission_missing");
            return START_NOT_STICKY;
        }

        int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED);
        Intent resultData = getParcelableIntentExtra(intent, EXTRA_RESULT_DATA);
        if (resultCode != Activity.RESULT_OK || resultData == null) {
            Log.e(TAG, "Missing valid MediaProjection resultCode/resultData");
            stopSessionInternal("projection_permission_missing");
            return START_NOT_STICKY;
        }

        intervalSec = Math.max(5, intent.getIntExtra(EXTRA_INTERVAL_SEC, 5));
        idleTimeoutSec = Math.max(2, intent.getIntExtra(EXTRA_IDLE_TIMEOUT_SEC, 5));
        idleOpacity = Math.max(0.10f, Math.min(0.85f, intent.getFloatExtra(EXTRA_IDLE_OPACITY, 0.10f)));
        autoDetectChangesOnly = intent.getBooleanExtra(EXTRA_AUTO_DETECT_CHANGES, true);
        // Default to PAUSED on launch; user can tap orb to start, or it auto-starts ONCE after 1 minute
        sAutoScanEnabled = intent.getBooleanExtra(EXTRA_AUTO_SCAN_ENABLED, false);
        hasEverStartedRecording = sAutoScanEnabled;
        String requestedSize = intent.getStringExtra(EXTRA_ORB_SIZE);
        if (requestedSize != null && !requestedSize.isEmpty()) {
            orbSize = requestedSize;
        }
        applySessionExtras(intent);

        sCapturedCount = 0;
        sSkippedCount = 0;
        sExtractedQuestionsCount = intent.getIntExtra(EXTRA_EXTRACTED_COUNT, 0);
        lastSentSignature = null;

        try {
            cleanupProjection();
            MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
            if (mpm == null) {
                stopSessionInternal("media_projection_unavailable");
                return START_NOT_STICKY;
            }

            mediaProjection = mpm.getMediaProjection(resultCode, resultData);
            if (mediaProjection == null) {
                stopSessionInternal("media_projection_null");
                return START_NOT_STICKY;
            }

            // Mandatory on Android 14+: register callback BEFORE createVirtualDisplay()
            mediaProjection.registerCallback(projectionCallback, mainHandler);

            refreshDisplayMetrics();
            setupVirtualDisplay();
            setupOverlayViews();

            sRunning = true;
            updateNotification();
            notifyState("started");
            scheduleIdleFade();

            mainHandler.removeCallbacks(firstTimeAutoStartRunnable);
            mainHandler.removeCallbacks(ringAnimRunnable);
            mainHandler.removeCallbacks(autoScanRunnable);
            if (sAutoScanEnabled) {
                cancelHinataBlink();
                mainHandler.post(ringAnimRunnable);
                mainHandler.postDelayed(autoScanRunnable, 2500L);
            } else {
                // First-time-only 1-minute auto-start safety net if user forgets to tap Play
                mainHandler.postDelayed(firstTimeAutoStartRunnable, FIRST_TIME_AUTO_START_DELAY_MS);
                scheduleNextHinataBlink();
            }
        } catch (Throwable t) {
            Log.e(TAG, "Failed to start FloatingOverlayService", t);
            stopSessionInternal("start_error:" + t.getMessage());
            return START_NOT_STICKY;
        }

        return START_STICKY;
    }

    private void toggleAutoScanPaused() {
        applyAutoScanState(!sAutoScanEnabled);
    }

    private void applyAutoScanState(boolean enabled) {
        hideActionMenu();
        sAutoScanEnabled = enabled;
        mainHandler.removeCallbacks(ringAnimRunnable);
        if (orbView != null) {
            orbView.setScanningActive(enabled);
        }
        if (enabled) {
            // Once recording has started at least once, NEVER fire the first-time 1-minute timer again
            hasEverStartedRecording = true;
            mainHandler.removeCallbacks(firstTimeAutoStartRunnable);
            cancelHinataBlink();
            mainHandler.post(ringAnimRunnable);
            mainHandler.removeCallbacks(autoScanRunnable);
            mainHandler.postDelayed(autoScanRunnable, 1500L);
        } else {
            mainHandler.removeCallbacks(autoScanRunnable);
            scheduleNextHinataBlink();
        }
        updateNotification();
        notifyState(enabled ? "resumed" : "paused");
    }

    private void applySessionExtras(Intent intent) {
        synchronized (sessionLock) {
            String base = intent.getStringExtra(EXTRA_API_BASE_URL);
            if (base != null && !base.trim().isEmpty()) {
                apiBaseUrl = base.trim().replaceAll("/+$", "");
            }
            String qid = intent.getStringExtra(EXTRA_QUIZ_ID);
            if (qid != null && !qid.trim().isEmpty()) {
                if (!qid.trim().equals(activeQuizId)) {
                    activeQuizId = qid.trim();
                    sessionExistingQuestions.clear();
                }
            }
            String qtitle = intent.getStringExtra(EXTRA_QUIZ_TITLE);
            if (qtitle != null && !qtitle.trim().isEmpty()) {
                activeQuizTitle = qtitle.trim();
            }
            String qsubj = intent.getStringExtra(EXTRA_QUIZ_SUBJECT);
            if (qsubj != null && !qsubj.trim().isEmpty()) {
                activeQuizSubject = qsubj.trim();
            }
            if (intent.hasExtra(EXTRA_QUESTIONS_PER_CAPTURE)) {
                questionsPerCapture = Math.max(1, Math.min(6, intent.getIntExtra(EXTRA_QUESTIONS_PER_CAPTURE, 4)));
            }
            String existingJson = intent.getStringExtra(EXTRA_EXISTING_QUESTIONS_JSON);
            if (existingJson != null && !existingJson.trim().isEmpty()) {
                try {
                    JSONArray arr = new JSONArray(existingJson);
                    sessionExistingQuestions.clear();
                    for (int i = 0; i < arr.length() && i < MAX_QUIZ_QUESTIONS; i++) {
                        String s = arr.optString(i, "").trim();
                        if (!s.isEmpty()) {
                            sessionExistingQuestions.add(s);
                        }
                    }
                } catch (Exception ignored) {}
            }
        }
    }

    private void triggerNextQuizFromOverlay() {
        hideActionMenu();
        int previousCount = sExtractedQuestionsCount;
        sExtractedQuestionsCount = 0;
        lastSentSignature = null;
        synchronized (sessionLock) {
            String timeLabel = new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date());
            activeQuizId = "quiz-live-" + Long.toString(System.currentTimeMillis(), 36);
            activeQuizTitle = "Live Screen Study · " + timeLabel;
            activeQuizSubject = "General";
            sessionExistingQuestions.clear();
        }
        if (orbView != null) {
            orbView.setBadgeCount(0);
            triggerGentleSavedPulse();
        }
        updateNotification();
        ServiceEventListener listener = sListener;
        if (listener != null) {
            listener.onNextQuizRequested(previousCount);
        }
    }

    private void updateOrbQuestionBadge(int totalQuestionsInQuiz, boolean pulseGreen) {
        sExtractedQuestionsCount = Math.max(0, totalQuestionsInQuiz);
        mainHandler.post(() -> {
            if (orbView != null) {
                orbView.setBadgeCount(sExtractedQuestionsCount);
                if (pulseGreen) {
                    triggerGentleSavedPulse();
                }
            }
        });
    }

    private void triggerGentleSavedPulse() {
        if (orbView == null) return;
        orbView.setSavedPulse(true);
        mainHandler.postDelayed(() -> {
            if (orbView != null) {
                orbView.setSavedPulse(false);
            }
        }, 700L);
    }

    @SuppressWarnings("deprecation")
    @Nullable
    private Intent getParcelableIntentExtra(Intent source, String key) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return source.getParcelableExtra(key, Intent.class);
        }
        return source.getParcelableExtra(key);
    }

    private void startForegroundCompat(Notification notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            );
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (!sRunning) return;
        refreshDisplayMetrics();
        recreateImageReaderForRotation();
        clampOrbInsideScreen();
    }

    private void refreshDisplayMetrics() {
        DisplayMetrics metrics = getResources().getDisplayMetrics();
        screenWidth = Math.max(320, metrics.widthPixels);
        screenHeight = Math.max(320, metrics.heightPixels);
        screenDensityDpi = metrics.densityDpi > 0 ? metrics.densityDpi : DisplayMetrics.DENSITY_DEFAULT;

        int maxLongSide = 1080;
        int longSide = Math.max(screenWidth, screenHeight);
        float scale = longSide > maxLongSide ? ((float) maxLongSide / (float) longSide) : 1.0f;
        captureWidth = Math.max(240, Math.round(screenWidth * scale));
        captureHeight = Math.max(240, Math.round(screenHeight * scale));
        captureWidth = (captureWidth / 2) * 2;
        captureHeight = (captureHeight / 2) * 2;
    }

    @SuppressLint("WrongConstant")
    private void setupVirtualDisplay() {
        if (mediaProjection == null) return;
        imageReader = ImageReader.newInstance(captureWidth, captureHeight, PixelFormat.RGBA_8888, 2);
        imageReader.setOnImageAvailableListener(reader -> {
            Image image = null;
            try {
                image = reader.acquireLatestImage();
                if (image == null) return;

                long now = System.currentTimeMillis();
                if (now - lastImageCopyMs < 900L && latestScreenBitmap != null) {
                    return;
                }
                lastImageCopyMs = now;

                Bitmap copied = imageToBitmap(image);
                if (copied != null) {
                    synchronized (frameLock) {
                        if (latestScreenBitmap != null && !latestScreenBitmap.isRecycled()) {
                            latestScreenBitmap.recycle();
                        }
                        latestScreenBitmap = copied;
                    }
                }
            } catch (Throwable t) {
                Log.w(TAG, "Frame acquire warning: " + t.getMessage());
            } finally {
                if (image != null) {
                    try {
                        image.close();
                    } catch (Exception ignored) {}
                }
            }
        }, imageHandler);

        virtualDisplay = mediaProjection.createVirtualDisplay(
            "StudyQuizScreenCapture",
            captureWidth,
            captureHeight,
            screenDensityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            imageReader.getSurface(),
            null,
            imageHandler
        );
    }

    @SuppressLint("WrongConstant")
    private void recreateImageReaderForRotation() {
        if (virtualDisplay == null || mediaProjection == null) return;
        try {
            ImageReader oldReader = imageReader;
            ImageReader nextReader = ImageReader.newInstance(captureWidth, captureHeight, PixelFormat.RGBA_8888, 2);
            nextReader.setOnImageAvailableListener(reader -> {
                Image image = null;
                try {
                    image = reader.acquireLatestImage();
                    if (image == null) return;
                    long now = System.currentTimeMillis();
                    if (now - lastImageCopyMs < 900L && latestScreenBitmap != null) {
                        return;
                    }
                    lastImageCopyMs = now;
                    Bitmap copied = imageToBitmap(image);
                    if (copied != null) {
                        synchronized (frameLock) {
                            if (latestScreenBitmap != null && !latestScreenBitmap.isRecycled()) {
                                latestScreenBitmap.recycle();
                            }
                            latestScreenBitmap = copied;
                        }
                    }
                } catch (Throwable ignored) {
                } finally {
                    if (image != null) {
                        try {
                            image.close();
                        } catch (Exception ignored) {}
                    }
                }
            }, imageHandler);

            imageReader = nextReader;
            virtualDisplay.resize(captureWidth, captureHeight, screenDensityDpi);
            virtualDisplay.setSurface(nextReader.getSurface());

            if (oldReader != null) {
                try {
                    oldReader.close();
                } catch (Exception ignored) {}
            }
        } catch (Throwable t) {
            Log.w(TAG, "Rotation resize warning: " + t.getMessage());
        }
    }

    @Nullable
    private Bitmap imageToBitmap(Image image) {
        Image.Plane[] planes = image.getPlanes();
        if (planes == null || planes.length == 0) return null;
        ByteBuffer buffer = planes[0].getBuffer();
        if (buffer == null) return null;

        int pixelStride = planes[0].getPixelStride();
        int rowStride = planes[0].getRowStride();
        int width = image.getWidth();
        int height = image.getHeight();
        if (pixelStride <= 0 || width <= 0 || height <= 0) return null;

        int rowPadding = rowStride - pixelStride * width;
        int paddedWidth = width + (rowPadding / pixelStride);

        Bitmap rawBitmap = Bitmap.createBitmap(paddedWidth, height, Bitmap.Config.ARGB_8888);
        rawBitmap.copyPixelsFromBuffer(buffer);
        if (paddedWidth == width) {
            return rawBitmap;
        }
        Bitmap cropped = Bitmap.createBitmap(rawBitmap, 0, 0, width, height);
        rawBitmap.recycle();
        return cropped;
    }

    private int dp(int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
            )
        );
    }

    private float dp(float value) {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        );
    }

    private int getOverlayWindowType() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY;
        }
        @SuppressWarnings("deprecation")
        int legacyType = WindowManager.LayoutParams.TYPE_PHONE;
        return legacyType;
    }

    @SuppressLint("ClickableViewAccessibility")
    private void setupOverlayViews() {
        removeOverlayViews();
        if (windowManager == null) return;

        int sizeDp = "sm".equals(orbSize) ? 50 : "lg".equals(orbSize) ? 66 : 58;
        int sizePx = dp(sizeDp);

        orbView = new FloatingOrbView(this);
        orbView.setScanningActive(sAutoScanEnabled);
        orbView.setBadgeCount(sExtractedQuestionsCount);

        orbParams = new WindowManager.LayoutParams(
            sizePx,
            sizePx,
            getOverlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        );
        orbParams.gravity = Gravity.TOP | Gravity.START;
        orbParams.x = Math.max(dp(12), screenWidth - sizePx - dp(14));
        orbParams.y = Math.max(dp(80), (int) (screenHeight * 0.42f));

        final float touchSlop = dp(8);
        final long longPressDelayMs = 550L;

        orbView.setOnTouchListener(new View.OnTouchListener() {
            private float downRawX;
            private float downRawY;
            private int startX;
            private int startY;
            private boolean moved;
            private boolean longPressTriggered;

            private final Runnable longPressRunnable = () -> {
                if (!moved && isDragging) {
                    longPressTriggered = true;
                    isDragging = false;
                    hideTrashZone();
                    openMainApp();
                    scheduleIdleFade();
                }
            };

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_OUTSIDE:
                        // Any tap anywhere on the screen immediately wakes the dimmed orb to 100% opacity
                        // and restarts the idle fade countdown (without blocking touches to YouTube/apps)
                        if (actionMenuView != null) {
                            hideActionMenu();
                        }
                        wakeOrbFullOpacity();
                        scheduleIdleFade();
                        return false;

                    case MotionEvent.ACTION_DOWN:
                        wakeOrbFullOpacity();
                        downRawX = event.getRawX();
                        downRawY = event.getRawY();
                        startX = orbParams.x;
                        startY = orbParams.y;
                        moved = false;
                        longPressTriggered = false;
                        isDragging = true;
                        mainHandler.postDelayed(longPressRunnable, longPressDelayMs);
                        return true;

                    case MotionEvent.ACTION_MOVE:
                        float dx = event.getRawX() - downRawX;
                        float dy = event.getRawY() - downRawY;
                        if (!moved && Math.hypot(dx, dy) > touchSlop) {
                            moved = true;
                            mainHandler.removeCallbacks(longPressRunnable);
                            hideActionMenu();
                            showTrashZone();
                        }
                        if (moved && orbView != null) {
                            int nextX = Math.max(dp(6), Math.min(screenWidth - orbParams.width - dp(6), Math.round(startX + dx)));
                            int nextY = Math.max(dp(28), Math.min(screenHeight - orbParams.height - dp(16), Math.round(startY + dy)));
                            orbParams.x = nextX;
                            orbParams.y = nextY;
                            safeUpdateViewLayout(orbView, orbParams);

                            boolean nowInTrash = (nextY + orbParams.height / 2) >= (screenHeight - dp(130));
                            if (nowInTrash != inDismissZone) {
                                inDismissZone = nowInTrash;
                                updateTrashZoneStyle(inDismissZone);
                            }
                        }
                        return true;

                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        mainHandler.removeCallbacks(longPressRunnable);
                        boolean wasDragging = isDragging;
                        isDragging = false;
                        hideTrashZone();

                        if (longPressTriggered) {
                            return true;
                        }

                        if (!moved && wasDragging) {
                            if (!sAutoScanEnabled) {
                                // While PAUSED: single tap starts/resumes recording immediately
                                applyAutoScanState(true);
                                scheduleIdleFade();
                            } else if (actionMenuView != null) {
                                // Tap orb again while menu is open -> dismiss menu
                                hideActionMenu();
                                scheduleIdleFade();
                            } else {
                                // While RECORDING: show compact 2-option menu (Pause + Next Quiz)
                                showActionMenu();
                            }
                            return true;
                        }

                        if (inDismissZone) {
                            inDismissZone = false;
                            stopSessionInternal("dragged_to_dismiss");
                            return true;
                        }

                        inDismissZone = false;
                        scheduleIdleFade();
                        return true;
                }
                return false;
            }
        });

        windowManager.addView(orbView, orbParams);
    }

    private void wakeOrbFullOpacity() {
        mainHandler.removeCallbacks(idleFadeRunnable);
        isOrbIdleFaded = false;
        if (orbView != null) {
            orbView.animate().cancel();
            orbView.setAlpha(1.0f);
        }
    }

    private void scheduleIdleFade() {
        mainHandler.removeCallbacks(idleFadeRunnable);
        if (!isDragging) {
            mainHandler.postDelayed(idleFadeRunnable, Math.max(2, idleTimeoutSec) * 1000L);
        }
    }

    private void clampOrbInsideScreen() {
        if (orbView == null || orbParams == null) return;
        orbParams.x = Math.max(dp(6), Math.min(screenWidth - orbParams.width - dp(6), orbParams.x));
        orbParams.y = Math.max(dp(28), Math.min(screenHeight - orbParams.height - dp(16), orbParams.y));
        safeUpdateViewLayout(orbView, orbParams);
    }

    private void showTrashZone() {
        if (windowManager == null || trashZoneView != null) return;

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.HORIZONTAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(dp(18), dp(11), dp(18), dp(11));

        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(24));
        bg.setColor(Color.parseColor("#E6160D38"));
        bg.setStroke(dp(1), Color.parseColor("#A855F7"));
        box.setBackground(bg);

        trashZoneLabel = new TextView(this);
        trashZoneLabel.setText("×  Drag here to Stop & Remove Orb");
        trashZoneLabel.setTextColor(Color.WHITE);
        trashZoneLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        trashZoneLabel.setTypeface(Typeface.DEFAULT_BOLD);
        box.addView(trashZoneLabel);

        trashZoneView = box;
        trashParams = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            getOverlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
            PixelFormat.TRANSLUCENT
        );
        trashParams.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        trashParams.y = dp(42);

        try {
            windowManager.addView(trashZoneView, trashParams);
        } catch (Exception ignored) {}
    }

    private void updateTrashZoneStyle(boolean active) {
        if (trashZoneView == null || trashZoneLabel == null) return;
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(24));
        bg.setColor(Color.parseColor(active ? "#F0DC2626" : "#E6160D38"));
        bg.setStroke(dp(2), Color.parseColor(active ? "#FCA5A5" : "#A855F7"));
        trashZoneView.setBackground(bg);
        trashZoneLabel.setText(active ? "Release to Stop Session & Save Quiz" : "×  Drag here to Stop & Remove Orb");
    }

    private void hideTrashZone() {
        if (trashZoneView != null && windowManager != null) {
            try {
                windowManager.removeView(trashZoneView);
            } catch (Exception ignored) {}
        }
        trashZoneView = null;
        trashZoneLabel = null;
    }

    private void showActionMenu() {
        if (windowManager == null || orbParams == null) return;
        hideActionMenu();
        wakeOrbFullOpacity();

        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(dp(8), dp(8), dp(8), dp(8));

        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setCornerRadius(dp(16));
        cardBg.setColor(Color.parseColor("#F20F0A2E"));
        cardBg.setStroke(dp(1), Color.parseColor("#8B5CF6"));
        container.setBackground(cardBg);

        TextView pauseBtn = new TextView(this);
        pauseBtn.setText("⏸  Pause");
        pauseBtn.setTextColor(Color.parseColor("#FDE68A"));
        pauseBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        pauseBtn.setTypeface(Typeface.DEFAULT_BOLD);
        pauseBtn.setGravity(Gravity.CENTER_VERTICAL);
        pauseBtn.setPadding(dp(12), dp(9), dp(14), dp(9));
        GradientDrawable pauseBg = new GradientDrawable();
        pauseBg.setCornerRadius(dp(10));
        pauseBg.setColor(Color.parseColor("#2EF59E0B"));
        pauseBg.setStroke(dp(1), Color.parseColor("#80F59E0B"));
        pauseBtn.setBackground(pauseBg);
        pauseBtn.setOnClickListener(v -> {
            hideActionMenu();
            applyAutoScanState(false);
            scheduleIdleFade();
        });

        LinearLayout.LayoutParams pauseLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        pauseLp.bottomMargin = dp(6);
        container.addView(pauseBtn, pauseLp);

        TextView nextQuizBtn = new TextView(this);
        nextQuizBtn.setText("⏭  Next Quiz");
        nextQuizBtn.setTextColor(Color.parseColor("#CFFAFE"));
        nextQuizBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        nextQuizBtn.setTypeface(Typeface.DEFAULT_BOLD);
        nextQuizBtn.setGravity(Gravity.CENTER_VERTICAL);
        nextQuizBtn.setPadding(dp(12), dp(9), dp(14), dp(9));
        GradientDrawable nextBg = new GradientDrawable();
        nextBg.setCornerRadius(dp(10));
        nextBg.setColor(Color.parseColor("#3806B6D4"));
        nextBg.setStroke(dp(1), Color.parseColor("#9922D3EE"));
        nextQuizBtn.setBackground(nextBg);
        nextQuizBtn.setOnClickListener(v -> {
            triggerNextQuizFromOverlay();
            scheduleIdleFade();
        });

        LinearLayout.LayoutParams nextLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        container.addView(nextQuizBtn, nextLp);

        int menuWidth = dp(138);
        int menuHeight = dp(98);
        boolean orbOnRight = (orbParams.x + orbParams.width / 2) > (screenWidth / 2);
        int menuX = orbOnRight
            ? Math.max(dp(8), orbParams.x - menuWidth - dp(10))
            : Math.min(screenWidth - menuWidth - dp(8), orbParams.x + orbParams.width + dp(10));
        int menuY = Math.max(
            dp(36),
            Math.min(screenHeight - menuHeight - dp(24), orbParams.y - dp(16))
        );

        actionMenuParams = new WindowManager.LayoutParams(
            menuWidth,
            WindowManager.LayoutParams.WRAP_CONTENT,
            getOverlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        );
        actionMenuParams.gravity = Gravity.TOP | Gravity.START;
        actionMenuParams.x = menuX;
        actionMenuParams.y = menuY;

        actionMenuView = container;
        try {
            windowManager.addView(actionMenuView, actionMenuParams);
            mainHandler.removeCallbacks(actionMenuAutoDismissRunnable);
            mainHandler.postDelayed(actionMenuAutoDismissRunnable, ACTION_MENU_AUTO_DISMISS_MS);
        } catch (Exception e) {
            actionMenuView = null;
        }
    }

    private void hideActionMenu() {
        mainHandler.removeCallbacks(actionMenuAutoDismissRunnable);
        if (actionMenuView != null && windowManager != null) {
            try {
                windowManager.removeView(actionMenuView);
            } catch (Exception ignored) {}
        }
        actionMenuView = null;
        actionMenuParams = null;
    }

    private void openMainApp() {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch != null) {
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            startActivity(launch);
        }
    }

    private void captureChangedFrameAutomatically() {
        if (!sRunning || !sAutoScanEnabled) return;

        Bitmap copyForEncode = null;
        synchronized (frameLock) {
            if (latestScreenBitmap != null && !latestScreenBitmap.isRecycled()) {
                copyForEncode = latestScreenBitmap.copy(Bitmap.Config.ARGB_8888, false);
            }
        }

        if (copyForEncode == null) {
            try {
                if (imageReader != null) {
                    Image img = imageReader.acquireLatestImage();
                    if (img != null) {
                        copyForEncode = imageToBitmap(img);
                        img.close();
                    }
                }
            } catch (Throwable ignored) {}
        }

        if (copyForEncode == null) return;

        final Bitmap frameBitmap = copyForEncode;
        ioExecutor.execute(() -> {
            try {
                byte[] signature = computeLumaSignature(frameBitmap);
                if (autoDetectChangesOnly && lastSentSignature != null) {
                    double diff = computeSignatureDifference(lastSentSignature, signature);
                    if (diff < 0.045) {
                        sSkippedCount += 1;
                        mainHandler.post(() -> notifyState("frame_unchanged"));
                        return;
                    }
                }

                lastSentSignature = signature;

                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                frameBitmap.compress(Bitmap.CompressFormat.JPEG, 78, baos);
                byte[] jpegBytes = baos.toByteArray();
                String base64 = Base64.encodeToString(jpegBytes, Base64.NO_WRAP);

                long ts = System.currentTimeMillis();
                String frameId = "sq_" + ts + "_" + (sCapturedCount + 1);
                savePendingFrameToDisk(FloatingOverlayService.this, frameId, jpegBytes, false, ts);

                sCapturedCount += 1;
                final int currentCaptured = sCapturedCount;
                final int currentSkipped = sSkippedCount;

                final boolean hasNativeApiTarget;
                synchronized (sessionLock) {
                    hasNativeApiTarget =
                        apiBaseUrl != null &&
                        (apiBaseUrl.startsWith("https://") || apiBaseUrl.startsWith("http://"));
                }

                if (hasNativeApiTarget && extractionExecutor != null && !extractionExecutor.isShutdown()) {
                    mainHandler.post(() -> {
                        updateNotification();
                        notifyState("slide_sent_live");
                    });
                    extractionExecutor.execute(() -> extractSlideLiveInBackground(frameId, base64, ts));
                } else {
                    mainHandler.post(() -> {
                        updateNotification();
                        ServiceEventListener listener = sListener;
                        if (listener != null) {
                            listener.onFrameCaptured(frameId, base64, false, ts, currentCaptured, currentSkipped);
                        }
                    });
                }
            } catch (Throwable t) {
                Log.e(TAG, "Auto-scan frame encode error", t);
            } finally {
                if (!frameBitmap.isRecycled()) {
                    frameBitmap.recycle();
                }
            }
        });
    }

    /**
     * Live Native Background Extraction:
     * Sends each changed slide straight to the StudyQuiz AI Render server while YouTube is fullscreen
     * (even when the Capacitor WebView is paused in background), immediately deletes the processed slide
     * from disk, updates the Floating Orb question count live, and caches the synced quiz for auto-merge!
     */
    private void extractSlideLiveInBackground(String frameId, String base64Jpeg, long timestampMs) {
        String targetUrlBase;
        String quizId;
        String quizTitle;
        String quizSubject;
        int qCount;
        List<String> existingCopy;

        synchronized (sessionLock) {
            targetUrlBase = apiBaseUrl;
            if (activeQuizId == null || activeQuizId.trim().isEmpty()) {
                String timeLabel = new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date());
                activeQuizId = "quiz-live-" + Long.toString(System.currentTimeMillis(), 36);
                activeQuizTitle = "Live Screen Study · " + timeLabel;
                activeQuizSubject = "General";
            }
            quizId = activeQuizId;
            quizTitle = activeQuizTitle;
            quizSubject = activeQuizSubject;
            int remaining = Math.max(1, MAX_QUIZ_QUESTIONS - sExtractedQuestionsCount);
            qCount = Math.min(Math.max(1, questionsPerCapture), remaining);
            existingCopy = new ArrayList<>(sessionExistingQuestions);
        }

        if (targetUrlBase == null || targetUrlBase.isEmpty()) {
            return;
        }

        HttpURLConnection conn = null;
        try {
            String endpoint = targetUrlBase + "/api/quizzes/" + Uri.encode(quizId) + "/extract";
            URL url = new URL(endpoint);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(20_000);
            conn.setReadTimeout(55_000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            conn.setRequestProperty("Accept", "application/json");

            String timeStr = new SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(new Date(timestampMs));
            String label = "YouTube Live Auto-Scan (" + timeStr + ")";

            JSONObject body = new JSONObject();
            body.put("sourceType", "screen");
            body.put("sourceLabel", label);
            body.put("questionCount", qCount);
            body.put("manual", false);
            body.put("quizTitle", quizTitle);
            body.put("quizSubject", quizSubject);

            JSONArray existingArr = new JSONArray();
            for (String item : existingCopy) {
                existingArr.put(item);
            }
            body.put("existingQuestions", existingArr);

            JSONArray imagesArr = new JSONArray();
            JSONObject imgObj = new JSONObject();
            imgObj.put("mimeType", "image/jpeg");
            imgObj.put("data", base64Jpeg);
            imgObj.put("label", label);
            imagesArr.put(imgObj);
            body.put("images", imagesArr);

            byte[] payloadBytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payloadBytes);
                os.flush();
            }

            int statusCode = conn.getResponseCode();
            if (statusCode >= 200 && statusCode < 300) {
                String responseText = readStreamToString(conn.getInputStream());
                JSONObject respJson = new JSONObject(responseText);
                JSONObject quizObj = respJson.optJSONObject("quiz");
                JSONArray addedArr = respJson.optJSONArray("addedQuestions");
                int addedCount = addedArr != null ? addedArr.length() : 0;

                // Immediately delete the processed slide from disk so old slides never pile up!
                deletePendingFrame(FloatingOverlayService.this, frameId);

                if (quizObj != null) {
                    String syncedQuizId = quizObj.optString("id", quizId);
                    String syncedTitle = quizObj.optString("title", quizTitle);
                    String syncedSubject = quizObj.optString("subject", quizSubject);
                    JSONArray questionsArr = quizObj.optJSONArray("questions");
                    int totalQs = questionsArr != null ? questionsArr.length() : sExtractedQuestionsCount;

                    synchronized (sessionLock) {
                        activeQuizId = syncedQuizId;
                        if (!syncedTitle.isEmpty()) activeQuizTitle = syncedTitle;
                        if (!syncedSubject.isEmpty()) activeQuizSubject = syncedSubject;
                        if (questionsArr != null) {
                            if (questionsArr.length() >= sessionExistingQuestions.size()) {
                                sessionExistingQuestions.clear();
                            }
                            for (int i = 0; i < questionsArr.length() && i < MAX_QUIZ_QUESTIONS; i++) {
                                JSONObject q = questionsArr.optJSONObject(i);
                                if (q == null) continue;
                                String qText = q.optString("question", "").trim();
                                JSONArray opts = q.optJSONArray("options");
                                int cIdx = q.optInt("correctIndex", 0);
                                String ansText =
                                    opts != null && cIdx >= 0 && cIdx < opts.length()
                                        ? opts.optString(cIdx, "")
                                        : "";
                                String entry = qText + " [Ans: " + ansText + "]";
                                if (!qText.isEmpty() && !sessionExistingQuestions.contains(entry)) {
                                    sessionExistingQuestions.add(entry);
                                }
                            }
                        }
                        totalQs = Math.max(totalQs, sessionExistingQuestions.size());
                    }

                    // Persist synced quiz JSON so returning to StudyQuiz AI auto-imports it with 0 clicks
                    saveSyncedQuizToDisk(FloatingOverlayService.this, syncedQuizId, quizObj.toString());

                    final int finalTotal = totalQs;
                    final int finalAdded = addedCount;
                    final String quizJsonStr = quizObj.toString();

                    updateOrbQuestionBadge(finalTotal, finalAdded > 0);
                    mainHandler.post(() -> {
                        updateNotification();
                        ServiceEventListener listener = sListener;
                        if (listener != null) {
                            listener.onNativeQuizSynced(quizJsonStr, finalAdded, frameId, finalTotal);
                        }
                        if (finalTotal >= MAX_QUIZ_QUESTIONS) {
                            // Automatically rotate to a fresh quiz once 200 questions are filled
                            triggerNextQuizFromOverlay();
                        }
                    });
                }
            } else if (statusCode == 429) {
                // Server cooldown hit — drop duplicate rapid frame cleanly so queue doesn't stall
                deletePendingFrame(FloatingOverlayService.this, frameId);
            } else {
                Log.w(TAG, "Background live extraction returned HTTP " + statusCode);
            }
        } catch (Throwable t) {
            Log.w(TAG, "Background live extraction failed (will auto-retry on resume): " + t.getMessage());
        } finally {
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {}
            }
        }
    }

    private static String readStreamToString(@Nullable InputStream is) throws Exception {
        if (is == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
        }
        return sb.toString();
    }

    public static File getSyncedQuizDir(Context context) {
        File dir = new File(context.getCacheDir(), SYNCED_QUIZ_DIR_NAME);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    public static synchronized void saveSyncedQuizToDisk(Context context, String quizId, String quizJson) {
        try {
            File dir = getSyncedQuizDir(context);
            String safeName = quizId.replaceAll("[^a-zA-Z0-9._-]", "_");
            File outFile = new File(dir, safeName + ".json");
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(quizJson.getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not save synced native quiz: " + e.getMessage());
        }
    }

    public static synchronized List<String> consumeSyncedQuizzes(Context context) {
        List<String> list = new ArrayList<>();
        File dir = getSyncedQuizDir(context);
        File[] files = dir.listFiles((d, name) -> name.endsWith(".json"));
        if (files == null || files.length == 0) return list;
        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        for (File f : files) {
            try {
                byte[] bytes = readAllBytes(f);
                String json = new String(bytes, StandardCharsets.UTF_8).trim();
                if (!json.isEmpty()) {
                    list.add(json);
                }
            } catch (Exception ignored) {
            } finally {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
        return list;
    }

    private byte[] computeLumaSignature(Bitmap bitmap) {
        Bitmap small = Bitmap.createScaledBitmap(bitmap, 16, 16, true);
        int[] pixels = new int[256];
        small.getPixels(pixels, 0, 16, 0, 0, 16, 16);
        small.recycle();
        byte[] sig = new byte[256];
        for (int i = 0; i < 256; i++) {
            int p = pixels[i];
            int r = (p >> 16) & 0xFF;
            int g = (p >> 8) & 0xFF;
            int b = p & 0xFF;
            int luma = (int) (0.299 * r + 0.587 * g + 0.114 * b);
            sig[i] = (byte) (luma & 0xFF);
        }
        return sig;
    }

    private double computeSignatureDifference(byte[] a, byte[] b) {
        if (a.length != b.length || a.length == 0) return 1.0;
        long totalDiff = 0L;
        for (int i = 0; i < a.length; i++) {
            int va = a[i] & 0xFF;
            int vb = b[i] & 0xFF;
            totalDiff += Math.abs(va - vb);
        }
        return (double) totalDiff / (double) (a.length * 255L);
    }

    public static File getPendingDir(Context context) {
        File dir = new File(context.getCacheDir(), PENDING_DIR_NAME);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    public static synchronized void savePendingFrameToDisk(
        Context context,
        String frameId,
        byte[] jpegBytes,
        boolean manual,
        long timestampMs
    ) {
        try {
            File dir = getPendingDir(context);
            File jpgFile = new File(dir, frameId + ".jpg");
            try (FileOutputStream fos = new FileOutputStream(jpgFile)) {
                fos.write(jpegBytes);
            }
            File metaFile = new File(dir, frameId + ".meta");
            String meta = (manual ? "1" : "0") + "|" + timestampMs;
            try (FileOutputStream fos = new FileOutputStream(metaFile)) {
                fos.write(meta.getBytes(StandardCharsets.UTF_8));
            }
            pruneOldPendingFrames(dir);
        } catch (Exception e) {
            Log.w(TAG, "Could not persist pending frame: " + e.getMessage());
        }
    }

    private static void pruneOldPendingFrames(File dir) {
        File[] jpgs = dir.listFiles((d, name) -> name.endsWith(".jpg"));
        if (jpgs == null || jpgs.length <= MAX_PENDING_FRAMES) return;
        Arrays.sort(jpgs, Comparator.comparingLong(File::lastModified));
        int toRemove = jpgs.length - MAX_PENDING_FRAMES;
        for (int i = 0; i < toRemove; i++) {
            String base = jpgs[i].getName().replace(".jpg", "");
            //noinspection ResultOfMethodCallIgnored
            jpgs[i].delete();
            //noinspection ResultOfMethodCallIgnored
            new File(dir, base + ".meta").delete();
        }
    }

    public static class PendingFrameRecord {
        public final String frameId;
        public final String base64;
        public final boolean manual;
        public final long timestampMs;

        public PendingFrameRecord(String frameId, String base64, boolean manual, long timestampMs) {
            this.frameId = frameId;
            this.base64 = base64;
            this.manual = manual;
            this.timestampMs = timestampMs;
        }
    }

    public static synchronized List<PendingFrameRecord> readPendingFrames(Context context) {
        List<PendingFrameRecord> list = new ArrayList<>();
        File dir = getPendingDir(context);
        File[] jpgs = dir.listFiles((d, name) -> name.endsWith(".jpg"));
        if (jpgs == null || jpgs.length == 0) return list;
        Arrays.sort(jpgs, Comparator.comparingLong(File::lastModified));

        for (File jpg : jpgs) {
            try {
                String frameId = jpg.getName().replace(".jpg", "");
                byte[] bytes = readAllBytes(jpg);
                String base64 = Base64.encodeToString(bytes, Base64.NO_WRAP);
                boolean manual = false;
                long ts = jpg.lastModified();
                File metaFile = new File(dir, frameId + ".meta");
                if (metaFile.exists()) {
                    String metaStr = new String(readAllBytes(metaFile), StandardCharsets.UTF_8);
                    String[] parts = metaStr.split("\\|");
                    if (parts.length >= 2) {
                        manual = "1".equals(parts[0]);
                        ts = Long.parseLong(parts[1]);
                    }
                }
                list.add(new PendingFrameRecord(frameId, base64, manual, ts));
            } catch (Exception ignored) {}
        }
        return list;
    }

    public static synchronized int countPendingFrames(Context context) {
        File dir = getPendingDir(context);
        File[] jpgs = dir.listFiles((d, name) -> name.endsWith(".jpg"));
        return jpgs == null ? 0 : jpgs.length;
    }

    public static synchronized void deletePendingFrame(Context context, String frameId) {
        if (frameId == null || frameId.isEmpty()) return;
        File dir = getPendingDir(context);
        //noinspection ResultOfMethodCallIgnored
        new File(dir, frameId + ".jpg").delete();
        //noinspection ResultOfMethodCallIgnored
        new File(dir, frameId + ".meta").delete();
    }

    public static synchronized void clearAllPendingFrames(Context context) {
        File dir = getPendingDir(context);
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    private static byte[] readAllBytes(File file) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = fis.read(buf)) != -1) {
                baos.write(buf, 0, n);
            }
        }
        return baos.toByteArray();
    }

    private void safeUpdateViewLayout(View view, WindowManager.LayoutParams params) {
        if (windowManager == null || view == null) return;
        try {
            if (view.isAttachedToWindow()) {
                windowManager.updateViewLayout(view, params);
            }
        } catch (Exception ignored) {}
    }

    private void removeOverlayViews() {
        hideActionMenu();
        hideTrashZone();
        if (orbView != null) {
            orbView.releaseBitmaps();
            if (windowManager != null) {
                try {
                    windowManager.removeView(orbView);
                } catch (Exception ignored) {}
            }
        }
        orbView = null;
    }

    private void cleanupProjection() {
        if (virtualDisplay != null) {
            try {
                virtualDisplay.release();
            } catch (Exception ignored) {}
            virtualDisplay = null;
        }
        if (imageReader != null) {
            try {
                imageReader.close();
            } catch (Exception ignored) {}
            imageReader = null;
        }
        if (mediaProjection != null) {
            try {
                mediaProjection.unregisterCallback(projectionCallback);
                mediaProjection.stop();
            } catch (Exception ignored) {}
            mediaProjection = null;
        }
        synchronized (frameLock) {
            if (latestScreenBitmap != null && !latestScreenBitmap.isRecycled()) {
                latestScreenBitmap.recycle();
            }
            latestScreenBitmap = null;
        }
    }

    private void stopSessionInternal(String reason) {
        mainHandler.removeCallbacks(firstTimeAutoStartRunnable);
        mainHandler.removeCallbacks(actionMenuAutoDismissRunnable);
        mainHandler.removeCallbacks(autoScanRunnable);
        mainHandler.removeCallbacks(ringAnimRunnable);
        mainHandler.removeCallbacks(idleFadeRunnable);
        cancelHinataBlink();

        sRunning = false;
        hasEverStartedRecording = false;
        removeOverlayViews();
        cleanupProjection();
        notifyState(reason);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            @SuppressWarnings("deprecation")
            boolean removeNotif = true;
            stopForeground(removeNotif);
        }
        stopSelf();
    }

    private void notifyState(String reason) {
        ServiceEventListener listener = sListener;
        if (listener != null) {
            listener.onStateChanged(sRunning, sAutoScanEnabled, sCapturedCount, sSkippedCount, reason);
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "StudyQuiz Floating Question Finder",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Automatic continuous background question scanning over study apps.");
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification() {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

        Intent openIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (openIntent == null) {
            openIntent = new Intent(this, MainActivity.class);
        }
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent openPi = PendingIntent.getActivity(this, 101, openIntent, piFlags);

        Intent pauseIntent = new Intent(this, FloatingOverlayService.class);
        pauseIntent.setAction(ACTION_TOGGLE_PAUSE);
        PendingIntent pausePi = PendingIntent.getService(this, 102, pauseIntent, piFlags);

        Intent stopIntent = new Intent(this, FloatingOverlayService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 103, stopIntent, piFlags);

        String title = sAutoScanEnabled
            ? "StudyQuiz AI · Auto-Scanning Screen"
            : "StudyQuiz AI · Auto-Scan Paused";
        String contentText = sExtractedQuestionsCount > 0
            ? sExtractedQuestionsCount + "/200 Qs in active quiz · Tap orb for Pause / Next Quiz"
            : sAutoScanEnabled
                ? "Auto-checking every " + intervalSec + "s · Tap orb for Pause / Next Quiz"
                : hasEverStartedRecording
                    ? "Paused · Tap orb to resume recording"
                    : "Paused · Tap orb to start (auto-starts in 1 min)";

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_search)
            .setContentTitle(title)
            .setContentText(contentText)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openPi)
            .addAction(
                sAutoScanEnabled ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                sAutoScanEnabled ? "Pause" : "Resume",
                pausePi
            )
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopPi)
            .build();
    }

    private void updateNotification() {
        if (!sRunning) return;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(NOTIFICATION_ID, buildNotification());
        }
    }

    @Override
    public void onDestroy() {
        mainHandler.removeCallbacksAndMessages(null);
        sRunning = false;
        removeOverlayViews();
        cleanupProjection();
        if (ioExecutor != null) {
            ioExecutor.shutdownNow();
        }
        if (extractionExecutor != null) {
            extractionExecutor.shutdownNow();
        }
        if (imageThread != null) {
            imageThread.quitSafely();
        }
        super.onDestroy();
    }

    /**
     * Hinata Hyuga Floating Sticker Orb:
     * - Calm idle state when paused (with occasional natural blink animation)
     * - Focused Byakugan scanning state when recording is active (glowing lavender-cyan
     *   rotating chakra ring, expanding Byakugan radar aura, and subtle scan beam shimmer)
     * - Same exact size, drag/tap controls, idle opacity fade, and badge count.
     */
    private class FloatingOrbView extends View {
        private final Paint ringPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint auraPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint corePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint bitmapPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        private final Paint scanBeamPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint iconPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint badgeBgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint badgeTextPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Matrix sweepMatrix = new Matrix();
        private final Path clipPath = new Path();
        private final RectF destRect = new RectF();

        private Bitmap hinataIdleBitmap;
        private Bitmap hinataBlinkBitmap;
        private Bitmap hinataByakuganBitmap;

        private boolean scanningActive = false;
        private boolean blinking = false;
        private boolean savedPulse = false;
        private float ringAngle = 0f;
        private float byakuganPulsePhase = 0f;
        private float scanBeamPhase = 0f;
        private int badgeCount = 0;

        public FloatingOrbView(Context context) {
            super(context);
            ringPaint.setStyle(Paint.Style.STROKE);
            ringPaint.setStrokeWidth(dp(3));

            auraPaint.setStyle(Paint.Style.STROKE);
            auraPaint.setStrokeWidth(dp(2));

            corePaint.setStyle(Paint.Style.FILL);
            scanBeamPaint.setStyle(Paint.Style.FILL);

            iconPaint.setStyle(Paint.Style.STROKE);
            iconPaint.setStrokeWidth(dp(2));
            iconPaint.setStrokeCap(Paint.Cap.ROUND);

            badgeBgPaint.setStyle(Paint.Style.FILL);
            badgeBgPaint.setColor(Color.parseColor("#06B6D4"));

            badgeTextPaint.setColor(Color.WHITE);
            badgeTextPaint.setTextSize(
                TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 9.5f, getResources().getDisplayMetrics())
            );
            badgeTextPaint.setTypeface(Typeface.DEFAULT_BOLD);
            badgeTextPaint.setTextAlign(Paint.Align.CENTER);

            loadHinataBitmaps(context);
        }

        private void loadHinataBitmaps(Context context) {
            hinataIdleBitmap = decodeCroppedSticker(context, "hinata_orb_idle");
            hinataBlinkBitmap = decodeCroppedSticker(context, "hinata_orb_blink");
            hinataByakuganBitmap = decodeCroppedSticker(context, "hinata_orb_byakugan");
        }

        private Bitmap decodeCroppedSticker(Context context, String drawableName) {
            try {
                int resId = context.getResources().getIdentifier(
                    drawableName,
                    "drawable",
                    context.getPackageName()
                );
                if (resId == 0) return null;

                BitmapFactory.Options bounds = new BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                BitmapFactory.decodeResource(context.getResources(), resId, bounds);

                int targetSize = 240;
                int sampleSize = 1;
                int minDim = Math.min(bounds.outWidth, bounds.outHeight);
                while (minDim / (sampleSize * 2) >= targetSize) {
                    sampleSize *= 2;
                }

                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inSampleSize = sampleSize;
                opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
                Bitmap decoded = BitmapFactory.decodeResource(context.getResources(), resId, opts);
                if (decoded == null) return null;

                // Crop inner 88% square to cleanly remove the thin outer white sticker margin
                int bw = decoded.getWidth();
                int bh = decoded.getHeight();
                int side = Math.min(bw, bh);
                int cropSide = Math.max(1, (int) (side * 0.88f));
                int left = (bw - cropSide) / 2;
                int top = (bh - cropSide) / 2;

                Bitmap cropped = Bitmap.createBitmap(targetSize, targetSize, Bitmap.Config.ARGB_8888);
                Canvas c = new Canvas(cropped);
                Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
                c.drawBitmap(
                    decoded,
                    new Rect(left, top, left + cropSide, top + cropSide),
                    new Rect(0, 0, targetSize, targetSize),
                    p
                );
                decoded.recycle();
                return cropped;
            } catch (Throwable t) {
                Log.w(TAG, "Could not load Hinata sticker drawable " + drawableName, t);
                return null;
            }
        }

        public void releaseBitmaps() {
            if (hinataIdleBitmap != null && !hinataIdleBitmap.isRecycled()) {
                hinataIdleBitmap.recycle();
            }
            if (hinataBlinkBitmap != null && !hinataBlinkBitmap.isRecycled()) {
                hinataBlinkBitmap.recycle();
            }
            if (hinataByakuganBitmap != null && !hinataByakuganBitmap.isRecycled()) {
                hinataByakuganBitmap.recycle();
            }
            hinataIdleBitmap = null;
            hinataBlinkBitmap = null;
            hinataByakuganBitmap = null;
        }

        public void setScanningActive(boolean active) {
            this.scanningActive = active;
            if (active) {
                this.blinking = false;
            }
            invalidate();
        }

        public void setBlinking(boolean blinking) {
            if (this.blinking != blinking) {
                this.blinking = blinking;
                invalidate();
            }
        }

        public void setSavedPulse(boolean pulse) {
            this.savedPulse = pulse;
            invalidate();
        }

        public void setBadgeCount(int count) {
            this.badgeCount = Math.max(0, count);
            invalidate();
        }

        public void advanceRingAngle() {
            ringAngle = (ringAngle + 8f) % 360f;
            byakuganPulsePhase = (byakuganPulsePhase + 0.032f) % 1f;
            scanBeamPhase = (scanBeamPhase + 0.026f) % 1f;
            if (!isOrbIdleFaded) {
                invalidate();
            }
        }

        private SweepGradient cachedNormalSweep;
        private SweepGradient cachedSavedSweep;
        private LinearGradient cachedNormalBeam;
        private LinearGradient cachedSavedBeam;
        private final Matrix beamMatrix = new Matrix();
        private float cachedBeamH = 0f;

        @Override
        protected void onSizeChanged(int w, int h, int oldw, int oldh) {
            super.onSizeChanged(w, h, oldw, oldh);
            if (w <= 0 || h <= 0) return;
            float cx = w / 2f;
            float cy = h / 2f;
            float radius = Math.min(w, h) / 2f - dp(4);
            float innerRadius = Math.max(dp(10), radius - dp(1.5f));
            cachedBeamH = Math.max(1f, innerRadius * 0.42f);

            cachedNormalSweep = new SweepGradient(
                cx,
                cy,
                new int[] {
                    Color.parseColor("#F3E8FF"),
                    Color.parseColor("#67E8F9"),
                    Color.parseColor("#C084FC"),
                    Color.parseColor("#FFFFFF"),
                    Color.parseColor("#818CF8"),
                    Color.parseColor("#F3E8FF"),
                },
                null
            );
            cachedSavedSweep = new SweepGradient(
                cx,
                cy,
                new int[] {
                    Color.parseColor("#34D399"),
                    Color.parseColor("#67E8F9"),
                    Color.parseColor("#FFFFFF"),
                    Color.parseColor("#34D399"),
                },
                null
            );
            cachedNormalBeam = new LinearGradient(
                0f,
                0f,
                0f,
                cachedBeamH,
                new int[] {
                    Color.TRANSPARENT,
                    Color.argb(115, 165, 243, 252),
                    Color.TRANSPARENT,
                },
                null,
                Shader.TileMode.CLAMP
            );
            cachedSavedBeam = new LinearGradient(
                0f,
                0f,
                0f,
                cachedBeamH,
                new int[] {
                    Color.TRANSPARENT,
                    Color.argb(125, 110, 231, 183),
                    Color.TRANSPARENT,
                },
                null,
                Shader.TileMode.CLAMP
            );
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth();
            float h = getHeight();
            float cx = w / 2f;
            float cy = h / 2f;
            float radius = Math.min(w, h) / 2f - dp(4);
            float innerRadius = Math.max(dp(10), radius - dp(1.5f));

            // Expanding Byakugan chakra radar pulse ring around Hinata while scanning
            if (scanningActive) {
                float pulseRadius = radius + dp(3.5f) * byakuganPulsePhase;
                int pulseAlpha = (int) ((1f - byakuganPulsePhase) * 190f);
                auraPaint.setColor(
                    Color.argb(
                        Math.max(0, Math.min(255, pulseAlpha)),
                        savedPulse ? 110 : 216,
                        savedPulse ? 231 : 180,
                        savedPulse ? 183 : 254
                    )
                );
                canvas.drawCircle(cx, cy, pulseRadius, auraPaint);
            }

            // Base circular midnight backdrop
            corePaint.setShader(null);
            corePaint.setColor(Color.parseColor("#120B2E"));
            canvas.drawCircle(cx, cy, innerRadius, corePaint);

            // Pick active Hinata sticker bitmap (Byakugan active / Blinking / Calm Idle)
            Bitmap activeBitmap = scanningActive
                ? (hinataByakuganBitmap != null ? hinataByakuganBitmap : hinataIdleBitmap)
                : (blinking && hinataBlinkBitmap != null ? hinataBlinkBitmap : hinataIdleBitmap);

            if (activeBitmap != null && !activeBitmap.isRecycled()) {
                int saveCount = canvas.save();
                clipPath.reset();
                clipPath.addCircle(cx, cy, innerRadius, Path.Direction.CW);
                canvas.clipPath(clipPath);

                destRect.set(cx - innerRadius, cy - innerRadius, cx + innerRadius, cy + innerRadius);
                canvas.drawBitmap(activeBitmap, null, destRect, bitmapPaint);

                // Subtle translucent Byakugan chakra scan sweep gliding over Hinata while recording (zero per-frame allocations)
                if (scanningActive && cachedBeamH > 0f) {
                    float beamTop = (cy - innerRadius - cachedBeamH) + (innerRadius * 2f + cachedBeamH * 2f) * scanBeamPhase;
                    LinearGradient beamShader = savedPulse ? cachedSavedBeam : cachedNormalBeam;
                    if (beamShader != null) {
                        beamMatrix.setTranslate(0f, beamTop);
                        beamShader.setLocalMatrix(beamMatrix);
                        scanBeamPaint.setShader(beamShader);
                        canvas.drawRect(
                            cx - innerRadius,
                            beamTop,
                            cx + innerRadius,
                            beamTop + cachedBeamH,
                            scanBeamPaint
                        );
                    }
                }

                canvas.restoreToCount(saveCount);
            } else {
                // Vector fallback only if sticker drawable resource is unavailable
                iconPaint.setColor(Color.parseColor(scanningActive ? "#67E8F9" : "#94A3B8"));
                float box = radius * 0.42f;
                canvas.drawCircle(cx, cy, box, iconPaint);
            }

            // Outer ring: Luminous rotating Byakugan chakra ring when active, calm lavender rim when paused
            if (scanningActive) {
                SweepGradient sweep = savedPulse ? cachedSavedSweep : cachedNormalSweep;
                if (sweep != null) {
                    sweepMatrix.setRotate(ringAngle, cx, cy);
                    sweep.setLocalMatrix(sweepMatrix);
                    ringPaint.setShader(sweep);
                }
                ringPaint.setStrokeWidth(dp(savedPulse ? 3.5f : 2.8f));
            } else {
                ringPaint.setShader(null);
                ringPaint.setColor(Color.parseColor("#B3C4B5FD"));
                ringPaint.setStrokeWidth(dp(2));
            }
            canvas.drawCircle(cx, cy, radius, ringPaint);

            // Tiny subtle badge on top-right showing total questions saved so far
            if (badgeCount > 0) {
                float badgeR = dp(9);
                float bx = w - badgeR - dp(1);
                float by = badgeR + dp(1);
                badgeBgPaint.setColor(Color.parseColor(savedPulse ? "#10B981" : "#06B6D4"));
                canvas.drawCircle(bx, by, badgeR, badgeBgPaint);
                String label = badgeCount > 99 ? "99+" : String.valueOf(badgeCount);
                Paint.FontMetrics fm = badgeTextPaint.getFontMetrics();
                float textY = by - (fm.ascent + fm.descent) / 2f;
                canvas.drawText(label, bx, textY, badgeTextPaint);
            }
        }
    }
}
