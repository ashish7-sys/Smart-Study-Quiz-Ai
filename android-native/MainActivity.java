package com.studyquiz.ai;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "StudyQuizMain";
    private long lastExitBackPressMs = 0L;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FloatingOverlayPlugin.class);
        registerPlugin(HinataAssistantPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(GoogleAuthPlugin.class);
        registerPlugin(FileExporterPlugin.class);
        super.onCreate(savedInstanceState);

        // Apply verified OTA Live Web-Bundle if present & matching current native APK versionCode
        applySavedOtaWebBundleIfValid();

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

    /**
     * Checks SharedPreferences("StudyQuizOTA") for a verified downloaded web bundle.
     * - Automatically resets & cleans old bundles when a newer APK (higher versionCode) is installed.
     * - Includes a boot-failure rollback failsafe: if the bundle fails to load or crashes twice
     *   before JS marks boot healthy, clears active_bundle_path and falls back cleanly to built-in public/.
     */
    private void applySavedOtaWebBundleIfValid() {
        if (bridge == null) return;
        SharedPreferences prefs = getSharedPreferences(AppUpdaterPlugin.OTA_PREFS_NAME, Context.MODE_PRIVATE);
        String activeBundlePath = prefs.getString(AppUpdaterPlugin.KEY_ACTIVE_BUNDLE_PATH, null);
        if (activeBundlePath == null || activeBundlePath.trim().isEmpty()) {
            return;
        }

        long currentNativeCode = AppUpdaterPlugin.getInstalledNativeVersionCode(this);
        long savedNativeCode = prefs.getLong(AppUpdaterPlugin.KEY_ACTIVE_BUNDLE_NATIVE_CODE, -1L);
        File otaRoot = new File(getFilesDir(), AppUpdaterPlugin.OTA_BUNDLES_DIR_NAME);

        // If a newer native APK was installed, discard older OTA bundle and use fresh built-in assets
        if (currentNativeCode > 0L && savedNativeCode > 0L && currentNativeCode != savedNativeCode) {
            Log.i(TAG, "Detected native APK versionCode change (" + savedNativeCode + " -> " + currentNativeCode + "); resetting OTA web bundle.");
            clearOtaBundlePrefs(prefs);
            AppUpdaterPlugin.deleteRecursively(otaRoot);
            return;
        }

        // Failsafe rollback if the previous OTA boot crashed repeatedly before React became healthy
        boolean bootPending = prefs.getBoolean(AppUpdaterPlugin.KEY_OTA_BOOT_PENDING, false);
        int bootFailures = prefs.getInt(AppUpdaterPlugin.KEY_OTA_BOOT_FAILURES, 0);
        if (bootPending && bootFailures >= 2) {
            Log.w(TAG, "OTA bundle failed previous boot attempts; rolling back cleanly to built-in public/ assets.");
            clearOtaBundlePrefs(prefs);
            return;
        }

        try {
            File bundleDir = new File(activeBundlePath);
            File indexFile = new File(bundleDir, "index.html");
            String canonicalRoot = otaRoot.getCanonicalPath() + File.separator;
            String canonicalBundle = bundleDir.getCanonicalPath();

            if (!canonicalBundle.startsWith(canonicalRoot) || !bundleDir.isDirectory() || !indexFile.isFile() || indexFile.length() < 40L) {
                Log.w(TAG, "Saved OTA web bundle missing or invalid; clearing active_bundle_path.");
                clearOtaBundlePrefs(prefs);
                return;
            }

            prefs.edit()
                .putBoolean(AppUpdaterPlugin.KEY_OTA_BOOT_PENDING, true)
                .putInt(AppUpdaterPlugin.KEY_OTA_BOOT_FAILURES, bootPending ? bootFailures + 1 : 1)
                .commit();

            bridge.setServerBasePath(bundleDir.getAbsolutePath());
            Log.i(TAG, "Loaded OTA web bundle from: " + bundleDir.getAbsolutePath());
        } catch (Exception e) {
            Log.e(TAG, "Failed to apply OTA web bundle; falling back to built-in public/ assets.", e);
            clearOtaBundlePrefs(prefs);
        }
    }

    private void clearOtaBundlePrefs(SharedPreferences prefs) {
        prefs.edit()
            .remove(AppUpdaterPlugin.KEY_ACTIVE_BUNDLE_PATH)
            .remove(AppUpdaterPlugin.KEY_ACTIVE_BUNDLE_VERSION)
            .remove(AppUpdaterPlugin.KEY_ACTIVE_BUNDLE_NATIVE_CODE)
            .putBoolean(AppUpdaterPlugin.KEY_OTA_BOOT_PENDING, false)
            .putInt(AppUpdaterPlugin.KEY_OTA_BOOT_FAILURES, 0)
            .commit();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        FloatingOverlayPlugin.handleAuthDeepLink(intent);
        HinataAssistantPlugin.handleAssistIntent(intent);
    }
}
