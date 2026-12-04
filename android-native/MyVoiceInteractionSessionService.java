package com.studyquiz.ai;

import android.app.ActivityOptions;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.service.voice.VoiceInteractionSession;
import android.service.voice.VoiceInteractionSessionService;
import androidx.annotation.Nullable;

/**
 * VoiceInteractionSessionService that instantiates MyVoiceInteractionSession whenever
 * the user long-presses the Home button / navigation gesture pill from any app.
 */
public class MyVoiceInteractionSessionService extends VoiceInteractionSessionService {
    @Override
    public VoiceInteractionSession onNewSession(Bundle args) {
        return new MyVoiceInteractionSession(this);
    }

    private static final class MyVoiceInteractionSession extends VoiceInteractionSession {
        private static final long SCREENSHOT_WAIT_TIMEOUT_MS = 450L;
        private static final long SESSION_FINISH_DELAY_MS = 160L;

        private final Handler mainHandler = new Handler(Looper.getMainLooper());
        private boolean overlayLaunched = false;
        private boolean isShowing = false;
        @Nullable
        private Bitmap earlyScreenshot = null;

        private final Runnable fallbackLaunchRunnable = new Runnable() {
            @Override
            public void run() {
                launchScreenOverlay(null);
            }
        };

        private final Runnable finishSessionRunnable = new Runnable() {
            @Override
            public void run() {
                try {
                    finish();
                } catch (Throwable ignored) {
                    // Session may already be finished
                }
            }
        };

        MyVoiceInteractionSession(Context context) {
            super(context);
        }

        @Override
        public void onPrepareShow(Bundle args, int showFlags) {
            super.onPrepareShow(args, showFlags);
            // Disable the default empty VoiceInteractionSession window so transparent
            // HinataAssistActivity opens directly over the current app without any blank flash.
            setUiEnabled(false);
        }

        @Override
        public void onShow(@Nullable Bundle args, int showFlags) {
            super.onShow(args, showFlags);
            isShowing = true;
            overlayLaunched = false;
            mainHandler.removeCallbacks(fallbackLaunchRunnable);
            mainHandler.removeCallbacks(finishSessionRunnable);

            // If onHandleScreenshot already delivered a bitmap before onShow, launch immediately.
            if (earlyScreenshot != null && !earlyScreenshot.isRecycled()) {
                Bitmap bmp = earlyScreenshot;
                earlyScreenshot = null;
                launchScreenOverlay(bmp);
                return;
            }

            boolean expectingScreenshot = (showFlags & SHOW_WITH_SCREENSHOT) != 0;
            if (!expectingScreenshot) {
                // Screenshot disabled by user/system settings — launch overlay immediately.
                launchScreenOverlay(null);
                return;
            }

            // Wait briefly for Android OS to deliver the RAM screenshot via onHandleScreenshot().
            // If the foreground app sets FLAG_SECURE or omits the bitmap, launch cleanly on timeout.
            mainHandler.postDelayed(fallbackLaunchRunnable, SCREENSHOT_WAIT_TIMEOUT_MS);
        }

        @Override
        public void onHandleScreenshot(@Nullable Bitmap screenshot) {
            super.onHandleScreenshot(screenshot);
            mainHandler.removeCallbacks(fallbackLaunchRunnable);

            if (!isShowing && !overlayLaunched) {
                // Handle OEMs that invoke onHandleScreenshot slightly before onShow.
                earlyScreenshot = screenshot;
                return;
            }

            if (overlayLaunched) {
                // If fallback already launched before a late screenshot arrived, still refresh
                // the cached RAM screenshot so "Select from Screen" can use it instantly.
                if (screenshot != null && !screenshot.isRecycled()) {
                    HinataAssistantPlugin.deliverAssistLaunch(getContext(), screenshot);
                }
                return;
            }

            launchScreenOverlay(screenshot);
        }

        @Override
        public void onHide() {
            isShowing = false;
            mainHandler.removeCallbacks(fallbackLaunchRunnable);
            super.onHide();
        }

        @Override
        public void onDestroy() {
            isShowing = false;
            earlyScreenshot = null;
            mainHandler.removeCallbacks(fallbackLaunchRunnable);
            mainHandler.removeCallbacks(finishSessionRunnable);
            super.onDestroy();
        }

        private void launchScreenOverlay(@Nullable Bitmap screenshot) {
            if (overlayLaunched) {
                return;
            }
            overlayLaunched = true;
            mainHandler.removeCallbacks(fallbackLaunchRunnable);

            Context ctx = getContext();
            HinataAssistantPlugin.deliverAssistLaunch(ctx, screenshot);

            Intent overlayIntent = new Intent(ctx, HinataAssistActivity.class);
            overlayIntent.setAction(HinataAssistantPlugin.ACTION_HINATA_ASSIST);
            overlayIntent.putExtra(HinataAssistantPlugin.EXTRA_LAUNCHED_FROM_ASSIST, true);
            overlayIntent.putExtra(HinataAssistActivity.EXTRA_OPEN_MODE, HinataAssistActivity.MODE_ASSIST_FRESH);
            overlayIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
                    | Intent.FLAG_ACTIVITY_NO_ANIMATION
            );

            boolean started = false;

            // Preferred on Android 14+ (API 34+): use VoiceInteractionSession.startAssistantActivity
            // with explicit Background Activity Launch opt-in so Samsung One UI / Android 14-16
            // never blocks opening the overlay when StudyQuiz AI is closed.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                try {
                    ActivityOptions opts = ActivityOptions.makeBasic();
                    opts.setPendingIntentBackgroundActivityStartMode(
                        ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                    );
                    startAssistantActivity(overlayIntent, opts.toBundle());
                    started = true;
                } catch (Throwable ignored) {
                    started = false;
                }
            }

            // Standard VoiceInteractionSession assistant launch path (Android 8+)
            if (!started && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    startAssistantActivity(overlayIntent);
                    started = true;
                } catch (Throwable ignored) {
                    started = false;
                }
            }

            // Final fallback for older devices or if session window state rejects startAssistantActivity
            if (!started) {
                try {
                    ctx.startActivity(overlayIntent);
                } catch (Throwable ignored) {
                    // Never crash the system assistant process
                }
            }

            // Allow ActivityTaskManager a brief window to complete the assistant launch
            // before tearing down the VoiceInteractionSession.
            mainHandler.postDelayed(finishSessionRunnable, SESSION_FINISH_DELAY_MS);
        }
    }
}
