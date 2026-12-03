package com.studyquiz.ai;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private long lastExitBackPressMs = 0L;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FloatingOverlayPlugin.class);
        registerPlugin(HinataAssistantPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(GoogleAuthPlugin.class);
        registerPlugin(FileExporterPlugin.class);
        super.onCreate(savedInstanceState);
        FloatingOverlayPlugin.handleAuthDeepLink(getIntent());
        HinataAssistantPlugin.handleAssistIntent(getIntent());

        // Edge-to-edge safe inset padding on Android 15/16 (targetSdkVersion 36) so status bar,
        // navigation bar, and soft keyboard (IME) never overlap sticky headers or chat inputs.
        View contentRoot = findViewById(android.R.id.content);
        if (contentRoot != null) {
            ViewCompat.setOnApplyWindowInsetsListener(contentRoot, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                int bottomInset = Math.max(bars.bottom, ime.bottom);
                view.setPadding(bars.left, bars.top, bars.right, bottomInset);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentRoot);
        }

        // Hardware / gesture Back button handler bridged to React modals & sub-tabs
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge == null || bridge.getWebView() == null) {
                    finish();
                    return;
                }
                bridge.getWebView().evaluateJavascript(
                    "(function(){ try { return typeof window.__studyquizHandleAndroidBack === 'function' ? window.__studyquizHandleAndroidBack() : 'exit'; } catch(e) { return 'exit'; } })();",
                    result -> {
                        String cleaned = result == null ? "" : result.replace("\"", "").trim();
                        if ("handled".equals(cleaned)) {
                            return;
                        }
                        long now = System.currentTimeMillis();
                        if (now - lastExitBackPressMs < 2000L) {
                            finish();
                        } else {
                            lastExitBackPressMs = now;
                            Toast.makeText(
                                MainActivity.this,
                                "Press back again to exit StudyQuiz AI",
                                Toast.LENGTH_SHORT
                            ).show();
                        }
                    }
                );
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        FloatingOverlayPlugin.handleAuthDeepLink(intent);
        HinataAssistantPlugin.handleAssistIntent(intent);
    }
}
