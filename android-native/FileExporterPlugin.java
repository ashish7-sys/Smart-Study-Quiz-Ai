package com.studyquiz.ai;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Capacitor bridge for reliable PDF, Markdown, and JSON Backup exports
 * and native text sharing inside Android System WebView (where navigator.share
 * and <a href="blob:..." download> silently fail).
 */
@CapacitorPlugin(name = "FileExporter")
public class FileExporterPlugin extends Plugin {
    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();

    private static String sanitizeFilename(String raw) {
        String base = (raw == null || raw.trim().isEmpty()) ? "studyquiz-export.bin" : raw.trim();
        base = base.replaceAll("[^a-zA-Z0-9._-]", "_");
        while (base.startsWith(".")) {
            base = base.substring(1);
        }
        if (base.isEmpty()) {
            return "studyquiz-export.bin";
        }
        return base.length() > 96 ? base.substring(0, 96) : base;
    }

    @PluginMethod
    public void saveAndShareFile(PluginCall call) {
        final String filename = sanitizeFilename(call.getString("filename", "studyquiz-export.pdf"));
        final String mimeType = call.getString("mimeType", "application/octet-stream");
        final String base64Data = call.getString("base64Data", "");
        final String shareTitle = call.getString("shareTitle", filename);
        final String shareText = call.getString("shareText", "");
        final boolean saveToDownloads = Boolean.TRUE.equals(call.getBoolean("saveToDownloads", true));
        final boolean openShareSheet = Boolean.TRUE.equals(call.getBoolean("openShareSheet", true));

        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("Export data is empty.");
            return;
        }

        final Context ctx = getContext();
        if (ctx == null) {
            call.reject("Android context unavailable.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            try {
                byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
                if (bytes == null || bytes.length == 0) {
                    call.reject("Decoded file content is empty.");
                    return;
                }

                // 1. Write to app cache/exports (covered by Capacitor FileProvider <cache-path path="." />)
                File exportsDir = new File(ctx.getCacheDir(), "exports");
                if (!exportsDir.exists() && !exportsDir.mkdirs()) {
                    call.reject("Could not create export cache directory.");
                    return;
                }

                // Clean stale exports older than 24h to keep app cache lean
                File[] existing = exportsDir.listFiles();
                if (existing != null) {
                    long cutoff = System.currentTimeMillis() - (24L * 60L * 60L * 1000L);
                    for (File oldFile : existing) {
                        if (oldFile.isFile() && oldFile.lastModified() < cutoff) {
                            //noinspection ResultOfMethodCallIgnored
                            oldFile.delete();
                        }
                    }
                }

                File cacheFile = new File(exportsDir, filename);
                try (FileOutputStream fos = new FileOutputStream(cacheFile)) {
                    fos.write(bytes);
                    fos.flush();
                }

                // 2. Also save directly to Downloads/StudyQuizAI on Android 10+ via MediaStore (zero storage permission needed)
                boolean savedToDownloads = false;
                if (saveToDownloads && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    try {
                        ContentResolver resolver = ctx.getContentResolver();
                        ContentValues values = new ContentValues();
                        values.put(MediaStore.Downloads.DISPLAY_NAME, filename);
                        values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                        values.put(
                            MediaStore.Downloads.RELATIVE_PATH,
                            Environment.DIRECTORY_DOWNLOADS + File.separator + "StudyQuizAI"
                        );
                        values.put(MediaStore.Downloads.IS_PENDING, 1);

                        Uri downloadUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                        if (downloadUri != null) {
                            try (OutputStream out = resolver.openOutputStream(downloadUri)) {
                                if (out != null) {
                                    out.write(bytes);
                                    out.flush();
                                }
                            }
                            values.clear();
                            values.put(MediaStore.Downloads.IS_PENDING, 0);
                            resolver.update(downloadUri, values, null, null);
                            savedToDownloads = true;
                        }
                    } catch (Exception ignored) {
                        // Cache share sheet still succeeds even if MediaStore insert is blocked
                    }
                }

                final Uri contentUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    cacheFile
                );
                final boolean finalSavedToDownloads = savedToDownloads;

                if (openShareSheet && getActivity() != null) {
                    getActivity().runOnUiThread(() -> {
                        try {
                            Intent shareIntent = new Intent(Intent.ACTION_SEND);
                            shareIntent.setType(mimeType);
                            shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                            shareIntent.putExtra(Intent.EXTRA_SUBJECT, shareTitle);
                            if (shareText != null && !shareText.isEmpty()) {
                                shareIntent.putExtra(Intent.EXTRA_TEXT, shareText);
                            }
                            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                            Intent chooser = Intent.createChooser(shareIntent, shareTitle);
                            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            ctx.startActivity(chooser);

                            JSObject ret = new JSObject();
                            ret.put("ok", true);
                            ret.put("shared", true);
                            ret.put("savedToDownloads", finalSavedToDownloads);
                            ret.put("filename", filename);
                            call.resolve(ret);
                        } catch (Exception uiErr) {
                            call.reject("Could not open Android share sheet: " + uiErr.getMessage());
                        }
                    });
                } else {
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("shared", false);
                    ret.put("savedToDownloads", finalSavedToDownloads);
                    ret.put("filename", filename);
                    call.resolve(ret);
                }
            } catch (Exception err) {
                call.reject("File export failed: " + err.getMessage());
            }
        });
    }

    @PluginMethod
    public void shareText(PluginCall call) {
        final String title = call.getString("title", "StudyQuiz AI");
        final String text = call.getString("text", "");
        if (text == null || text.trim().isEmpty()) {
            call.reject("Nothing to share.");
            return;
        }
        final Context ctx = getContext();
        if (ctx == null || getActivity() == null) {
            call.reject("Android activity unavailable.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Intent.ACTION_SEND);
                intent.setType("text/plain");
                intent.putExtra(Intent.EXTRA_SUBJECT, title);
                intent.putExtra(Intent.EXTRA_TEXT, text);
                Intent chooser = Intent.createChooser(intent, title);
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(chooser);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("shared", true);
                call.resolve(ret);
            } catch (Exception err) {
                call.reject("Share failed: " + err.getMessage());
            }
        });
    }
}
