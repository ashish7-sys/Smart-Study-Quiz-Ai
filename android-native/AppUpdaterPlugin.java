package com.studyquiz.ai;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Native Android In-App Auto-Updater & OTA Live Web-Bundle Plugin for StudyQuiz AI.
 * Supports:
 *  1) Signed APK updates via FileProvider + Android PackageInstaller when nativeVersionCode increases.
 *  2) Lightweight OTA web-bundle.zip updates (~500KB-1.5MB) downloaded silently on a background
 *     ExecutorService, extracted safely with Zip-Slip path traversal protection, verified for
 *     index.html, stored in SharedPreferences("StudyQuizOTA"), and served via Capacitor setServerBasePath.
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    static final String OTA_PREFS_NAME = "StudyQuizOTA";
    static final String KEY_ACTIVE_BUNDLE_PATH = "active_bundle_path";
    static final String KEY_ACTIVE_BUNDLE_VERSION = "active_bundle_version";
    static final String KEY_ACTIVE_BUNDLE_NATIVE_CODE = "active_bundle_native_version_code";
    static final String KEY_OTA_BOOT_PENDING = "ota_boot_pending";
    static final String KEY_OTA_BOOT_FAILURES = "ota_boot_failures";
    static final String OTA_BUNDLES_DIR_NAME = "ota_bundles";

    private static final int MAX_REDIRECTS = 8;
    private static final int CONNECT_TIMEOUT_MS = 20000;
    private static final int READ_TIMEOUT_MS = 30000;
    private static final int DOWNLOAD_BUFFER_SIZE = 16384;
    private static final int MAX_OTA_ZIP_ENTRIES = 3000;
    private static final long MAX_OTA_UNCOMPRESSED_BYTES = 64L * 1024L * 1024L; // 64 MB safety cap
    private static final int MAX_MANIFEST_BYTES = 131072; // 128 KB safety cap

    private static final Pattern SAFE_VERSION_PATTERN = Pattern.compile("^[0-9A-Za-z._-]{1,64}$");
    private static final Set<String> ALLOWED_OTA_HOSTS = new HashSet<>(Arrays.asList(
        "github.com",
        "api.github.com",
        "raw.githubusercontent.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "codeload.github.com"
    ));

    private final ExecutorService downloadExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService otaExecutor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean isDownloading = new AtomicBoolean(false);
    private final AtomicBoolean isDownloadingOta = new AtomicBoolean(false);

    @Override
    protected void handleOnDestroy() {
        downloadExecutor.shutdownNow();
        otaExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    static long getInstalledNativeVersionCode(Context ctx) {
        try {
            PackageManager pm = ctx.getPackageManager();
            PackageInfo info = pm.getPackageInfo(ctx.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return info.getLongVersionCode();
            }
            @SuppressWarnings("deprecation")
            int legacyCode = info.versionCode;
            return legacyCode;
        } catch (Exception e) {
            return 0L;
        }
    }

    static void deleteRecursively(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursively(child);
                }
            }
        }
        //noinspection ResultOfMethodCallIgnored
        target.delete();
    }

    private static boolean isAllowedOtaUrl(String rawUrl) {
        if (rawUrl == null || !rawUrl.startsWith("https://")) {
            return false;
        }
        try {
            URL parsed = new URL(rawUrl);
            if (!"https".equalsIgnoreCase(parsed.getProtocol())) {
                return false;
            }
            String host = parsed.getHost();
            return host != null && ALLOWED_OTA_HOSTS.contains(host.toLowerCase(Locale.ROOT));
        } catch (Exception e) {
            return false;
        }
    }

    private static String sanitizeVersionName(String raw) {
        if (raw == null) return null;
        String clean = raw.trim();
        if (clean.startsWith("v") || clean.startsWith("V")) {
            clean = clean.substring(1).trim();
        }
        if (clean.isEmpty() || clean.contains("..") || clean.contains("/") || clean.contains("\\")) {
            return null;
        }
        if (!SAFE_VERSION_PATTERN.matcher(clean).matches()) {
            return null;
        }
        return clean;
    }

    private boolean canInstallPackages() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return true;
        }
        try {
            return getContext().getPackageManager().canRequestPackageInstalls();
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            PackageInfo info = pm.getPackageInfo(ctx.getPackageName(), 0);
            long versionCode = getInstalledNativeVersionCode(ctx);
            JSObject res = new JSObject();
            res.put("versionName", info.versionName != null ? info.versionName : "1.0.0");
            res.put("versionCode", versionCode);
            res.put("packageName", ctx.getPackageName());
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Could not read installed app version: " + e.getMessage());
        }
    }

    @PluginMethod
    public void canRequestPackageInstalls(PluginCall call) {
        JSObject res = new JSObject();
        res.put("granted", canInstallPackages());
        call.resolve(res);
    }

    @PluginMethod
    public void requestInstallPermission(PluginCall call) {
        if (canInstallPackages()) {
            JSObject res = new JSObject();
            res.put("granted", true);
            call.resolve(res);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                startActivityForResult(call, intent, "onInstallPermissionResult");
            } catch (Exception e) {
                call.reject("Could not open Install Unknown Apps settings: " + e.getMessage());
            }
        } else {
            JSObject res = new JSObject();
            res.put("granted", true);
            call.resolve(res);
        }
    }

    @ActivityCallback
    private void onInstallPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject res = new JSObject();
        res.put("granted", canInstallPackages());
        call.resolve(res);
    }

    private void emitProgress(String stage, int percent, long downloadedBytes, long totalBytes) {
        JSObject payload = new JSObject();
        payload.put("stage", stage);
        payload.put("percent", Math.max(0, Math.min(100, percent)));
        payload.put("downloadedBytes", downloadedBytes);
        payload.put("totalBytes", totalBytes);
        notifyListeners("updateDownloadProgress", payload);
    }

    private HttpURLConnection openFollowingRedirects(String initialUrl, boolean enforceOtaHostAllowlist) throws IOException {
        String currentUrl = initialUrl;
        for (int redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
            if (currentUrl == null || !currentUrl.startsWith("https://")) {
                throw new IOException("Only secure HTTPS update URLs are allowed.");
            }
            if (enforceOtaHostAllowlist && !isAllowedOtaUrl(currentUrl)) {
                throw new IOException("Blocked untrusted OTA host URL.");
            }
            URL url = new URL(currentUrl);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestProperty("User-Agent", "StudyQuizAI-Android-Updater/1.3");
            conn.setRequestProperty(
                "Accept",
                enforceOtaHostAllowlist
                    ? "application/zip, application/json, application/octet-stream, */*"
                    : "application/vnd.android.package-archive, application/octet-stream, */*"
            );

            int code = conn.getResponseCode();
            if (
                code == HttpURLConnection.HTTP_MOVED_PERM ||
                code == HttpURLConnection.HTTP_MOVED_TEMP ||
                code == HttpURLConnection.HTTP_SEE_OTHER ||
                code == 307 ||
                code == 308
            ) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("Update server returned a redirect without a target URL.");
                }
                URL nextUrl = new URL(url, location);
                currentUrl = nextUrl.toExternalForm();
                continue;
            }
            return conn;
        }
        throw new IOException("Too many redirects while downloading update.");
    }

    private boolean isValidZipHeader(File file, long minSizeBytes) {
        if (file == null || !file.exists() || file.length() < minSizeBytes) {
            return false;
        }
        try (FileInputStream fis = new FileInputStream(file)) {
            int b0 = fis.read();
            int b1 = fis.read();
            return b0 == 0x50 && b1 == 0x4B; // 'P' 'K' ZIP magic bytes
        } catch (IOException e) {
            return false;
        }
    }

    private void extractZipSafely(File zipFile, File targetDir) throws IOException {
        if (!targetDir.exists() && !targetDir.mkdirs()) {
            throw new IOException("Could not create OTA extraction directory.");
        }
        String canonicalTarget = targetDir.getCanonicalPath();
        String canonicalTargetPrefix = canonicalTarget.endsWith(File.separator)
            ? canonicalTarget
            : canonicalTarget + File.separator;

        int entryCount = 0;
        long totalUncompressedBytes = 0L;
        byte[] buffer = new byte[DOWNLOAD_BUFFER_SIZE];

        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                entryCount++;
                if (entryCount > MAX_OTA_ZIP_ENTRIES) {
                    throw new IOException("OTA bundle exceeded maximum allowed zip entry count.");
                }

                String entryName = entry.getName();
                if (entryName == null || entryName.trim().isEmpty()) {
                    zis.closeEntry();
                    continue;
                }

                File outFile = new File(targetDir, entryName);
                String canonicalOut = outFile.getCanonicalPath();
                // Strict Zip-Slip path traversal protection
                if (!canonicalOut.equals(canonicalTarget) && !canonicalOut.startsWith(canonicalTargetPrefix)) {
                    throw new IOException("Blocked unsafe Zip-Slip path traversal entry: " + entryName);
                }

                if (entry.isDirectory()) {
                    if (!outFile.exists() && !outFile.mkdirs()) {
                        throw new IOException("Could not create directory inside OTA bundle: " + entryName);
                    }
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists() && !parent.mkdirs()) {
                        throw new IOException("Could not create parent directory inside OTA bundle.");
                    }
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int len;
                        while ((len = zis.read(buffer)) != -1) {
                            totalUncompressedBytes += len;
                            if (totalUncompressedBytes > MAX_OTA_UNCOMPRESSED_BYTES) {
                                throw new IOException("OTA bundle exceeded maximum safe uncompressed size.");
                            }
                            fos.write(buffer, 0, len);
                        }
                        fos.flush();
                    }
                }
                zis.closeEntry();
            }
        }
    }

    @PluginMethod
    public void fetchOtaManifest(PluginCall call) {
        final String manifestUrl = call.getString("url");
        if (!isAllowedOtaUrl(manifestUrl)) {
            call.reject("A valid GitHub HTTPS manifest URL is required.");
            return;
        }
        otaExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = openFollowingRedirects(manifestUrl.trim(), true);
                int responseCode = conn.getResponseCode();
                if (responseCode < 200 || responseCode >= 300) {
                    throw new IOException("OTA manifest returned HTTP " + responseCode);
                }
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int total = 0;
                try (InputStream in = new BufferedInputStream(conn.getInputStream())) {
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        total += n;
                        if (total > MAX_MANIFEST_BYTES) {
                            throw new IOException("OTA manifest exceeds 128KB safety limit.");
                        }
                        baos.write(buf, 0, n);
                    }
                }
                JSObject res = new JSObject();
                res.put("body", baos.toString(StandardCharsets.UTF_8.name()));
                call.resolve(res);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Failed to fetch OTA manifest.");
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void downloadAndApplyWebBundle(PluginCall call) {
        final String rawUrl = call.getString("url");
        final String rawVersion = call.getString("version");
        if (!isAllowedOtaUrl(rawUrl)) {
            call.reject("A valid GitHub HTTPS web-bundle.zip URL is required.");
            return;
        }
        final String safeVersion = sanitizeVersionName(rawVersion);
        if (safeVersion == null) {
            call.reject("A valid OTA web bundle version identifier is required.");
            return;
        }
        if (!isDownloadingOta.compareAndSet(false, true)) {
            call.reject("An OTA web bundle download is already in progress.");
            return;
        }

        final Context appContext = getContext().getApplicationContext();

        otaExecutor.execute(() -> {
            HttpURLConnection conn = null;
            File tmpZip = null;
            File stagingDir = null;
            try {
                File otaRoot = new File(appContext.getFilesDir(), OTA_BUNDLES_DIR_NAME);
                if (!otaRoot.exists() && !otaRoot.mkdirs()) {
                    throw new IOException("Could not create ota_bundles storage directory.");
                }

                File finalDir = new File(otaRoot, safeVersion);
                stagingDir = new File(otaRoot, safeVersion + ".tmp");
                tmpZip = new File(otaRoot, safeVersion + ".zip.part");

                deleteRecursively(stagingDir);
                if (tmpZip.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tmpZip.delete();
                }

                conn = openFollowingRedirects(rawUrl.trim(), true);
                int responseCode = conn.getResponseCode();
                if (responseCode < 200 || responseCode >= 300) {
                    throw new IOException("web-bundle.zip download failed (HTTP " + responseCode + ").");
                }

                long downloadedBytes = 0L;
                try (
                    InputStream rawIn = new BufferedInputStream(conn.getInputStream());
                    FileOutputStream out = new FileOutputStream(tmpZip)
                ) {
                    byte[] buffer = new byte[DOWNLOAD_BUFFER_SIZE];
                    int bytesRead;
                    while ((bytesRead = rawIn.read(buffer)) != -1) {
                        downloadedBytes += bytesRead;
                        if (downloadedBytes > MAX_OTA_UNCOMPRESSED_BYTES) {
                            throw new IOException("web-bundle.zip exceeded maximum safe size.");
                        }
                        out.write(buffer, 0, bytesRead);
                    }
                    out.flush();
                }

                if (!isValidZipHeader(tmpZip, 256L)) {
                    throw new IOException("Downloaded web-bundle.zip is not a valid ZIP archive.");
                }

                extractZipSafely(tmpZip, stagingDir);

                // Delete temporary zip immediately to free storage
                //noinspection ResultOfMethodCallIgnored
                tmpZip.delete();
                tmpZip = null;

                // Verify index.html exists and is non-empty before activating
                File indexHtml = new File(stagingDir, "index.html");
                if (!indexHtml.isFile() || indexHtml.length() < 40L) {
                    throw new IOException("Extracted OTA bundle is missing a valid index.html.");
                }

                // Atomically activate new version directory
                deleteRecursively(finalDir);
                if (!stagingDir.renameTo(finalDir)) {
                    throw new IOException("Could not activate extracted OTA web bundle directory.");
                }
                stagingDir = null;

                long nativeVersionCode = getInstalledNativeVersionCode(appContext);
                SharedPreferences prefs = appContext.getSharedPreferences(OTA_PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit()
                    .putString(KEY_ACTIVE_BUNDLE_PATH, finalDir.getAbsolutePath())
                    .putString(KEY_ACTIVE_BUNDLE_VERSION, safeVersion)
                    .putLong(KEY_ACTIVE_BUNDLE_NATIVE_CODE, nativeVersionCode)
                    .putBoolean(KEY_OTA_BOOT_PENDING, false)
                    .putInt(KEY_OTA_BOOT_FAILURES, 0)
                    .commit();

                // Delete older bundle folders to keep phone storage lean
                File[] existing = otaRoot.listFiles();
                if (existing != null) {
                    for (File child : existing) {
                        if (!child.getName().equals(safeVersion)) {
                            deleteRecursively(child);
                        }
                    }
                }

                JSObject res = new JSObject();
                res.put("applied", true);
                res.put("version", safeVersion);
                res.put("path", finalDir.getAbsolutePath());
                res.put("sizeBytes", downloadedBytes);
                res.put("nativeVersionCode", nativeVersionCode);
                call.resolve(res);
            } catch (Exception e) {
                if (tmpZip != null && tmpZip.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tmpZip.delete();
                }
                deleteRecursively(stagingDir);
                call.reject(e.getMessage() != null ? e.getMessage() : "Failed to apply OTA web bundle.");
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
                isDownloadingOta.set(false);
            }
        });
    }

    @PluginMethod
    public void reloadActiveWebBundle(PluginCall call) {
        try {
            Context appContext = getContext().getApplicationContext();
            SharedPreferences prefs = appContext.getSharedPreferences(OTA_PREFS_NAME, Context.MODE_PRIVATE);
            String activePath = prefs.getString(KEY_ACTIVE_BUNDLE_PATH, null);
            Bridge activeBridge = getBridge();
            Activity act = getActivity();

            if (activePath == null || activePath.trim().isEmpty() || activeBridge == null || act == null) {
                JSObject res = new JSObject();
                res.put("reloaded", false);
                call.resolve(res);
                return;
            }

            File bundleDir = new File(activePath);
            File indexFile = new File(bundleDir, "index.html");
            if (!bundleDir.isDirectory() || !indexFile.isFile() || indexFile.length() < 40L) {
                prefs.edit().remove(KEY_ACTIVE_BUNDLE_PATH).remove(KEY_ACTIVE_BUNDLE_VERSION).apply();
                call.reject("Active OTA web bundle is no longer valid.");
                return;
            }

            act.runOnUiThread(() -> {
                try {
                    activeBridge.setServerBasePath(bundleDir.getAbsolutePath());
                } catch (Exception ignored) {
                    prefs.edit().remove(KEY_ACTIVE_BUNDLE_PATH).remove(KEY_ACTIVE_BUNDLE_VERSION).apply();
                }
            });

            JSObject res = new JSObject();
            res.put("reloaded", true);
            res.put("path", bundleDir.getAbsolutePath());
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Could not reload OTA web bundle: " + e.getMessage());
        }
    }

    @PluginMethod
    public void markOtaBootHealthy(PluginCall call) {
        try {
            Context appContext = getContext().getApplicationContext();
            SharedPreferences prefs = appContext.getSharedPreferences(OTA_PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                .putBoolean(KEY_OTA_BOOT_PENDING, false)
                .putInt(KEY_OTA_BOOT_FAILURES, 0)
                .apply();
            JSObject res = new JSObject();
            res.put("marked", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Could not mark OTA boot healthy: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getActiveWebBundleInfo(PluginCall call) {
        try {
            Context appContext = getContext().getApplicationContext();
            SharedPreferences prefs = appContext.getSharedPreferences(OTA_PREFS_NAME, Context.MODE_PRIVATE);
            JSObject res = new JSObject();
            res.put("activePath", prefs.getString(KEY_ACTIVE_BUNDLE_PATH, null));
            res.put("activeVersion", prefs.getString(KEY_ACTIVE_BUNDLE_VERSION, null));
            res.put("nativeVersionCode", getInstalledNativeVersionCode(appContext));
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Could not read active OTA bundle info: " + e.getMessage());
        }
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        final String apkUrl = call.getString("url");
        if (apkUrl == null || !apkUrl.trim().startsWith("https://")) {
            call.reject("A valid HTTPS APK download URL is required.");
            return;
        }

        if (!canInstallPackages()) {
            call.reject("INSTALL_PERMISSION_REQUIRED");
            return;
        }

        if (!isDownloading.compareAndSet(false, true)) {
            call.reject("An update download is already in progress.");
            return;
        }

        final Context appContext = getContext().getApplicationContext();

        downloadExecutor.execute(() -> {
            HttpURLConnection conn = null;
            File tmpFile = null;
            try {
                emitProgress("connecting", 0, 0L, -1L);
                conn = openFollowingRedirects(apkUrl.trim(), false);
                int responseCode = conn.getResponseCode();
                if (responseCode < 200 || responseCode >= 300) {
                    throw new IOException(
                        "Update APK not reachable yet (HTTP " + responseCode + "). Please publish the signed APK to GitHub Releases."
                    );
                }

                long totalBytes = conn.getContentLengthLong();
                File updatesDir = new File(appContext.getCacheDir(), "updates");
                if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                    throw new IOException("Could not create local update cache directory.");
                }

                File finalApk = new File(updatesDir, "StudyQuiz-AI-update.apk");
                tmpFile = new File(updatesDir, "StudyQuiz-AI-update.apk.part");
                if (tmpFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tmpFile.delete();
                }

                long downloadedBytes = 0L;
                int lastEmittedPercent = -1;
                long lastEmitTimeMs = 0L;

                try (
                    InputStream rawIn = new BufferedInputStream(conn.getInputStream());
                    FileOutputStream out = new FileOutputStream(tmpFile)
                ) {
                    byte[] buffer = new byte[DOWNLOAD_BUFFER_SIZE];
                    int bytesRead;
                    while ((bytesRead = rawIn.read(buffer)) != -1) {
                        out.write(buffer, 0, bytesRead);
                        downloadedBytes += bytesRead;

                        int percent = totalBytes > 0L
                            ? (int) Math.min(99L, (downloadedBytes * 100L) / totalBytes)
                            : 0;
                        long now = System.currentTimeMillis();
                        if (percent != lastEmittedPercent || (now - lastEmitTimeMs) >= 180L) {
                            emitProgress("downloading", percent, downloadedBytes, totalBytes);
                            lastEmittedPercent = percent;
                            lastEmitTimeMs = now;
                        }
                    }
                    out.flush();
                }

                if (!isValidZipHeader(tmpFile, 102400L)) {
                    throw new IOException(
                        "Downloaded file is not a valid Android APK package. Verify the release asset URL."
                    );
                }

                if (finalApk.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    finalApk.delete();
                }
                if (!tmpFile.renameTo(finalApk)) {
                    throw new IOException("Could not finalize downloaded APK file.");
                }
                tmpFile = null;

                emitProgress("installing", 100, downloadedBytes, totalBytes > 0L ? totalBytes : downloadedBytes);

                Uri contentUri = FileProvider.getUriForFile(
                    appContext,
                    appContext.getPackageName() + ".fileprovider",
                    finalApk
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                Activity act = getActivity();
                if (act != null && !act.isFinishing()) {
                    act.runOnUiThread(() -> {
                        try {
                            act.startActivity(installIntent);
                        } catch (Exception e) {
                            appContext.startActivity(installIntent);
                        }
                    });
                } else {
                    appContext.startActivity(installIntent);
                }

                JSObject res = new JSObject();
                res.put("installedTriggered", true);
                res.put("sizeBytes", downloadedBytes);
                res.put("filePath", finalApk.getAbsolutePath());
                call.resolve(res);
            } catch (Exception e) {
                if (tmpFile != null && tmpFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tmpFile.delete();
                }
                call.reject(e.getMessage() != null ? e.getMessage() : "Failed to download and install update.");
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
                isDownloading.set(false);
            }
        });
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.trim().startsWith("https://")) {
            call.reject("A valid HTTPS URL is required.");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject res = new JSObject();
            res.put("opened", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Could not open browser URL: " + e.getMessage());
        }
    }
}
