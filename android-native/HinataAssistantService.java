package com.studyquiz.ai;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.drawable.GradientDrawable;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import java.nio.ByteBuffer;

/**
 * Independent Android overlay service for the Gemini-style Hinata Assist experience:
 * 1. Minimized unframed Chubby Hinata die-cut sticker (NO circular border/frame) that floats
 *    cleanly over any app; dragging reveals the Gemini-style round teal X dismiss target at bottom
 *    center; tapping reopens transparent HinataAssistActivity immediately over the current app.
 * 2. Live screen region selector (circle OR rectangle draw with white rounded corner brackets)
 *    used when the user taps "Select from Screen" after switching apps.
 *
 * 100% independent of FloatingOverlayService (Question Finder).
 */
public class HinataAssistantService extends Service {
    public static final String ACTION_SHOW_STICKER = "com.studyquiz.ai.hinata.SHOW_STICKER";
    public static final String ACTION_HIDE_STICKER = "com.studyquiz.ai.hinata.HIDE_STICKER";
    public static final String ACTION_SHOW_RESPONSE_READY = "com.studyquiz.ai.hinata.RESPONSE_READY";
    public static final String ACTION_CLEAR_RESPONSE_READY = "com.studyquiz.ai.hinata.CLEAR_RESPONSE_READY";
    public static final String ACTION_START_SELECT_FROM_ASSIST = "com.studyquiz.ai.hinata.SELECT_ASSIST";
    public static final String ACTION_START_SELECT_LIVE = "com.studyquiz.ai.hinata.SELECT_LIVE";
    public static final String ACTION_START_PROJECTION_AND_SELECT = "com.studyquiz.ai.hinata.PROJECTION_SELECT";
    public static final String ACTION_STOP = "com.studyquiz.ai.hinata.STOP";

    public static final String EXTRA_RESULT_CODE = "hinata_result_code";
    public static final String EXTRA_RESULT_DATA = "hinata_result_data";

    private static final String CHANNEL_ID = "hinata_live_assistant_channel";
    private static final int NOTIFICATION_ID = 9812;

    private static volatile boolean sStickerVisible = false;
    private static volatile boolean sHasProjection = false;
    private static volatile boolean sResponseReadyPending = false;

    private WindowManager windowManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private LinearLayout stickerContainer;
    private TextView responseReadyBadgeView;
    private WindowManager.LayoutParams stickerParams;
    private FrameLayout dismissZoneView;

    private FrameLayout selectionOverlayRoot;
    private Bitmap activeAssistBitmap;

    private MediaProjection mediaProjection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private int screenWidth;
    private int screenHeight;
    private int screenDensity;
    private boolean isForegroundStarted = false;

    public static boolean isStickerVisible() {
        return sStickerVisible;
    }

    public static boolean hasActiveProjection() {
        return sHasProjection;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        refreshDisplayMetrics();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || intent.getAction() == null) {
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            teardownAll();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_HIDE_STICKER.equals(action)) {
            removeSticker();
            if (!sHasProjection) {
                stopSelf();
            }
            return START_NOT_STICKY;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            teardownAll();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_SHOW_STICKER.equals(action)) {
            removeSelectionOverlay();
            showMinimizedSticker();
            updateResponseReadyBadgeUi(sResponseReadyPending);
            return START_STICKY;
        }

        if (ACTION_SHOW_RESPONSE_READY.equals(action)) {
            sResponseReadyPending = true;
            if (stickerContainer != null && sStickerVisible) {
                updateResponseReadyBadgeUi(true);
            }
            return START_STICKY;
        }

        if (ACTION_CLEAR_RESPONSE_READY.equals(action)) {
            sResponseReadyPending = false;
            updateResponseReadyBadgeUi(false);
            return START_NOT_STICKY;
        }

        if (ACTION_START_SELECT_FROM_ASSIST.equals(action)) {
            Bitmap assistBmp = HinataAssistantPlugin.consumeFreshAssistBitmapCopy();
            if (assistBmp != null) {
                showSelectionOverlay(assistBmp);
            } else if (mediaProjection != null) {
                captureFreshLiveFrameAndShowSelector(220L);
            } else {
                HinataAssistantPlugin.emitOpenSheet(this, "select_no_screenshot");
            }
            return START_STICKY;
        }

        if (ACTION_START_SELECT_LIVE.equals(action)) {
            if (mediaProjection != null) {
                captureFreshLiveFrameAndShowSelector(260L);
            } else {
                HinataAssistantPlugin.emitOpenSheet(this, "needs_projection");
            }
            return START_STICKY;
        }

