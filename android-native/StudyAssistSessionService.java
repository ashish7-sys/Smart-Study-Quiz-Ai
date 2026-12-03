package com.studyquiz.ai;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.service.voice.VoiceInteractionSession;
import android.service.voice.VoiceInteractionSessionService;
import androidx.annotation.Nullable;

/**
 * Handles Android Digital Assistant invocations (long-pressing the middle Home button
 * or navigation gesture bar) from ANY app, even when StudyQuiz AI is completely closed.
 *
 * Receives the current screen directly into RAM via onHandleScreenshot(Bitmap) (never saved
 * to device storage or gallery) and launches transparent HinataAssistActivity right on top
 * of the current foreground app — identical to Google Gemini / Circle to Search.
 */
public class StudyAssistSessionService extends VoiceInteractionSessionService {
    @Override
    public VoiceInteractionSession onNewSession(Bundle args) {
        return new StudyAssistSession(this);
    }

    private static final class StudyAssistSession extends VoiceInteractionSession {
        private final Handler mainHandler = new Handler(Looper.getMainLooper());
        private boolean launched = false;
        private final Runnable fallbackLaunchRunnable = new Runnable() {
            @Override
            public void run() {
                launchTransparentOverlay(null);
            }
        };

        StudyAssistSession(Context context) {
            super(context);
        }

        @Override
        public void onShow(Bundle args, int showFlags) {
            super.onShow(args, showFlags);
            launched = false;
            // Wait up to 420ms for Android OS to deliver the RAM screenshot via onHandleScreenshot().
            // If the underlying app sets FLAG_SECURE, fall back cleanly without blocking.
            mainHandler.removeCallbacks(fallbackLaunchRunnable);
            mainHandler.postDelayed(fallbackLaunchRunnable, 420L);
        }

        @Override
        public void onHandleScreenshot(@Nullable Bitmap screenshot) {
            super.onHandleScreenshot(screenshot);
            mainHandler.removeCallbacks(fallbackLaunchRunnable);
            launchTransparentOverlay(screenshot);
        }

        @Override
        public void onHide() {
            mainHandler.removeCallbacks(fallbackLaunchRunnable);
            super.onHide();
        }

        private void launchTransparentOverlay(@Nullable Bitmap screenshot) {
            if (launched) {
                return;
            }
            launched = true;

            Context ctx = getContext();
            HinataAssistantPlugin.deliverAssistLaunch(ctx, screenshot);

            try {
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
                ctx.startActivity(overlayIntent);
            } catch (Exception ignored) {
                // Best-effort launch
            }

            try {
                finish();
            } catch (Exception ignored) {
                // Session may already be finishing
            }
        }
    }
}