        if (ACTION_START_PROJECTION_AND_SELECT.equals(action)) {
            int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED);
            Intent resultData = intent.getParcelableExtra(EXTRA_RESULT_DATA);
            if (resultCode != Activity.RESULT_OK || resultData == null) {
                return START_NOT_STICKY;
            }
            startMediaProjectionForeground();
            boolean ok = initMediaProjection(resultCode, resultData);
            if (ok) {
                captureFreshLiveFrameAndShowSelector(340L);
            } else {
                HinataAssistantPlugin.emitOpenSheet(this, "projection_failed");
            }
            return START_STICKY;
        }

        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        teardownAll();
        super.onDestroy();
    }

    private void refreshDisplayMetrics() {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        screenWidth = Math.max(360, dm.widthPixels);
        screenHeight = Math.max(640, dm.heightPixels);
        screenDensity = Math.max(160, dm.densityDpi);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private int overlayWindowType() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY;
        }
        return WindowManager.LayoutParams.TYPE_PHONE;
    }

    private void startMediaProjectionForeground() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "StudyQuiz Screen Assist",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Active while Select from Screen is ready for StudyQuiz Assist.");
            nm.createNotificationChannel(ch);
        }

        Intent openIntent = new Intent(this, HinataAssistActivity.class);
        openIntent.setAction(HinataAssistantPlugin.ACTION_HINATA_ASSIST);
        openIntent.putExtra(HinataAssistActivity.EXTRA_OPEN_MODE, HinataAssistActivity.MODE_RESUME_FROM_STICKER);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(
            this,
            NOTIFICATION_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, HinataAssistantService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(
            this,
            NOTIFICATION_ID + 1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification notif = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(getApplicationInfo().icon != 0 ? getApplicationInfo().icon : android.R.drawable.ic_btn_speak_now)
            .setContentTitle("StudyQuiz Screen Assist Active")
            .setContentText("Tap Hinata sticker anytime to ask or Select from Screen.")
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(contentPi)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Close", stopPi)
            .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else {
            startForeground(NOTIFICATION_ID, notif);
        }
        isForegroundStarted = true;
    }

    private boolean initMediaProjection(int resultCode, Intent resultData) {
        releaseMediaProjection();
        refreshDisplayMetrics();
        try {
            MediaProjectionManager mpm =
                (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            if (mpm == null) return false;
            mediaProjection = mpm.getMediaProjection(resultCode, resultData);
            if (mediaProjection == null) return false;

            mediaProjection.registerCallback(new MediaProjection.Callback() {
                @Override
                public void onStop() {
                    sHasProjection = false;
                    releaseMediaProjection();
                }
            }, mainHandler);

            imageReader = ImageReader.newInstance(screenWidth, screenHeight, PixelFormat.RGBA_8888, 2);
            virtualDisplay = mediaProjection.createVirtualDisplay(
                "HinataLiveCapture",
                screenWidth,
                screenHeight,
                screenDensity,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                imageReader.getSurface(),
                null,
                mainHandler
            );
            sHasProjection = true;
            return true;
        } catch (Throwable ignored) {
            releaseMediaProjection();
            return false;
        }
    }

    private void releaseMediaProjection() {
        sHasProjection = false;
        try {
            if (virtualDisplay != null) {
                virtualDisplay.release();
                virtualDisplay = null;
            }
        } catch (Throwable ignored) {}
        try {
            if (imageReader != null) {
                imageReader.close();
                imageReader = null;
            }
        } catch (Throwable ignored) {}
        try {
            if (mediaProjection != null) {
                mediaProjection.stop();
                mediaProjection = null;
            }
        } catch (Throwable ignored) {}
    }

    /**
     * Unframed transparent Chubby Hinata die-cut sticker (NO circular background or border!)
     * with an optional compact "Response is ready" pill floating right above it when a
     * background AI reply finishes while minimized.
     */
    private void showMinimizedSticker() {
        if (windowManager == null) return;
        if (stickerContainer != null) {
            stickerContainer.setVisibility(View.VISIBLE);
            sStickerVisible = true;
            updateResponseReadyBadgeUi(sResponseReadyPending);
            return;
        }

        refreshDisplayMetrics();

        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setGravity(Gravity.CENTER_HORIZONTAL);
        container.setBackgroundColor(Color.TRANSPARENT);
        container.setClipChildren(false);
        container.setClipToPadding(false);

        // Compact "Response is ready" neon crimson-magenta pill directly above the sticker
        TextView badge = new TextView(this);
        badge.setText("✦ Response is ready");
        badge.setTextColor(0xFFFF85B3);
        badge.setTextSize(10.5f);
        badge.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        badge.setSingleLine(true);
        badge.setGravity(Gravity.CENTER);
        badge.setPadding(dp(10), dp(4), dp(10), dp(4));
        GradientDrawable badgeBg = new GradientDrawable();
        badgeBg.setColor(0xF21E0714);
        badgeBg.setCornerRadius(dp(14));
        badgeBg.setStroke(dp(1), 0xEEFF2E7E);
        badge.setBackground(badgeBg);
        badge.setVisibility(sResponseReadyPending ? View.VISIBLE : View.GONE);
        LinearLayout.LayoutParams badgeLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        badgeLp.bottomMargin = dp(4);
        container.addView(badge, badgeLp);
        responseReadyBadgeView = badge;

        ImageView stickerImg = new ImageView(this);
        stickerImg.setBackgroundColor(Color.TRANSPARENT);
        stickerImg.setScaleType(ImageView.ScaleType.FIT_CENTER);
        int resId = getResources().getIdentifier("chubby_hinata_sticker", "drawable", getPackageName());
        if (resId != 0) {
            stickerImg.setImageResource(resId);
        } else {
            stickerImg.setImageResource(android.R.drawable.ic_btn_speak_now);
        }
        container.addView(stickerImg, new LinearLayout.LayoutParams(dp(74), dp(82)));

        stickerParams = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        );
        stickerParams.gravity = Gravity.TOP | Gravity.START;
        int initialBoxW = sResponseReadyPending ? dp(126) : dp(78);
        stickerParams.x = Math.max(dp(10), screenWidth - initialBoxW - dp(8));
        stickerParams.y = Math.round(screenHeight * 0.70f);

        container.setOnTouchListener(new View.OnTouchListener() {
            private int initialX;
            private int initialY;
            private float initialTouchX;
            private float initialTouchY;
            private boolean dragged;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        initialX = stickerParams.x;
                        initialY = stickerParams.y;
                        initialTouchX = event.getRawX();
                        initialTouchY = event.getRawY();
                        dragged = false;
                        v.animate().scaleX(0.92f).scaleY(0.92f).setDuration(90).start();
                        return true;

                    case MotionEvent.ACTION_MOVE:
                        float dx = event.getRawX() - initialTouchX;
                        float dy = event.getRawY() - initialTouchY;
                        if (!dragged && (Math.abs(dx) > dp(6) || Math.abs(dy) > dp(6))) {
                            dragged = true;
                            showDismissZone(true);
                        }
                        if (dragged) {
                            int viewW = Math.max(dp(74), container.getWidth());
                            int viewH = Math.max(dp(82), container.getHeight());
                            stickerParams.x = Math.max(0, Math.min(screenWidth - viewW, initialX + Math.round(dx)));
                            stickerParams.y = Math.max(dp(24), Math.min(screenHeight - viewH - dp(8), initialY + Math.round(dy)));
                            try {
                                windowManager.updateViewLayout(container, stickerParams);
                            } catch (Throwable ignored) {}
                        }
                        return true;

                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        v.animate().scaleX(1f).scaleY(1f).setDuration(110).start();
                        showDismissZone(false);
                        if (!dragged) {
                            // Tap sticker or "Response is ready" badge -> reopen sheet with ready response!
                            sResponseReadyPending = false;
                            HinataAssistActivity.clearResponseReadyFlag();
                            removeSticker();
                            HinataAssistantPlugin.emitOpenSheet(HinataAssistantService.this, "hinata_sticker_tap");
                        } else if (isInsideDismissZone(event.getRawX(), event.getRawY())) {
                            // Dragged onto round teal X dismiss zone -> cancel any in-flight work & recycle RAM
                            sResponseReadyPending = false;
                            HinataAssistActivity.cancelInFlightRequestFromOutside();
                            HinataAssistantPlugin.emitStickerClosed();
                            teardownAll();
                            stopSelf();
                        }
                        return true;
                }
                return false;
            }
        });

        try {
            windowManager.addView(container, stickerParams);
            stickerContainer = container;
            sStickerVisible = true;
        } catch (Throwable ignored) {
            sStickerVisible = false;
        }
    }

    private void updateResponseReadyBadgeUi(boolean show) {
        if (responseReadyBadgeView == null || stickerContainer == null || stickerParams == null) {
            return;
        }
        mainHandler.post(() -> {
            if (responseReadyBadgeView == null || stickerContainer == null || stickerParams == null) {
                return;
            }
            if (show) {
                responseReadyBadgeView.setVisibility(View.VISIBLE);
                responseReadyBadgeView.setAlpha(0f);
                responseReadyBadgeView.setScaleX(0.82f);
                responseReadyBadgeView.setScaleY(0.82f);
                responseReadyBadgeView.animate()
                    .alpha(1f)
                    .scaleX(1f)
                    .scaleY(1f)
                    .setDuration(220L)
                    .start();
                // Keep pill neatly inside right edge of screen once wider label appears
                int estPillW = dp(128);
                if (stickerParams.x + estPillW > screenWidth - dp(6)) {
                    stickerParams.x = Math.max(dp(6), screenWidth - estPillW - dp(6));
                    try {
                        windowManager.updateViewLayout(stickerContainer, stickerParams);
                    } catch (Throwable ignored) {}
                }
            } else {
                responseReadyBadgeView.setVisibility(View.GONE);
            }
        });
    }

    private boolean isInsideDismissZone(float rawX, float rawY) {
        float cx = screenWidth / 2f;
        float cy = screenHeight - dp(104);
        float dx = rawX - cx;
        float dy = rawY - cy;
        float radius = dp(78);
        return (dx * dx + dy * dy) <= (radius * radius);
    }

    /**
     * Gemini-style round teal X dismiss circle near bottom-center when dragging the Hinata sticker.
     */
    private void showDismissZone(boolean visible) {
        if (windowManager == null) return;
        if (!visible) {
            if (dismissZoneView != null) {
                try {
                    windowManager.removeView(dismissZoneView);
                } catch (Throwable ignored) {}
                dismissZoneView = null;
            }
            return;
        }

        if (dismissZoneView != null) return;

        FrameLayout zone = new FrameLayout(this);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(0xE8B91C5A);
        bg.setStroke(dp(1), 0xCCFF4D94);
        zone.setBackground(bg);

        TextView xText = new TextView(this);
        xText.setText("×");
        xText.setTextColor(Color.WHITE);
        xText.setTextSize(30f);
        xText.setGravity(Gravity.CENTER);
        zone.addView(xText, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
            dp(82),
            dp(82),
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
            PixelFormat.TRANSLUCENT
        );
        lp.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        lp.y = dp(64);

        try {
            windowManager.addView(zone, lp);
            dismissZoneView = zone;
        } catch (Throwable ignored) {}
    }

    private void removeSticker() {
        showDismissZone(false);
        if (stickerContainer != null && windowManager != null) {
            try {
                windowManager.removeView(stickerContainer);
            } catch (Throwable ignored) {}
        }
        stickerContainer = null;
        responseReadyBadgeView = null;
        sStickerVisible = false;
    }

    /**
     * Full-screen Circle OR Rectangle drag cropper with glowing blue rim & white rounded L-brackets.
     */
    private void showSelectionOverlay(@Nullable Bitmap assistBitmap) {
        if (windowManager == null) return;
        removeSelectionOverlay();
        refreshDisplayMetrics();

        activeAssistBitmap = assistBitmap;
        if (stickerContainer != null) {
            stickerContainer.setVisibility(View.GONE);
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.TRANSPARENT);

        if (assistBitmap != null && !assistBitmap.isRecycled()) {
            ImageView bgShot = new ImageView(this);
            bgShot.setImageBitmap(assistBitmap);
            bgShot.setScaleType(ImageView.ScaleType.FIT_XY);
            root.addView(bgShot, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            ));
        }

        ScreenRegionSelectorView selectorView = new ScreenRegionSelectorView(
            this,
            null
        );
        root.addView(selectorView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        TextView hint = new TextView(this);
        hint.setText("Circle or drag a box · pull any corner to resize");
        hint.setTextColor(Color.WHITE);
        hint.setTextSize(13f);
        hint.setPadding(dp(16), dp(9), dp(16), dp(9));
        GradientDrawable hintBg = new GradientDrawable();
        hintBg.setColor(0xEE1F0714);
        hintBg.setCornerRadius(dp(22));
        hintBg.setStroke(dp(1), 0xDDFF2E7E);
        hint.setBackground(hintBg);
        FrameLayout.LayoutParams hintLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | Gravity.CENTER_HORIZONTAL
        );
        hintLp.topMargin = dp(48);
        root.addView(hint, hintLp);

        LinearLayout actionBar = new LinearLayout(this);
        actionBar.setOrientation(LinearLayout.HORIZONTAL);
        actionBar.setGravity(Gravity.CENTER);

        TextView cancelBtn = new TextView(this);
        cancelBtn.setText("Cancel");
        cancelBtn.setTextColor(Color.WHITE);
        cancelBtn.setTextSize(13.5f);
        cancelBtn.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        cancelBtn.setPadding(dp(18), dp(10), dp(18), dp(10));
        GradientDrawable cancelBg = new GradientDrawable();
        cancelBg.setColor(0xEB220816);
        cancelBg.setCornerRadius(dp(22));
        cancelBg.setStroke(dp(1), 0x99FF2E7E);
        cancelBtn.setBackground(cancelBg);
        cancelBtn.setOnClickListener(v -> {
            removeSelectionOverlay();
            HinataAssistantPlugin.emitOpenSheet(HinataAssistantService.this, "select_cancelled");
        });
        LinearLayout.LayoutParams cLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        cLp.rightMargin = dp(10);
        actionBar.addView(cancelBtn, cLp);

        TextView confirmBtn = new TextView(this);
        confirmBtn.setText("✓  Use Selection");
        confirmBtn.setTextColor(Color.WHITE);
        confirmBtn.setTextSize(13.5f);
        confirmBtn.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        confirmBtn.setPadding(dp(20), dp(10), dp(20), dp(10));
        GradientDrawable confirmBg = new GradientDrawable(
            GradientDrawable.Orientation.TL_BR,
            new int[] { 0xFFFB7185, 0xFFEC4899, 0xFFA855F7 }
        );
        confirmBg.setCornerRadius(dp(22));
        confirmBtn.setBackground(confirmBg);
        confirmBtn.setVisibility(View.GONE);
        confirmBtn.setOnClickListener(v -> {
            Rect rect = selectorView.getSelectedRect();
            if (rect != null) {
                onRegionDragged(rect);
            }
        });
        actionBar.addView(confirmBtn);

        selectorView.setOnSelectionChangedListener(rect ->
            confirmBtn.setVisibility(rect != null ? View.VISIBLE : View.GONE)
        );

        FrameLayout.LayoutParams barLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        barLp.bottomMargin = dp(52);
        root.addView(actionBar, barLp);

        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            overlayWindowType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        );

        try {
            windowManager.addView(root, lp);
            selectionOverlayRoot = root;
        } catch (Throwable ignored) {
            removeSelectionOverlay();
        }
    }

    private void onRegionDragged(Rect selectedRect) {
        final Bitmap assistCopy = activeAssistBitmap;
        activeAssistBitmap = null;
        removeSelectionOverlay();

        if (assistCopy != null && !assistCopy.isRecycled()) {
            Bitmap cropped = cropBitmapToViewRect(assistCopy, selectedRect);
            assistCopy.recycle();
            deliverCroppedResult(cropped, "assist_screenshot");
            return;
        }

        mainHandler.postDelayed(() -> {
            Bitmap fullFrame = captureSingleProjectionFrame();
            if (fullFrame == null) {
                HinataAssistantPlugin.emitOpenSheet(HinataAssistantService.this, "capture_failed");
                return;
            }
            Bitmap cropped = cropBitmapToViewRect(fullFrame, selectedRect);
            if (cropped != fullFrame) {
                fullFrame.recycle();
            }
            deliverCroppedResult(cropped, "media_projection");
        }, 130L);
    }

    /**
     * Captures a guaranteed-fresh live frame of the CURRENT screen via MediaProjection AFTER
     * hiding any overlay UI and draining stale buffered frames from ImageReader, then opens
     * the interactive selector frozen cleanly on that exact live screen.
     */
    private void captureFreshLiveFrameAndShowSelector(long initialDelayMs) {
        removeSelectionOverlay();
        if (stickerContainer != null) {
            stickerContainer.setVisibility(View.GONE);
        }
        ensureProjectionMatchesDisplaySize();
        drainStaleProjectionImages();
        mainHandler.postDelayed(() -> pollAndShowLiveSelection(0), initialDelayMs);
    }

    private void pollAndShowLiveSelection(int attempt) {
        if (mediaProjection == null || imageReader == null) {
            HinataAssistantPlugin.emitOpenSheet(this, "needs_projection");
            return;
        }
        Bitmap fresh = captureSingleProjectionFrame(false);
        if (fresh != null) {
            showSelectionOverlay(fresh);
            return;
        }
        if (attempt < 5) {
            mainHandler.postDelayed(() -> pollAndShowLiveSelection(attempt + 1), 65L);
        } else {
            // Static screen didn't emit a new surface buffer yet — open transparent live overlay
            // and capture immediately on selection confirm
            showSelectionOverlay(null);
        }
    }

    private void ensureProjectionMatchesDisplaySize() {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int curW = Math.max(360, dm.widthPixels);
        int curH = Math.max(640, dm.heightPixels);
        int curD = Math.max(160, dm.densityDpi);
        if (mediaProjection == null) return;
        if (curW == screenWidth && curH == screenHeight && imageReader != null && virtualDisplay != null) {
            return;
        }
        screenWidth = curW;
        screenHeight = curH;
        screenDensity = curD;
        try {
            if (virtualDisplay != null) {
                virtualDisplay.release();
                virtualDisplay = null;
            }
        } catch (Throwable ignored) {}
        try {
            if (imageReader != null) {
                imageReader.close();
                imageReader = null;
            }
        } catch (Throwable ignored) {}
        try {
            imageReader = ImageReader.newInstance(screenWidth, screenHeight, PixelFormat.RGBA_8888, 2);
            virtualDisplay = mediaProjection.createVirtualDisplay(
                "HinataLiveCapture",
                screenWidth,
                screenHeight,
                screenDensity,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                imageReader.getSurface(),
                null,
                mainHandler
            );
        } catch (Throwable ignored) {}
    }

    private void drainStaleProjectionImages() {
        if (imageReader == null) return;
        for (int i = 0; i < 4; i++) {
            Image stale = null;
            try {
                stale = imageReader.acquireNextImage();
                if (stale == null) break;
            } catch (Throwable ignored) {
                break;
            } finally {
                if (stale != null) {
                    try {
                        stale.close();
                    } catch (Throwable ignored) {}
                }
            }
        }
    }

    private void deliverCroppedResult(@Nullable Bitmap cropped, String source) {
        String base64 = null;
        if (cropped != null && !cropped.isRecycled()) {
            // Compact high-clarity JPEG (1080px, q=78) makes AI vision upload & response noticeably faster!
            base64 = HinataAssistantPlugin.encodeBitmapJpeg(cropped, 1080, 78);
            cropped.recycle();
        }
        if (base64 != null && !base64.isEmpty()) {
            HinataAssistantPlugin.emitScreenSelected(this, base64, "image/jpeg", source);
        } else {
            HinataAssistantPlugin.emitOpenSheet(this, "crop_empty");
        }
    }

    @Nullable
    private Bitmap captureSingleProjectionFrame() {
        return captureSingleProjectionFrame(true);
    }

    @Nullable
    private Bitmap captureSingleProjectionFrame(boolean retryOnce) {
        if (imageReader == null) return null;
        Image img = null;
        try {
            img = imageReader.acquireLatestImage();
            if (img == null && retryOnce) {
                try {
                    Thread.sleep(70);
                } catch (InterruptedException ignored) {}
                img = imageReader.acquireLatestImage();
            }
            if (img == null) return null;

            Image.Plane[] planes = img.getPlanes();
            ByteBuffer buffer = planes[0].getBuffer();
            int pixelStride = planes[0].getPixelStride();
            int rowStride = planes[0].getRowStride();
            int rowPadding = rowStride - pixelStride * screenWidth;

            Bitmap raw = Bitmap.createBitmap(
                screenWidth + rowPadding / pixelStride,
                screenHeight,
                Bitmap.Config.ARGB_8888
            );
            raw.copyPixelsFromBuffer(buffer);
            Bitmap cropped = Bitmap.createBitmap(raw, 0, 0, screenWidth, screenHeight);
            if (cropped != raw) {
                raw.recycle();
            }
            return cropped;
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (img != null) {
                try {
                    img.close();
                } catch (Throwable ignored) {}
            }
        }
    }

    @Nullable
    private Bitmap cropBitmapToViewRect(Bitmap src, Rect viewRect) {
        if (src == null || src.isRecycled()) return null;
        int bw = src.getWidth();
        int bh = src.getHeight();
        if (bw <= 0 || bh <= 0 || screenWidth <= 0 || screenHeight <= 0) return src;

        float sx = (float) bw / (float) screenWidth;
        float sy = (float) bh / (float) screenHeight;

        int left = Math.max(0, Math.min(bw - 1, Math.round(viewRect.left * sx)));
        int top = Math.max(0, Math.min(bh - 1, Math.round(viewRect.top * sy)));
        int right = Math.max(left + 1, Math.min(bw, Math.round(viewRect.right * sx)));
        int bottom = Math.max(top + 1, Math.min(bh, Math.round(viewRect.bottom * sy)));

        int w = right - left;
        int h = bottom - top;
        if (w < 24 || h < 24) {
            return src;
        }
        try {
            return Bitmap.createBitmap(src, left, top, w, h);
        } catch (Throwable ignored) {
            return src;
        }
    }

    private void removeSelectionOverlay() {
        if (selectionOverlayRoot != null && windowManager != null) {
            try {
                windowManager.removeView(selectionOverlayRoot);
            } catch (Throwable ignored) {}
        }
        selectionOverlayRoot = null;
        if (activeAssistBitmap != null && !activeAssistBitmap.isRecycled()) {
            activeAssistBitmap.recycle();
        }
        activeAssistBitmap = null;
    }

    private void teardownAll() {
        removeSelectionOverlay();
        removeSticker();
        releaseMediaProjection();
        if (isForegroundStarted) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(STOP_FOREGROUND_REMOVE);
                } else {
                    stopForeground(true);
                }
            } catch (Throwable ignored) {}
            isForegroundStarted = false;
        }
    }

    /**
     * Supports freehand Circle-to-Search loops, rectangular drag selection, AND dragging
     * any of the 4 corners, 4 edges, or box interior to expand/shrink/reposition smoothly.
     */
    private static final class ScreenRegionSelectorView extends View {
        interface OnSelectionDoneListener {
            void onSelected(@Nullable Rect rect);
        }

        private static final int MODE_NONE = 0;
        private static final int MODE_DRAW = 1;
        private static final int MODE_TL = 2;
        private static final int MODE_TR = 3;
        private static final int MODE_BL = 4;
        private static final int MODE_BR = 5;
        private static final int MODE_LEFT = 6;
        private static final int MODE_RIGHT = 7;
        private static final int MODE_TOP = 8;
        private static final int MODE_BOTTOM = 9;
        private static final int MODE_MOVE = 10;

        private OnSelectionDoneListener listener;
        private final Paint scrimPaint = new Paint();
        private final Paint glowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint bracketPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint handleFillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint handleRingPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint tracePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path freehandPath = new Path();

        private float minX, minY, maxX, maxY;
        private float lastTouchX, lastTouchY;
        private int dragMode = MODE_NONE;
        private boolean hasSelection = false;

        ScreenRegionSelectorView(Context context, @Nullable OnSelectionDoneListener listener) {
            super(context);
            this.listener = listener;
            float d = context.getResources().getDisplayMetrics().density;

            scrimPaint.setColor(0x8A0D040B);

            glowPaint.setStyle(Paint.Style.STROKE);
            glowPaint.setStrokeWidth(10f * d);
            glowPaint.setColor(0x66FF2E7E);

            bracketPaint.setStyle(Paint.Style.STROKE);
            bracketPaint.setStrokeWidth(4.5f * d);
            bracketPaint.setStrokeCap(Paint.Cap.ROUND);
            bracketPaint.setStrokeJoin(Paint.Join.ROUND);
            bracketPaint.setColor(Color.WHITE);

            handleFillPaint.setStyle(Paint.Style.FILL);
            handleFillPaint.setColor(0xFFFFFFFF);

            handleRingPaint.setStyle(Paint.Style.STROKE);
            handleRingPaint.setStrokeWidth(2.5f * d);
            handleRingPaint.setColor(0xFFFF2E7E);

            tracePaint.setStyle(Paint.Style.STROKE);
            tracePaint.setStrokeWidth(3.5f * d);
            tracePaint.setStrokeCap(Paint.Cap.ROUND);
            tracePaint.setColor(0xCCFF66A3);
        }

        void setOnSelectionChangedListener(@Nullable OnSelectionDoneListener l) {
            this.listener = l;
        }

        @Nullable
        Rect getSelectedRect() {
            if (!hasSelection) return null;
            return new Rect(
                Math.max(0, Math.round(minX)),
                Math.max(0, Math.round(minY)),
                Math.min(getWidth(), Math.round(maxX)),
                Math.min(getHeight(), Math.round(maxY))
            );
        }

        private int hitTestMode(float x, float y) {
            if (!hasSelection) return MODE_DRAW;
            float d = getResources().getDisplayMetrics().density;
            float cornerHit = 42f * d;
            float edgeHit = 28f * d;

            if (dist(x, y, minX, minY) <= cornerHit) return MODE_TL;
            if (dist(x, y, maxX, minY) <= cornerHit) return MODE_TR;
            if (dist(x, y, minX, maxY) <= cornerHit) return MODE_BL;
            if (dist(x, y, maxX, maxY) <= cornerHit) return MODE_BR;

            if (Math.abs(x - minX) <= edgeHit && y >= minY && y <= maxY) return MODE_LEFT;
            if (Math.abs(x - maxX) <= edgeHit && y >= minY && y <= maxY) return MODE_RIGHT;
            if (Math.abs(y - minY) <= edgeHit && x >= minX && x <= maxX) return MODE_TOP;
            if (Math.abs(y - maxY) <= edgeHit && x >= minX && x <= maxX) return MODE_BOTTOM;

            if (x > minX && x < maxX && y > minY && y < maxY) return MODE_MOVE;
            return MODE_DRAW;
        }

        private static float dist(float x1, float y1, float x2, float y2) {
            float dx = x1 - x2;
            float dy = y1 - y2;
            return (float) Math.hypot(dx, dy);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (dragMode == MODE_NONE && !hasSelection) {
                canvas.drawRect(0, 0, getWidth(), getHeight(), scrimPaint);
                return;
            }

            float d = getResources().getDisplayMetrics().density;
            float left = Math.max(0, minX);
            float top = Math.max(0, minY);
            float right = Math.min(getWidth(), maxX);
            float bottom = Math.min(getHeight(), maxY);

            canvas.drawRect(0, 0, getWidth(), top, scrimPaint);
            canvas.drawRect(0, bottom, getWidth(), getHeight(), scrimPaint);
            canvas.drawRect(0, top, left, bottom, scrimPaint);
            canvas.drawRect(right, top, getWidth(), bottom, scrimPaint);

            if (dragMode == MODE_DRAW) {
                canvas.drawPath(freehandPath, tracePaint);
            }

            RectF box = new RectF(left, top, right, bottom);
            float r = 18f * d;
            canvas.drawRoundRect(box, r, r, glowPaint);

            float len = Math.min(28f * d, Math.min((right - left) * 0.35f, (bottom - top) * 0.35f));
            drawCornerBracket(canvas, left, top, len, r, true, true);
            drawCornerBracket(canvas, right, top, len, r, false, true);
            drawCornerBracket(canvas, left, bottom, len, r, true, false);
            drawCornerBracket(canvas, right, bottom, len, r, false, false);

            if (hasSelection) {
                float dotR = 7.5f * d;
                drawHandleDot(canvas, left, top, dotR);
                drawHandleDot(canvas, right, top, dotR);
                drawHandleDot(canvas, left, bottom, dotR);
                drawHandleDot(canvas, right, bottom, dotR);

                // Midpoint edge grab pills so user can also pull Top / Bottom / Left / Right edges smoothly
                float midX = (left + right) / 2f;
                float midY = (top + bottom) / 2f;
                float halfBar = Math.min(18f * d, (right - left) * 0.22f);
                float halfVBar = Math.min(18f * d, (bottom - top) * 0.22f);
                float barThick = 3.2f * d;
                if (halfBar > 6f * d) {
                    canvas.drawRoundRect(midX - halfBar, top - barThick, midX + halfBar, top + barThick, barThick, barThick, handleFillPaint);
                    canvas.drawRoundRect(midX - halfBar, bottom - barThick, midX + halfBar, bottom + barThick, barThick, barThick, handleFillPaint);
                }
                if (halfVBar > 6f * d) {
                    canvas.drawRoundRect(left - barThick, midY - halfVBar, left + barThick, midY + halfVBar, barThick, barThick, handleFillPaint);
                    canvas.drawRoundRect(right - barThick, midY - halfVBar, right + barThick, midY + halfVBar, barThick, barThick, handleFillPaint);
                }
            }
        }

        private void drawHandleDot(Canvas c, float cx, float cy, float radius) {
            c.drawCircle(cx, cy, radius, handleFillPaint);
            c.drawCircle(cx, cy, radius, handleRingPaint);
        }

        private void drawCornerBracket(
            Canvas c,
            float cx,
            float cy,
            float len,
            float r,
            boolean isLeft,
            boolean isTop
        ) {
            Path p = new Path();
            float sx = isLeft ? 1f : -1f;
            float sy = isTop ? 1f : -1f;
            float rad = Math.min(r, len * 0.6f);
            p.moveTo(cx + sx * len, cy);
            p.lineTo(cx + sx * rad, cy);
            p.quadTo(cx, cy, cx, cy + sy * rad);
            p.lineTo(cx, cy + sy * len);
            c.drawPath(p, bracketPaint);
        }

        @Override
        public boolean onTouchEvent(MotionEvent event) {
            float x = Math.max(0f, Math.min(getWidth(), event.getX()));
            float y = Math.max(0f, Math.min(getHeight(), event.getY()));
            float d = getResources().getDisplayMetrics().density;
            float minDim = 48f * d;

            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    dragMode = hitTestMode(x, y);
                    lastTouchX = x;
                    lastTouchY = y;
                    if (dragMode == MODE_DRAW) {
                        freehandPath.reset();
                        freehandPath.moveTo(x, y);
                        minX = maxX = x;
                        minY = maxY = y;
                        hasSelection = false;
                        if (listener != null) listener.onSelected(null);
                    }
                    invalidate();
                    return true;

                case MotionEvent.ACTION_MOVE:
                    if (dragMode == MODE_DRAW) {
                        freehandPath.lineTo(x, y);
                        minX = Math.min(minX, x);
                        maxX = Math.max(maxX, x);
                        minY = Math.min(minY, y);
                        maxY = Math.max(maxY, y);
                    } else if (dragMode == MODE_TL) {
                        minX = Math.min(x, maxX - minDim);
                        minY = Math.min(y, maxY - minDim);
                    } else if (dragMode == MODE_TR) {
                        maxX = Math.max(x, minX + minDim);
                        minY = Math.min(y, maxY - minDim);
                    } else if (dragMode == MODE_BL) {
                        minX = Math.min(x, maxX - minDim);
                        maxY = Math.max(y, minY + minDim);
                    } else if (dragMode == MODE_BR) {
                        maxX = Math.max(x, minX + minDim);
                        maxY = Math.max(y, minY + minDim);
                    } else if (dragMode == MODE_LEFT) {
                        minX = Math.min(x, maxX - minDim);
                    } else if (dragMode == MODE_RIGHT) {
                        maxX = Math.max(x, minX + minDim);
                    } else if (dragMode == MODE_TOP) {
                        minY = Math.min(y, maxY - minDim);
                    } else if (dragMode == MODE_BOTTOM) {
                        maxY = Math.max(y, minY + minDim);
                    } else if (dragMode == MODE_MOVE) {
                        float dx = x - lastTouchX;
                        float dy = y - lastTouchY;
                        float w = maxX - minX;
                        float h = maxY - minY;
                        float nextL = Math.max(0f, Math.min(getWidth() - w, minX + dx));
                        float nextT = Math.max(0f, Math.min(getHeight() - h, minY + dy));
                        minX = nextL;
                        maxX = nextL + w;
                        minY = nextT;
                        maxY = nextT + h;
                    }
                    lastTouchX = x;
                    lastTouchY = y;
                    invalidate();
                    return true;

                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    if (dragMode == MODE_DRAW) {
                        if (maxX - minX < minDim || maxY - minY < minDim) {
                            float padW = getWidth() * 0.40f;
                            float padH = getHeight() * 0.18f;
                            minX = Math.max(0f, x - padW);
                            minY = Math.max(0f, y - padH);
                            maxX = Math.min(getWidth(), x + padW);
                            maxY = Math.min(getHeight(), y + padH);
                        }
                    }
                    dragMode = MODE_NONE;
                    hasSelection = true;
                    invalidate();
                    if (listener != null) {
                        listener.onSelected(getSelectedRect());
                    }
                    return true;
            }
            return super.onTouchEvent(event);
        }
    }
}
