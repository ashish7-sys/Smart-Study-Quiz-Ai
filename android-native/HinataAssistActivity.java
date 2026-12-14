package com.studyquiz.ai;

import android.Manifest;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.text.Spannable;
import android.text.SpannableStringBuilder;
import android.text.TextUtils;
import android.text.style.BackgroundColorSpan;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import android.text.style.TypefaceSpan;
import android.text.style.UnderlineSpan;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.view.Window;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.LinearInterpolator;
import android.view.animation.OvershootInterpolator;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkInfo;
import java.io.IOException;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native Transparent Overlay Activity triggered directly by Android's Digital Assistant
 * (VoiceInteractionSession -> Home button / gesture bar long-press) from ANY app,
 * even when StudyQuiz AI is completely closed.
 *
 * Mirrors the exact Gemini Circle-to-Search workflow:
 * 1. Opens transparently over the foreground app (never flashes main app UI).
 * 2. Lets the user draw a circle or rectangle over the RAM screenshot (white rounded L-brackets)
 *    and attaches the cropped thumbnail directly inside the "Ask Hinata" bar.
 * 3. Includes a dedicated "Select from Screen" button to select another region anytime without
 *    closing and long-pressing the Home button again.
 * 4. Calls StudyQuiz AI backend (/api/assistant/screen-ask) for rich colored, highlighted &
 *    underlined answers, AND supports real-time Gemini 3.8 Live API voice via /ws/live-assistant.
 * 5. Floating "Minimise" pill collapses cleanly to the unframed Chubby Hinata sticker (NO circle!).
 * 6. Strict RAM-only privacy: zero gallery writes; recycles all bitmaps immediately when closed.
 */
public class HinataAssistActivity extends Activity {
    public static final String EXTRA_OPEN_MODE = "hinata_open_mode";
    public static final String EXTRA_CROPPED_BASE64 = "hinata_cropped_base64";
    public static final String MODE_ASSIST_FRESH = "assist_fresh";
    public static final String MODE_RESUME_FROM_STICKER = "resume_sticker";
    public static final String MODE_CROPPED_IMAGE = "cropped_image";

    public static final int MAX_POPUP_IMAGES = 10;

    private static final int REQ_MEDIA_PROJECTION = 49021;
    private static final int REQ_RECORD_AUDIO = 49022;
    private static final int REQ_OVERLAY_FOR_MINIMISE = 49023;
    private static final int REQ_OVERLAY_FOR_SELECT = 49024;
    private static final int REQ_PICK_GALLERY_IMAGE = 49025;
    private static final MediaType JSON_MEDIA = MediaType.parse("application/json; charset=utf-8");

    // In-RAM session history & up to 10 attached images preserved while minimized to Chubby Hinata sticker!
    private static final List<SessionTurn> sSessionTurns = new ArrayList<>();
    private static final List<String> sStagedImagesBase64 = new ArrayList<>();
    private static volatile String sPreExtractedImageSignature = null;
    private static volatile String sPreExtractedImageContext = null;
    private static volatile Call sActivePreExtractCall = null;
    private static volatile String sWarmConnectedApiBase = null;
    private static volatile long sLastPrewarmMs = 0L;

    private static final Handler sMainHandler = new Handler(Looper.getMainLooper());
    // Use HTTP/1.1 + generous timeouts + retryOnConnectionFailure to prevent Cloudflare/Render
    // HTTP/2 GOAWAY/RST_STREAM EOFExceptions & cold-start SocketTimeoutExceptions on mobile networks.
    private static final OkHttpClient sHttpClient = new OkHttpClient.Builder()
        .connectTimeout(45, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .writeTimeout(45, TimeUnit.SECONDS)
        .callTimeout(150, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .protocols(Collections.singletonList(Protocol.HTTP_1_1))
        .build();
    private static final OkHttpClient sHealthClient = new OkHttpClient.Builder()
        .connectTimeout(35, TimeUnit.SECONDS)
        .readTimeout(40, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .protocols(Collections.singletonList(Protocol.HTTP_1_1))
        .build();
    private static volatile boolean sRequestInFlight = false;
    private static volatile boolean sRequestCancelled = false;
    private static volatile boolean sResponseReadyUnread = false;
    private static volatile String sThinkingStatusText = "Just a sec...";
    private static volatile String sSavedDraftPrompt = "";
    private static volatile boolean sExplainWithDrawingEnabled = false;
    private static volatile Call sActiveHttpCall = null;
    private static volatile WeakReference<HinataAssistActivity> sActiveActivityRef = new WeakReference<>(null);

    private static final class SessionTurn {
        final String role; // "user" | "assistant"
        final String text;
        @Nullable final String imageBase64;
        final List<String> imagesBase64;

        SessionTurn(String role, String text) {
            this(role, text, Collections.emptyList());
        }

        SessionTurn(String role, String text, @Nullable String singleImageBase64) {
            this(
                role,
                text,
                (singleImageBase64 != null && !singleImageBase64.isEmpty())
                    ? Collections.singletonList(singleImageBase64)
                    : Collections.emptyList()
            );
        }

        SessionTurn(String role, String text, @Nullable List<String> imagesList) {
            this.role = role;
            this.text = text;
            List<String> copy = new ArrayList<>();
            if (imagesList != null) {
                for (String b64 : imagesList) {
                    if (b64 != null && !b64.isEmpty() && copy.size() < MAX_POPUP_IMAGES) {
                        copy.add(b64);
                    }
                }
            }
            this.imagesBase64 = Collections.unmodifiableList(copy);
            this.imageBase64 = copy.isEmpty() ? null : copy.get(0);
        }
    }

    private static List<String> getStagedImagesSnapshot() {
        synchronized (sSessionTurns) {
            return new ArrayList<>(sStagedImagesBase64);
        }
    }

    private static boolean isStagedImagesEmpty() {
        synchronized (sSessionTurns) {
            return sStagedImagesBase64.isEmpty();
        }
    }

    private static String computeImagesSignature(List<String> images) {
        if (images == null || images.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        sb.append(images.size()).append(':');
        for (String b64 : images) {
            if (b64 == null) continue;
            int len = b64.length();
            sb.append(len).append('_');
            if (len > 32) {
                sb.append(b64.substring(0, 16)).append(b64.substring(len - 16));
            } else {
                sb.append(b64);
            }
            sb.append('|');
        }
        return sb.toString();
    }

    public static void clearSessionState() {
        synchronized (sSessionTurns) {
            sSessionTurns.clear();
            sStagedImagesBase64.clear();
            sPreExtractedImageSignature = null;
            sPreExtractedImageContext = null;
        }
        Call preCall = sActivePreExtractCall;
        sActivePreExtractCall = null;
        if (preCall != null) {
            try {
                preCall.cancel();
            } catch (Throwable ignored) {}
        }
        sResponseReadyUnread = false;
        sSavedDraftPrompt = "";
        sExplainWithDrawingEnabled = false;
        sSelectedActionMode = ACTION_MODE_NONE;
    }

    public static void clearResponseReadyFlag() {
        sResponseReadyUnread = false;
    }

    public static void cancelInFlightRequestFromOutside() {
        sRequestCancelled = true;
        Call call = sActiveHttpCall;
        sActiveHttpCall = null;
        if (call != null) {
            try {
                call.cancel();
            } catch (Throwable ignored) {}
        }
        sRequestInFlight = false;
        sResponseReadyUnread = false;
    }

    private final Handler mainHandler = sMainHandler;
    private final OkHttpClient httpClient = sHttpClient;

    private Bitmap localAssistBitmap;
    private boolean isInitialFreshScreenStillCurrent = false;
    private boolean isSelectingOnScreen = false;
    private boolean isAdjustingCropSelection = false;
    private boolean isMinimizing = false;
    private boolean isHandingOffToApp = false;
    private boolean isPickingGalleryImage = false;
    private boolean wasAnswerCardVisible = false;
    private int currentImeBottomInset = 0;
    private int rawWindowImeBottomInset = 0;
    private int currentSystemBottomInset = 0;
    private boolean pendingInputFocusOnWindowGain = false;

    // Action pill selected state (turns selected pill vibrant Neon Purple!)
    private static final int ACTION_MODE_NONE = 0;
    private static final int ACTION_MODE_SELECT_SCREEN = 1;
    private static volatile int sSelectedActionMode = ACTION_MODE_NONE;

    // UI views
    private FrameLayout rootLayout;
    private View entranceGlowView;
    private ImageView frozenBgImageView;
    private CircleOrRectCropView cropOverlayView;
    private TextView cropHintView;
    private LinearLayout cropConfirmBar;
    private TextView cropConfirmBtn;
    private LinearLayout bottomColumn;
    private LinearLayout floatingPillsRow;
    private LinearLayout topBarRow;
    private View topBarSpacer;
    private LinearLayout selectAgainPillBtn;
    private LinearLayout selectScreenPillBtn;
    private LinearLayout askInAppPillBtn;
    private LinearLayout askInAppTopPillBtn;
    private LinearLayout talkLivePillBtn;
    private LinearLayout drawExplainPillBtn;
    private TextView drawExplainBadgeView;
    private LinearLayout minimisePillBtn;
    private TextView minimisePillLabel;
    private FrameLayout answerCardContainer;
    private FrameLayout smartboardCardContainer;
    private WebView smartboardWebView;
    private boolean isSmartboardOverlayOpen = false;
    private boolean smartboardPageReady = false;
    private String pendingSmartboardPayloadJson = null;
    private String lastSmartboardPrompt = "";
    private List<String> lastSmartboardImages = Collections.emptyList();
    private Runnable refreshDrawToggleUiRunnable;
    private ScrollView answerScrollView;
    private LinearLayout answerMessagesList;
    private FrameLayout ttsSpeakerBtn;
    private SpeakerIconView ttsSpeakerIcon;
    private int lastKnownKeyboardInsetPx = 0;
    private ViewTreeObserver.OnGlobalLayoutListener keyboardGlobalLayoutListener;

    // Thinking bar ("Just a sec...") with animated Warp Scan laser effect
    private FrameLayout thinkingBar;
    private WarpScanOverlayView thinkingWarpScanView;
    private TextView thinkLabelView;

    // Prompt bar ("ASK for anything you want •") + Multi-image attachment strip (up to 10 images!)
    private LinearLayout promptCard;
    private LinearLayout stagedImagesContainer;
    private TextView stagedImagesCountLabel;
    private HorizontalScrollView thumbStripScroll;
    private LinearLayout thumbStripRow;
    private EditText promptInput;
    private FrameLayout liveMicBtn;
    private MicIconView liveMicIcon;
    private StylishSendButtonView sendBtn;

    // TTS
    private TextToSpeech textToSpeech;
    private boolean ttsReady = false;
    private boolean ttsSpeaking = false;

    // Gemini 3.8 Live API real-time voice WebSocket + 16kHz AudioRecord / 24kHz AudioTrack
    private WebSocket liveWebSocket;
    private volatile boolean liveActive = false;
    private AudioRecord audioRecord;
    private AudioTrack audioTrack;
    private Thread micCaptureThread;
    private final StringBuilder liveTranscriptBuilder = new StringBuilder();
    private TextView activeLiveTranscriptView;

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        try {
            getWindow().clearFlags(
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                    | WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM
            );
        } catch (Throwable ignored) {}
        getWindow().setSoftInputMode(
            WindowManager.LayoutParams.SOFT_INPUT_STATE_HIDDEN
                | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        );
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
        }

        sActiveActivityRef = new WeakReference<>(this);
        sResponseReadyUnread = false;

        // Pre-connect & warm up StudyQuiz AI immediately on popup launch so 0ms is wasted when user presses Send!
        prewarmServerStatic(getApplicationContext());

        // Hide any floating Hinata sticker & clear badge while the overlay sheet is open
        if (HinataAssistantService.isStickerVisible()) {
            try {
                Intent hideIntent = new Intent(this, HinataAssistantService.class);
                hideIntent.setAction(HinataAssistantService.ACTION_HIDE_STICKER);
                startService(hideIntent);
            } catch (Throwable ignored) {}
        }

        initTextToSpeech();
        buildOverlayUi();
        handleLaunchIntent(getIntent());
    }

    /**
     * Connects to StudyQuiz AI the exact instant the popup opens (or when Home button is held),
     * using the shared sHttpClient connection pool so a warm keep-alive TLS socket is ready
     * BEFORE the student finishes typing or selecting images!
     */
    public static void prewarmServerStatic(@Nullable Context context) {
        if (context == null) return;
        long now = System.currentTimeMillis();
        if (now - sLastPrewarmMs < 8_000L && sWarmConnectedApiBase != null) {
            return;
        }
        sLastPrewarmMs = now;
        final Context appCtx = context.getApplicationContext();
        final String storedBase = HinataAssistantPlugin.getStoredApiBaseUrl(appCtx);

        List<String> candidates = new ArrayList<>();
        if (HinataAssistantPlugin.isValidPublicHttpsUrl(sWarmConnectedApiBase)) {
            candidates.add(sWarmConnectedApiBase);
        }
        if (HinataAssistantPlugin.isValidPublicHttpsUrl(storedBase) && !candidates.contains(storedBase)) {
            candidates.add(storedBase);
        }
        if (!candidates.contains(HinataAssistantPlugin.DEFAULT_API_BASE_URL)) {
            candidates.add(HinataAssistantPlugin.DEFAULT_API_BASE_URL);
        }
        if (!candidates.contains(HinataAssistantPlugin.FALLBACK_API_BASE_URL)) {
            candidates.add(HinataAssistantPlugin.FALLBACK_API_BASE_URL);
        }

        for (final String candidate : candidates) {
            new Thread(() -> {
                try {
                    Request req = new Request.Builder()
                        .url(candidate + "/api/assistant/prewarm")
                        .header("Accept", "application/json")
                        .get()
                        .build();
                    try (Response resp = sHttpClient.newCall(req).execute()) {
                        String bodyStr = resp.body() != null ? resp.body().string().trim() : "";
                        if (resp.isSuccessful() && bodyStr.startsWith("{")) {
                            sWarmConnectedApiBase = candidate;
                            HinataAssistantPlugin.saveStoredApiBaseUrl(appCtx, candidate);
                            return;
                        }
                    }
                    // Fallback health check for servers without /api/assistant/prewarm
                    Request healthReq = new Request.Builder()
                        .url(candidate + "/api/health")
                        .header("Accept", "application/json")
                        .get()
                        .build();
                    try (Response resp2 = sHttpClient.newCall(healthReq).execute()) {
                        String bodyStr2 = resp2.body() != null ? resp2.body().string().trim() : "";
                        if (resp2.isSuccessful() && bodyStr2.startsWith("{")) {
                            if (sWarmConnectedApiBase == null) {
                                sWarmConnectedApiBase = candidate;
                                HinataAssistantPlugin.saveStoredApiBaseUrl(appCtx, candidate);
                            }
                        }
                    }
                } catch (Throwable ignored) {}
            }, "HinataFastPreConnect").start();
        }
    }

    /**
     * Pre-extracts attached image vision context in the background while the user is typing their question,
     * so pressing Send delivers an almost instantaneous answer!
     */
    private void startBackgroundPreExtractionForStagedImages() {
        final List<String> snapshot = getStagedImagesSnapshot();
        final String sig = computeImagesSignature(snapshot);
        if (snapshot.isEmpty() || sig.isEmpty()) {
            synchronized (sSessionTurns) {
                sPreExtractedImageSignature = null;
                sPreExtractedImageContext = null;
            }
            return;
        }
        if (sig.equals(sPreExtractedImageSignature) && sPreExtractedImageContext != null) {
            return;
        }

        Call prevCall = sActivePreExtractCall;
        if (prevCall != null) {
            try {
                prevCall.cancel();
            } catch (Throwable ignored) {}
        }

        synchronized (sSessionTurns) {
            sPreExtractedImageSignature = sig;
            sPreExtractedImageContext = null;
        }

        final Context appCtx = getApplicationContext();
        new Thread(() -> {
            try {
                String base = sWarmConnectedApiBase != null
                    ? sWarmConnectedApiBase
                    : HinataAssistantPlugin.getStoredApiBaseUrl(appCtx);
                JSONObject payload = new JSONObject();
                JSONArray imgsArr = new JSONArray();
                for (int i = 0; i < snapshot.size(); i++) {
                    JSONObject imgObj = new JSONObject();
                    imgObj.put("mimeType", "image/jpeg");
                    imgObj.put("data", snapshot.get(i));
                    imgObj.put("label", "Popup Image #" + (i + 1));
                    imgsArr.put(imgObj);
                }
                payload.put("images", imgsArr);
                payload.put("prompt", "Extract all visible questions, options, formulas, diagrams, and text accurately.");

                Request req = new Request.Builder()
                    .url(base + "/api/chat/extract-images")
                    .header("Accept", "application/json")
                    .post(RequestBody.create(payload.toString(), JSON_MEDIA))
                    .build();
                Call call = sHttpClient.newCall(req);
                sActivePreExtractCall = call;
                try (Response resp = call.execute()) {
                    String bodyStr = resp.body() != null ? resp.body().string().trim() : "";
                    if (resp.isSuccessful() && bodyStr.startsWith("{")) {
                        JSONObject json = new JSONObject(bodyStr);
                        String extractedText = json.optString("extractedText", "").trim();
                        if (!extractedText.isEmpty()) {
                            synchronized (sSessionTurns) {
                                if (sig.equals(sPreExtractedImageSignature)) {
                                    sPreExtractedImageContext = extractedText;
                                }
                            }
                        }
                    }
                }
            } catch (Throwable ignored) {}
        }, "HinataBgVisionPreExtract").start();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        sActiveActivityRef = new WeakReference<>(this);
        sResponseReadyUnread = false;
        try {
            getWindow().clearFlags(
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                    | WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM
            );
        } catch (Throwable ignored) {}
        prewarmServerStatic(getApplicationContext());
        handleLaunchIntent(intent);
    }

    @Override
    protected void onDestroy() {
        if (sActiveActivityRef.get() == this) {
            sActiveActivityRef = new WeakReference<>(null);
        }
        if (rootLayout != null && keyboardGlobalLayoutListener != null) {
            try {
                rootLayout.getViewTreeObserver().removeOnGlobalLayoutListener(keyboardGlobalLayoutListener);
            } catch (Throwable ignored) {}
            keyboardGlobalLayoutListener = null;
        }
        if (thinkingWarpScanView != null) {
            thinkingWarpScanView.setScanning(false);
        }
        stopLiveVoice();
        // CRITICAL: Only cancel an in-flight AI request on FULL CLOSE — NEVER when minimizing to sticker!
        if (!isMinimizing && !isPickingGalleryImage) {
            cancelActiveRequest();
        }
        if (textToSpeech != null) {
            try {
                textToSpeech.stop();
                textToSpeech.shutdown();
            } catch (Throwable ignored) {}
            textToSpeech = null;
        }
        destroySmartboardWebView();
        recycleLocalBitmap();
        if (!isMinimizing && !isPickingGalleryImage && !isHandingOffToApp) {
            // Strict privacy & memory cleanup: clear RAM screenshot & temporary session on full close
            HinataAssistantPlugin.clearAssistMemory();
        }
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus || isFinishing() || isDestroyed()) return;
        try {
            getWindow().clearFlags(
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                    | WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM
            );
        } catch (Throwable ignored) {}
        if (pendingInputFocusOnWindowGain && !isSelectingOnScreen && !sRequestInFlight) {
            pendingInputFocusOnWindowGain = false;
            mainHandler.post(this::focusPromptInputForTyping);
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (isSelectingOnScreen) {
            exitScreenSelectionMode();
            return;
        }
        if (isSmartboardOverlayOpen) {
            closeInOverlaySmartboard(true);
            return;
        }
        synchronized (sSessionTurns) {
            if (!sSessionTurns.isEmpty() || sRequestInFlight || liveActive) {
                minimiseToHinataSticker();
                return;
            }
        }
        closeCompletely();
    }

    private void hideSoftKeyboard() {
        pendingInputFocusOnWindowGain = false;
        try {
            if (promptInput != null) {
                promptInput.clearFocus();
            }
            if (rootLayout != null) {
                rootLayout.requestFocus();
            }
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            View tokenView = getCurrentFocus();
            if (tokenView == null) {
                tokenView = promptInput != null ? promptInput : rootLayout;
            }
            if (imm != null && tokenView != null) {
                imm.hideSoftInputFromWindow(tokenView.getWindowToken(), 0);
            }
        } catch (Throwable ignored) {}
    }

    private void saveDraftPromptBeforeTransition() {
        try {
            if (promptInput != null && promptInput.getText() != null) {
                sSavedDraftPrompt = promptInput.getText().toString();
            }
        } catch (Throwable ignored) {}
    }

    private void restoreSavedDraftPromptIfAny() {
        try {
            if (promptInput == null) return;
            String saved = sSavedDraftPrompt != null ? sSavedDraftPrompt : "";
            String current = promptInput.getText() != null ? promptInput.getText().toString() : "";
            if (!saved.isEmpty() && current.isEmpty()) {
                promptInput.setText(saved);
                promptInput.setSelection(saved.length());
            }
        } catch (Throwable ignored) {}
    }

    /**
     * Ensures tapping the text box or returning from "Select from Screen" / Gallery ALWAYS
     * focuses promptInput and binds an active IME InputConnection cleanly without focus loss.
     */
    private void focusPromptInputForTyping() {
        if (isFinishing() || isDestroyed() || promptInput == null) return;
        if (isSelectingOnScreen) {
            exitScreenSelectionMode();
        }
        try {
            getWindow().clearFlags(
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                    | WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM
            );
            getWindow().setSoftInputMode(
                WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
                    | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
            );
        } catch (Throwable ignored) {}
        try {
            View currentFocused = getCurrentFocus();
            if (currentFocused != null && currentFocused != promptInput) {
                currentFocused.clearFocus();
            }
            promptInput.setEnabled(true);
            promptInput.setFocusable(true);
            promptInput.setFocusableInTouchMode(true);
            promptInput.setCursorVisible(true);
            promptInput.requestFocus();
            promptInput.requestFocusFromTouch();
            if (promptInput.getText() != null) {
                promptInput.setSelection(promptInput.getText().length());
            }
            if (!hasWindowFocus()) {
                pendingInputFocusOnWindowGain = true;
            }
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                imm.restartInput(promptInput);
                imm.showSoftInput(promptInput, InputMethodManager.SHOW_IMPLICIT);
            }
        } catch (Throwable ignored) {}

        promptInput.postDelayed(() -> {
            try {
                if (promptInput != null && !isFinishing() && !isDestroyed()
                    && !isSelectingOnScreen && !sRequestInFlight) {
                    if (!promptInput.hasFocus()) {
                        View focusedNow = getCurrentFocus();
                        if (focusedNow != null && focusedNow != promptInput) {
                            focusedNow.clearFocus();
                        }
                        promptInput.requestFocus();
                        promptInput.requestFocusFromTouch();
                        if (promptInput.getText() != null) {
                            promptInput.setSelection(promptInput.getText().length());
                        }
                    }
                    if (!hasWindowFocus()) {
                        pendingInputFocusOnWindowGain = true;
                        return;
                    }
                    InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                    if (imm != null) {
                        imm.showSoftInput(promptInput, 0);
                    }
                }
            } catch (Throwable ignored) {}
        }, 85L);
    }

    /**
     * Scrolls the answer sheet to the bottom WITHOUT calling ScrollView.fullScroll(FOCUS_DOWN),
     * because fullScroll() steals keyboard focus onto selectable message TextViews inside the list.
     */
    private void scrollAnswerToBottomWithoutStealingFocus() {
        if (answerScrollView == null || answerMessagesList == null) return;
        answerScrollView.post(() -> {
            if (answerScrollView == null || answerMessagesList == null) return;
            int contentBottom = answerMessagesList.getBottom() + answerScrollView.getPaddingBottom();
            int maxScrollY = Math.max(0, contentBottom - answerScrollView.getHeight());
            answerScrollView.scrollTo(0, maxScrollY);
        });
    }

    private void updateSheetHeightForCurrentViewport() {
        if (answerCardContainer == null || rootLayout == null) return;
        int screenH = getResources().getDisplayMetrics().heightPixels;
        int ideal75H = Math.max(dp(320), Math.round(screenH * 0.75f) - dp(156));
        int rootH = rootLayout.getHeight();
        int effectiveBottomInset = Math.max(currentImeBottomInset, currentSystemBottomInset);
        int availableAboveKeyboard = rootH > 0
            ? Math.max(dp(120), rootH - effectiveBottomInset - dp(168))
            : ideal75H;
        int targetH = currentImeBottomInset > dp(80)
            ? Math.min(ideal75H, availableAboveKeyboard)
            : ideal75H;
        ViewGroup.LayoutParams lp = answerCardContainer.getLayoutParams();
        if (lp != null && lp.height != targetH) {
            lp.height = targetH;
            answerCardContainer.setLayoutParams(lp);
        }
    }

    private void recycleLocalBitmap() {
        if (frozenBgImageView != null) {
            frozenBgImageView.setImageBitmap(null);
        }
        if (localAssistBitmap != null && !localAssistBitmap.isRecycled()) {
            try {
                localAssistBitmap.recycle();
            } catch (Throwable ignored) {}
        }
        localAssistBitmap = null;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private void initTextToSpeech() {
        try {
            textToSpeech = new TextToSpeech(this, status -> {
                if (status == TextToSpeech.SUCCESS && textToSpeech != null) {
                    ttsReady = true;
                    try {
                        textToSpeech.setLanguage(new Locale("en", "IN"));
                    } catch (Throwable ignored) {}
                }
            });
        } catch (Throwable ignored) {}
    }

    private void handleLaunchIntent(@Nullable Intent intent) {
        String mode = intent != null ? intent.getStringExtra(EXTRA_OPEN_MODE) : MODE_ASSIST_FRESH;
        if (mode == null) mode = MODE_ASSIST_FRESH;

        if (MODE_CROPPED_IMAGE.equals(mode) && intent != null) {
            isInitialFreshScreenStillCurrent = false;
            recycleLocalBitmap();
            HinataAssistantPlugin.clearCachedAssistBitmapOnly();
            exitScreenSelectionMode();
            String croppedB64 = intent.getStringExtra(EXTRA_CROPPED_BASE64);
            if (croppedB64 != null && !croppedB64.isEmpty()) {
                attachCroppedBase64(croppedB64);
            }
            // Prevent updateChromeVisibility() from calling hideSoftKeyboard() when returning to an existing chat
            synchronized (sSessionTurns) {
                wasAnswerCardVisible = !sSessionTurns.isEmpty();
            }
            pendingInputFocusOnWindowGain = true;
            renderSessionTurns();
            refreshCroppedChipFromState();
            restoreSavedDraftPromptIfAny();
            updateChromeVisibility();
            // Restore normal focusability + open keyboard after returning from 1st/2nd/Nth live screen crop!
            mainHandler.postDelayed(this::focusPromptInputForTyping, 180L);
            return;
        }

        if (MODE_RESUME_FROM_STICKER.equals(mode)) {
            // User switched apps/scrolled while minimized -> never reuse initial screenshot!
            isInitialFreshScreenStillCurrent = false;
            recycleLocalBitmap();
            HinataAssistantPlugin.clearCachedAssistBitmapOnly();
            exitScreenSelectionMode();
            if (thinkLabelView != null) {
                thinkLabelView.setText(sThinkingStatusText);
            }
            renderSessionTurns();
            refreshCroppedChipFromState();
            restoreSavedDraftPromptIfAny();
            hideSoftKeyboard();
            return;
        }

        // Fresh Home-button Assist launch: consume fresh RAM screenshot ONCE for immediate selection!
        // Reset ALL toggle buttons so NOTHING starts pre-selected on a fresh pop-up launch!
        sExplainWithDrawingEnabled = false;
        sSelectedActionMode = ACTION_MODE_NONE;
        closeInOverlaySmartboard(false);
        if (refreshDrawToggleUiRunnable != null) {
            refreshDrawToggleUiRunnable.run();
        }
        cancelActiveRequest();
        recycleLocalBitmap();
        localAssistBitmap = HinataAssistantPlugin.consumeFreshAssistBitmapCopy();
        isInitialFreshScreenStillCurrent = (localAssistBitmap != null && !localAssistBitmap.isRecycled());
        synchronized (sSessionTurns) {
            sSessionTurns.clear();
            sStagedImagesBase64.clear();
            sPreExtractedImageSignature = null;
            sPreExtractedImageContext = null;
        }
        sSavedDraftPrompt = "";
        refreshCroppedChipFromState();
        renderSessionTurns();
        hideSoftKeyboard();

        if (isInitialFreshScreenStillCurrent) {
            // Show subtle transparent interactive crop layer immediately so user can circle/drag right away,
            // while keeping the floating neon pills + "Ask Hinata" bar visible below
            enterScreenSelectionMode(true);
        } else {
            exitScreenSelectionMode();
        }
        playPopupEntranceAnimation();
    }

    private void buildOverlayUi() {
        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(0x550D030A);
        rootLayout.setClipChildren(false);
        rootLayout.setClipToPadding(false);
        // Prevent EditText from automatically grabbing focus and popping the keyboard on launch/reply
        rootLayout.setFocusable(true);
        rootLayout.setFocusableInTouchMode(true);

        // 1. Frozen RAM screenshot backdrop (only visible during screen selection)
        frozenBgImageView = new ImageView(this);
        frozenBgImageView.setScaleType(ImageView.ScaleType.FIT_XY);
        frozenBgImageView.setVisibility(View.GONE);
        rootLayout.addView(frozenBgImageView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Tap outside backdrop to dismiss/minimise when not cropping.
        // CRITICAL FIX: Never cut/close the popup if the keyboard is open or if the user has attached images/draft text!
        View outsideScrim = new View(this);
        outsideScrim.setBackgroundColor(Color.TRANSPARENT);
        outsideScrim.setOnClickListener(v -> {
            if (isSelectingOnScreen) return;
            // If soft keyboard is currently open, tapping outside only hides the keyboard — NEVER closes the popup!
            if (lastKnownKeyboardInsetPx > dp(80) || currentImeBottomInset > dp(80)) {
                hideSoftKeyboard();
                return;
            }
            hideSoftKeyboard();
            boolean hasDraftText = promptInput != null
                && promptInput.getText() != null
                && !promptInput.getText().toString().trim().isEmpty();
            boolean hasAttachedImages = !isStagedImagesEmpty();
            synchronized (sSessionTurns) {
                if (!sSessionTurns.isEmpty() || sRequestInFlight || liveActive || hasAttachedImages || hasDraftText) {
                    minimiseToHinataSticker();
                } else {
                    closeCompletely();
                }
            }
        });
        rootLayout.addView(outsideScrim, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // 2. Interactive Circle / Rectangle Screen Cropper (adjustable 4-corner + 4-edge + move handles!)
        cropOverlayView = new CircleOrRectCropView(this, this::onCropSelectionChanged);
        cropOverlayView.setVisibility(View.GONE);
        rootLayout.addView(cropOverlayView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Top floating hint chip while selecting/resizing on screen
        cropHintView = new TextView(this);
        cropHintView.setText("Circle or drag a box · pull any corner or edge to resize");
        cropHintView.setTextColor(Color.WHITE);
        cropHintView.setTextSize(12.5f);
        cropHintView.setTypeface(Typeface.DEFAULT_BOLD);
        cropHintView.setPadding(dp(16), dp(8), dp(16), dp(8));
        GradientDrawable cropHintBg = new GradientDrawable();
        cropHintBg.setColor(0xEE1F0714);
        cropHintBg.setCornerRadius(dp(22));
        cropHintBg.setStroke(dp(1), 0xDDFF2E7E);
        cropHintView.setBackground(cropHintBg);
        cropHintView.setVisibility(View.GONE);
        FrameLayout.LayoutParams cropHintLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | Gravity.CENTER_HORIZONTAL
        );
        cropHintLp.topMargin = dp(48);
        rootLayout.addView(cropHintView, cropHintLp);

        // Floating Cancel + ✓ Use Selection confirm bar shown once user draws/adjusts a box!
        cropConfirmBar = new LinearLayout(this);
        cropConfirmBar.setOrientation(LinearLayout.HORIZONTAL);
        cropConfirmBar.setGravity(Gravity.CENTER);
        cropConfirmBar.setVisibility(View.GONE);

        TextView cropCancelBtn = new TextView(this);
        cropCancelBtn.setText("Cancel");
        cropCancelBtn.setTextColor(Color.WHITE);
        cropCancelBtn.setTextSize(13.5f);
        cropCancelBtn.setTypeface(Typeface.DEFAULT_BOLD);
        cropCancelBtn.setPadding(dp(18), dp(10), dp(18), dp(10));
        GradientDrawable cropCancelBg = new GradientDrawable();
        cropCancelBg.setColor(0xEB220816);
        cropCancelBg.setCornerRadius(dp(22));
        cropCancelBg.setStroke(dp(1), 0x99FF2E7E);
        cropCancelBtn.setBackground(cropCancelBg);
        cropCancelBtn.setOnClickListener(v -> exitScreenSelectionMode());
        LinearLayout.LayoutParams cropCancelLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        cropCancelLp.rightMargin = dp(10);
        cropConfirmBar.addView(cropCancelBtn, cropCancelLp);

        cropConfirmBtn = new TextView(this);
        cropConfirmBtn.setText("✓  Use Selection");
        cropConfirmBtn.setTextColor(Color.WHITE);
        cropConfirmBtn.setTextSize(13.5f);
        cropConfirmBtn.setTypeface(Typeface.DEFAULT_BOLD);
        cropConfirmBtn.setPadding(dp(20), dp(10), dp(20), dp(10));
        GradientDrawable cropConfirmBg = new GradientDrawable(
            GradientDrawable.Orientation.TL_BR,
            new int[] { 0xFFFB7185, 0xFFEC4899, 0xFFA855F7 }
        );
        cropConfirmBg.setCornerRadius(dp(22));
        cropConfirmBtn.setBackground(cropConfirmBg);
        cropConfirmBtn.setVisibility(View.GONE);
        cropConfirmBtn.setOnClickListener(v -> {
            Rect selected = cropOverlayView != null ? cropOverlayView.getSelectedRect() : null;
            if (selected != null) {
                onLocalScreenRegionSelected(selected);
            }
        });
        cropConfirmBar.addView(cropConfirmBtn);

        FrameLayout.LayoutParams cropBarLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        cropBarLp.bottomMargin = dp(52);
        rootLayout.addView(cropConfirmBar, cropBarLp);

        // 3. Bottom floating stack (Top Neon Pills + Neon Crimson Answer Card + Action Pills + Thinking / Prompt bar)
        bottomColumn = new LinearLayout(this);
        bottomColumn.setOrientation(LinearLayout.VERTICAL);
        bottomColumn.setClipChildren(false);
        bottomColumn.setClipToPadding(false);
        // Consume touches inside bottomColumn so taps near the prompt bar NEVER leak through to outsideScrim!
        bottomColumn.setClickable(true);
        bottomColumn.setPadding(dp(10), dp(8), dp(10), dp(14));
        FrameLayout.LayoutParams bottomLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM
        );
        rootLayout.addView(bottomColumn, bottomLp);

        // Top floating row above Answer Card (Android-responsive):
        // [Select from Screen] + [ASK IN APP] share remaining width while [Minimise] is ALWAYS pinned on the right!
        topBarRow = new LinearLayout(this);
        topBarRow.setOrientation(LinearLayout.HORIZONTAL);
        topBarRow.setGravity(Gravity.CENTER_VERTICAL);
        topBarRow.setClipChildren(false);
        topBarRow.setClipToPadding(false);
        LinearLayout.LayoutParams topRowLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        topRowLp.bottomMargin = dp(8);
        topBarRow.setLayoutParams(topRowLp);
        topBarRow.setVisibility(View.GONE);

        selectAgainPillBtn = buildCompactNeonPillButton(new ScanCropIconView(this), "Select from Screen");
        // Always capture the CURRENT live screen when user taps Select from Screen above the Answer/Smartboard Card!
        selectAgainPillBtn.setOnClickListener(v -> {
            if (isSmartboardOverlayOpen) {
                closeInOverlaySmartboard(false);
            }
            setSelectedActionMode(ACTION_MODE_SELECT_SCREEN);
            triggerSelectFromScreen(true);
        });
        LinearLayout.LayoutParams selectAgainLp = new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1.35f
        );
        selectAgainLp.rightMargin = dp(6);
        topBarRow.addView(selectAgainPillBtn, selectAgainLp);

        askInAppTopPillBtn = buildCompactNeonPillButton(new OpenInAppIconView(this), "ASK IN APP");
        askInAppTopPillBtn.setOnClickListener(v -> {
            if (isSmartboardOverlayOpen) {
                String sbPrompt = lastSmartboardPrompt != null ? lastSmartboardPrompt : "";
                List<String> sbImages = lastSmartboardImages != null ? lastSmartboardImages : Collections.emptyList();
                closeInOverlaySmartboard(false);
                openInAppAiChatInternal(sbPrompt, sbImages, false);
            } else {
                openInAppAiChat();
            }
        });
        LinearLayout.LayoutParams askTopLp = new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1.0f
        );
        askTopLp.rightMargin = dp(6);
        topBarRow.addView(askInAppTopPillBtn, askTopLp);

        topBarSpacer = new View(this);
        topBarSpacer.setVisibility(View.GONE);
        topBarRow.addView(topBarSpacer, new LinearLayout.LayoutParams(0, dp(1), 1f));

        minimisePillBtn = buildCompactNeonPillButton(new SparkleIconView(this, Color.WHITE), "Minimise");
        minimisePillBtn.setContentDescription("Minimise");
        if (minimisePillBtn.getChildCount() > 1 && minimisePillBtn.getChildAt(1) instanceof TextView) {
            minimisePillLabel = (TextView) minimisePillBtn.getChildAt(1);
        }
        minimisePillBtn.setOnClickListener(v -> minimiseToHinataSticker());
        // Weight = 0 guarantees Android ALWAYS reserves full width for Minimise on the right edge!
        topBarRow.addView(minimisePillBtn, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        bottomColumn.addView(topBarRow);

        // Draggable Floating Neon Crimson-Magenta Frosted-Glass Answer Card (~75% screen height from bottom!)
        answerCardContainer = new FrameLayout(this);
        answerCardContainer.setClipChildren(false);
        answerCardContainer.setClipToPadding(false);
        answerCardContainer.setClickable(true);
        answerCardContainer.setBackground(new NeonCrimsonGlassDrawable(this, 26f, false, true));
        int screenH = getResources().getDisplayMetrics().heightPixels;
        int targetSheetCardH = Math.max(dp(340), Math.round(screenH * 0.75f) - dp(164));
        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            targetSheetCardH
        );
        cardLp.bottomMargin = dp(10);
        answerCardContainer.setLayoutParams(cardLp);
        answerCardContainer.setVisibility(View.GONE);

        LinearLayout cardInner = new LinearLayout(this);
        cardInner.setOrientation(LinearLayout.VERTICAL);
        cardInner.setPadding(dp(18), dp(14), dp(18), dp(14));

        // Centered grab handle bar (drag down to Minimise to Chubby Hinata sticker!)
        View grabHandle = new View(this);
        GradientDrawable handleBg = new GradientDrawable();
        handleBg.setColor(0x99C4B5C8);
        handleBg.setCornerRadius(dp(4));
        grabHandle.setBackground(handleBg);
        LinearLayout.LayoutParams handleLp = new LinearLayout.LayoutParams(dp(44), dp(4));
        handleLp.gravity = Gravity.CENTER_HORIZONTAL;
        handleLp.bottomMargin = dp(12);
        grabHandle.setLayoutParams(handleLp);
        setupDragDownToMinimise(grabHandle);
        cardInner.addView(grabHandle);

        answerScrollView = new ScrollView(this);
        answerScrollView.setVerticalScrollBarEnabled(false);
        answerScrollView.setFocusable(false);
        answerScrollView.setFocusableInTouchMode(false);
        answerScrollView.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
        answerMessagesList = new LinearLayout(this);
        answerMessagesList.setOrientation(LinearLayout.VERTICAL);
        answerMessagesList.setPadding(0, 0, 0, dp(42));
        answerScrollView.addView(answerMessagesList, new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        cardInner.addView(answerScrollView, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            0,
            1f
        ));

        answerCardContainer.addView(cardInner, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Floating circular glowing crimson-glass TTS Speaker button in bottom-right of Answer Card
        ttsSpeakerBtn = new FrameLayout(this);
        ttsSpeakerBtn.setBackground(new NeonCrimsonGlassDrawable(this, 22f, true, false));
        ttsSpeakerBtn.setClickable(true);
        ttsSpeakerBtn.setContentDescription("Read answer aloud");
        ttsSpeakerIcon = new SpeakerIconView(this);
        FrameLayout.LayoutParams spkIconLp = new FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER);
        ttsSpeakerBtn.addView(ttsSpeakerIcon, spkIconLp);
        ttsSpeakerBtn.setOnClickListener(v -> toggleSpeakLastAnswer());
        FrameLayout.LayoutParams spkLp = new FrameLayout.LayoutParams(dp(46), dp(46), Gravity.BOTTOM | Gravity.END);
        spkLp.rightMargin = dp(14);
        spkLp.bottomMargin = dp(14);
        answerCardContainer.addView(ttsSpeakerBtn, spkLp);

        bottomColumn.addView(answerCardContainer);

        // In-Overlay 90%-Height Dark Purple/Navy AI Smartboard Container (runs right inside the Pop-Up — NEVER launches MainActivity!)
        smartboardCardContainer = new FrameLayout(this);
        smartboardCardContainer.setClickable(true);
        GradientDrawable sbFrameBg = new GradientDrawable();
        sbFrameBg.setColor(0xFF0A0720);
        sbFrameBg.setCornerRadius(dp(24));
        sbFrameBg.setStroke(dp(1), 0x88A855F7);
        smartboardCardContainer.setBackground(sbFrameBg);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            smartboardCardContainer.setClipToOutline(true);
        }
        int targetSmartboardH = Math.max(dp(420), Math.round(screenH * 0.90f) - dp(76));
        LinearLayout.LayoutParams sbLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            targetSmartboardH
        );
        sbLp.bottomMargin = dp(4);
        smartboardCardContainer.setLayoutParams(sbLp);
        smartboardCardContainer.setVisibility(View.GONE);
        bottomColumn.addView(smartboardCardContainer);

        // Floating Neon Action Pills above prompt bar (Android-fitted full-width row):
        // Talk Live cleanly above; primary row has [Select from Screen] (LEFT) + [ASK IN APP] (RIGHT)
        floatingPillsRow = new LinearLayout(this);
        floatingPillsRow.setOrientation(LinearLayout.VERTICAL);
        floatingPillsRow.setClipChildren(false);
        floatingPillsRow.setClipToPadding(false);
        LinearLayout.LayoutParams pillsLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        pillsLp.bottomMargin = dp(10);
        floatingPillsRow.setLayoutParams(pillsLp);

        talkLivePillBtn = buildCompactNeonPillButton(new MicIconView(this), "Talk Live");
        LinearLayout.LayoutParams talkLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        talkLp.bottomMargin = dp(8);
        talkLivePillBtn.setLayoutParams(talkLp);
        talkLivePillBtn.setOnClickListener(v -> toggleLiveVoice());
        floatingPillsRow.addView(talkLivePillBtn);

        // "Explain Step by step with drawing" toggle pill directly ABOVE Select from Screen / ASK IN APP
        drawExplainPillBtn = new LinearLayout(this);
        drawExplainPillBtn.setOrientation(LinearLayout.HORIZONTAL);
        drawExplainPillBtn.setGravity(Gravity.CENTER_VERTICAL);
        drawExplainPillBtn.setPadding(dp(12), dp(8), dp(12), dp(8));
        LinearLayout.LayoutParams drawLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        drawLp.bottomMargin = dp(8);
        drawExplainPillBtn.setLayoutParams(drawLp);

        TextView drawLabel = new TextView(this);
        drawLabel.setText("✏ Explain Step by step with drawing");
        drawLabel.setTextColor(Color.WHITE);
        drawLabel.setTextSize(12.5f);
        drawLabel.setTypeface(Typeface.DEFAULT_BOLD);
        drawLabel.setSingleLine(true);
        drawLabel.setEllipsize(TextUtils.TruncateAt.END);
        drawLabel.setLayoutParams(new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1.0f
        ));
        drawExplainPillBtn.addView(drawLabel);

        drawExplainBadgeView = new TextView(this);
        drawExplainBadgeView.setTextSize(10.5f);
        drawExplainBadgeView.setTypeface(Typeface.DEFAULT_BOLD);
        drawExplainBadgeView.setPadding(dp(8), dp(3), dp(8), dp(3));
        drawExplainPillBtn.addView(drawExplainBadgeView);

        Runnable refreshDrawToggleUi = () -> {
            GradientDrawable pillBg = new GradientDrawable();
            pillBg.setCornerRadius(dp(14));
            GradientDrawable badgeBg = new GradientDrawable();
            badgeBg.setCornerRadius(dp(8));
            if (sExplainWithDrawingEnabled) {
                // Soft Crimson / Red-Pink active glass matching the Device Assistant pop-up buttons
                pillBg.setColor(0xE6BE185D);
                pillBg.setStroke(dp(1), 0xFFFF7AA2);
                badgeBg.setColor(0xFFFFE4E6);
                drawExplainBadgeView.setText("ON");
                drawExplainBadgeView.setTextColor(0xFF4C0519);
            } else {
                // Soft Red-Pink dark glass idle state matching Talk Live / Select from Screen / ASK IN APP
                pillBg.setColor(0xCC2C0B1C);
                pillBg.setStroke(dp(1), 0x88FF2E7E);
                badgeBg.setColor(0x33FF6B9D);
                drawExplainBadgeView.setText("OFF");
                drawExplainBadgeView.setTextColor(0xFFFFE4E6);
            }
            drawExplainPillBtn.setBackground(pillBg);
            drawExplainBadgeView.setBackground(badgeBg);
        };
        refreshDrawToggleUiRunnable = refreshDrawToggleUi;
        refreshDrawToggleUi.run();
        drawExplainPillBtn.setOnClickListener(v -> {
            sExplainWithDrawingEnabled = !sExplainWithDrawingEnabled;
            refreshDrawToggleUi.run();
        });
        floatingPillsRow.addView(drawExplainPillBtn);

        LinearLayout primaryPillRow = new LinearLayout(this);
        primaryPillRow.setOrientation(LinearLayout.HORIZONTAL);
        primaryPillRow.setClipChildren(false);
        primaryPillRow.setClipToPadding(false);
        primaryPillRow.setLayoutParams(new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        selectScreenPillBtn = buildCompactNeonPillButton(new ScanCropIconView(this), "Select from Screen");
        LinearLayout.LayoutParams p1Lp = new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1.28f
        );
        p1Lp.rightMargin = dp(8);
        selectScreenPillBtn.setLayoutParams(p1Lp);
        selectScreenPillBtn.setOnClickListener(v -> {
            setSelectedActionMode(ACTION_MODE_SELECT_SCREEN);
            triggerSelectFromScreen(false);
        });
        primaryPillRow.addView(selectScreenPillBtn);

        askInAppPillBtn = buildCompactNeonPillButton(new OpenInAppIconView(this), "ASK IN APP");
        LinearLayout.LayoutParams p2Lp = new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1.0f
        );
        askInAppPillBtn.setLayoutParams(p2Lp);
        askInAppPillBtn.setOnClickListener(v -> openInAppAiChat());
        primaryPillRow.addView(askInAppPillBtn);

        floatingPillsRow.addView(primaryPillRow);
        bottomColumn.addView(floatingPillsRow);

        // Compact "Just a sec..." Neon Thinking Bar WITH Animated Warp Scan Laser Sweep!
        // STRICT FIXED HEIGHT (dp(66)) so Warp Scan runs ONLY inside this compact pill bar, NEVER full-screen!
        final int thinkingBarHeightPx = dp(66);
        thinkingBar = new FrameLayout(this);
        thinkingBar.setBackground(new NeonCrimsonGlassDrawable(this, 32f, false, false));
        thinkingBar.setClipChildren(true);
        thinkingBar.setClipToPadding(true);
        thinkingBar.setVisibility(View.GONE);
        LinearLayout.LayoutParams thinkingBarLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            thinkingBarHeightPx
        );
        thinkingBar.setLayoutParams(thinkingBarLp);

        thinkingWarpScanView = new WarpScanOverlayView(this, 32f);
        thinkingBar.addView(thinkingWarpScanView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            thinkingBarHeightPx
        ));

        LinearLayout thinkingInnerRow = new LinearLayout(this);
        thinkingInnerRow.setOrientation(LinearLayout.HORIZONTAL);
        thinkingInnerRow.setGravity(Gravity.CENTER_VERTICAL);
        thinkingInnerRow.setPadding(dp(18), 0, dp(12), 0);

        View pulseDot = new View(this);
        GradientDrawable dotBg = new GradientDrawable();
        dotBg.setShape(GradientDrawable.OVAL);
        dotBg.setColor(0xFF22D3EE);
        pulseDot.setBackground(dotBg);
        LinearLayout.LayoutParams dotLp = new LinearLayout.LayoutParams(dp(10), dp(10));
        dotLp.rightMargin = dp(12);
        thinkingInnerRow.addView(pulseDot, dotLp);

        thinkLabelView = new TextView(this);
        thinkLabelView.setText("Just a sec...");
        thinkLabelView.setTextColor(0xFFFDF2F8);
        thinkLabelView.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 15f);
        thinkLabelView.setTypeface(Typeface.DEFAULT_BOLD);
        thinkLabelView.setSingleLine(true);
        thinkLabelView.setEllipsize(TextUtils.TruncateAt.END);
        thinkingInnerRow.addView(thinkLabelView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView stopThinkBtn = new TextView(this);
        stopThinkBtn.setText("■");
        stopThinkBtn.setTextColor(Color.WHITE);
        stopThinkBtn.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 13f);
        stopThinkBtn.setGravity(Gravity.CENTER);
        stopThinkBtn.setBackground(new NeonCrimsonGlassDrawable(this, 21f, true, false));
        stopThinkBtn.setOnClickListener(v -> cancelActiveRequest());
        thinkingInnerRow.addView(stopThinkBtn, new LinearLayout.LayoutParams(dp(40), dp(40)));

        thinkingBar.addView(thinkingInnerRow, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            thinkingBarHeightPx
        ));
        bottomColumn.addView(thinkingBar);

        // Bottom Rounded Neon Crimson "ASK for anything you want •" Prompt Pill Bar
        promptCard = new LinearLayout(this);
        promptCard.setOrientation(LinearLayout.VERTICAL);
        promptCard.setClipChildren(false);
        promptCard.setClipToPadding(false);
        promptCard.setClickable(true);
        promptCard.setPadding(dp(12), dp(11), dp(12), dp(11));
        promptCard.setBackground(new NeonCrimsonGlassDrawable(this, 34f, false, false));

        // Multi-image attachment strip inside top of prompt bar (up to 10 images from screen crop OR gallery!)
        stagedImagesContainer = new LinearLayout(this);
        stagedImagesContainer.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams stripContainerLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        stripContainerLp.bottomMargin = dp(8);
        stagedImagesContainer.setLayoutParams(stripContainerLp);
        stagedImagesContainer.setVisibility(View.GONE);

        LinearLayout stripHeaderRow = new LinearLayout(this);
        stripHeaderRow.setOrientation(LinearLayout.HORIZONTAL);
        stripHeaderRow.setGravity(Gravity.CENTER_VERTICAL);
        stripHeaderRow.setPadding(dp(4), 0, dp(4), dp(4));

        stagedImagesCountLabel = new TextView(this);
        stagedImagesCountLabel.setText("Attached (0/10)");
        stagedImagesCountLabel.setTextColor(0xFF67E8F9);
        stagedImagesCountLabel.setTextSize(11.5f);
        stagedImagesCountLabel.setTypeface(Typeface.DEFAULT_BOLD);
        stripHeaderRow.addView(stagedImagesCountLabel, new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1f
        ));

        TextView addMoreScreenBtn = new TextView(this);
        addMoreScreenBtn.setText("+ Screen");
        addMoreScreenBtn.setTextColor(0xFFF0ABFC);
        addMoreScreenBtn.setTextSize(11.5f);
        addMoreScreenBtn.setTypeface(Typeface.DEFAULT_BOLD);
        addMoreScreenBtn.setPadding(dp(8), dp(2), dp(8), dp(2));
        addMoreScreenBtn.setOnClickListener(v -> triggerSelectFromScreen(true));
        stripHeaderRow.addView(addMoreScreenBtn);

        TextView clearAllThumbsBtn = new TextView(this);
        clearAllThumbsBtn.setText("Clear all");
        clearAllThumbsBtn.setTextColor(0xFFFDA4AF);
        clearAllThumbsBtn.setTextSize(11.5f);
        clearAllThumbsBtn.setTypeface(Typeface.DEFAULT_BOLD);
        clearAllThumbsBtn.setPadding(dp(8), dp(2), dp(4), dp(2));
        clearAllThumbsBtn.setOnClickListener(v -> {
            synchronized (sSessionTurns) {
                sStagedImagesBase64.clear();
                sPreExtractedImageSignature = null;
                sPreExtractedImageContext = null;
            }
            refreshCroppedChipFromState();
        });
        stripHeaderRow.addView(clearAllThumbsBtn);
        stagedImagesContainer.addView(stripHeaderRow);

        thumbStripScroll = new HorizontalScrollView(this);
        thumbStripScroll.setHorizontalScrollBarEnabled(false);
        thumbStripRow = new LinearLayout(this);
        thumbStripRow.setOrientation(LinearLayout.HORIZONTAL);
        thumbStripRow.setGravity(Gravity.CENTER_VERTICAL);
        thumbStripScroll.addView(thumbStripRow, new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        stagedImagesContainer.addView(thumbStripScroll, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        promptCard.addView(stagedImagesContainer);

        // Input row: [ + (Gallery up to 10) | Ask Hinata | Vector Mic | Coral-Magenta-Violet ArrowUp Send ]
        LinearLayout inputRow = new LinearLayout(this);
        inputRow.setOrientation(LinearLayout.HORIZONTAL);
        inputRow.setGravity(Gravity.CENTER_VERTICAL);
        inputRow.setClipChildren(false);
        inputRow.setClipToPadding(false);
        inputRow.setClickable(true);
        inputRow.setOnClickListener(v -> focusPromptInputForTyping());

        FrameLayout plusGalleryBtn = new FrameLayout(this);
        plusGalleryBtn.setBackground(new NeonCrimsonGlassDrawable(this, 22f, true, false));
        plusGalleryBtn.setClickable(true);
        plusGalleryBtn.setContentDescription("Attach up to 10 images from Gallery");
        plusGalleryBtn.addView(new PlusIconView(this), new FrameLayout.LayoutParams(dp(18), dp(18), Gravity.CENTER));
        plusGalleryBtn.setOnClickListener(v -> openGalleryImagePicker());
        LinearLayout.LayoutParams plusLp = new LinearLayout.LayoutParams(dp(44), dp(44));
        plusLp.rightMargin = dp(6);
        plusGalleryBtn.setLayoutParams(plusLp);
        inputRow.addView(plusGalleryBtn);

        promptInput = new EditText(this);
        promptInput.setHint("ASK for anything you want •");
        promptInput.setHintTextColor(0xFFA6909C);
        promptInput.setTextColor(Color.WHITE);
        promptInput.setTextSize(16.5f);
        promptInput.setBackgroundColor(Color.TRANSPARENT);
        promptInput.setMaxLines(3);
        promptInput.setFocusable(true);
        promptInput.setFocusableInTouchMode(true);
        promptInput.setImeOptions(EditorInfo.IME_ACTION_SEND);
        promptInput.setPadding(dp(6), dp(6), dp(6), dp(6));
        promptInput.setOnClickListener(v -> focusPromptInputForTyping());
        promptInput.setOnTouchListener((v, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                if (isSelectingOnScreen) {
                    exitScreenSelectionMode();
                }
                try {
                    getWindow().clearFlags(
                        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                            | WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM
                    );
                    View currentFocused = getCurrentFocus();
                    if (currentFocused != null && currentFocused != promptInput) {
                        currentFocused.clearFocus();
                    }
                } catch (Throwable ignored) {}
            }
            return false;
        });
        promptInput.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_SEND) {
                submitPrompt(promptInput.getText().toString());
                return true;
            }
            return false;
        });
        inputRow.addView(promptInput, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        liveMicBtn = new FrameLayout(this);
        liveMicBtn.setBackground(new NeonCrimsonGlassDrawable(this, 22f, true, false));
        liveMicBtn.setClickable(true);
        liveMicBtn.setContentDescription("Talk Live with Hinata");
        liveMicIcon = new MicIconView(this);
        liveMicBtn.addView(liveMicIcon, new FrameLayout.LayoutParams(dp(20), dp(20), Gravity.CENTER));
        liveMicBtn.setOnClickListener(v -> toggleLiveVoice());
        LinearLayout.LayoutParams micLp = new LinearLayout.LayoutParams(dp(44), dp(44));
        micLp.rightMargin = dp(6);
        liveMicBtn.setLayoutParams(micLp);
        inputRow.addView(liveMicBtn);

        sendBtn = new StylishSendButtonView(this);
        sendBtn.setContentDescription("Send");
        sendBtn.setOnClickListener(v -> submitPrompt(promptInput.getText().toString()));
        inputRow.addView(sendBtn, new LinearLayout.LayoutParams(dp(46), dp(46)));

        promptCard.addView(inputRow);
        bottomColumn.addView(promptCard);

        // Bottom neon aura sweep overlay (plays smoothly during the ~1.25s bottom-to-top launch animation)
        entranceGlowView = new View(this);
        GradientDrawable entranceGlowBg = new GradientDrawable(
            GradientDrawable.Orientation.BOTTOM_TOP,
            new int[] { 0xB8A855F7, 0x66FF1E6E, 0x00000000 }
        );
        entranceGlowView.setBackground(entranceGlowBg);
        entranceGlowView.setAlpha(0f);
        entranceGlowView.setVisibility(View.GONE);
        entranceGlowView.setClickable(false);
        entranceGlowView.setFocusable(false);
        rootLayout.addView(entranceGlowView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(190),
            Gravity.BOTTOM
        ));

        // Dual edge-to-edge IME + visible-frame keyboard lift listener so "Ask Hinata" message box
        // ALWAYS rises cleanly ABOVE Samsung Keyboard / Gboard / Desh Keyboard on Android 10-16!
        ViewCompat.setOnApplyWindowInsetsListener(rootLayout, (view, windowInsets) -> {
            Insets sysBars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            currentSystemBottomInset = sysBars.bottom;
            rawWindowImeBottomInset = ime.bottom;
            applyKeyboardAndSystemInsets();
            return windowInsets;
        });

        keyboardGlobalLayoutListener = () -> applyKeyboardAndSystemInsets();
        rootLayout.getViewTreeObserver().addOnGlobalLayoutListener(keyboardGlobalLayoutListener);

        rootLayout.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or2, ob) -> {
            if ((b - t) != (ob - ot)) {
                applyKeyboardAndSystemInsets();
            }
        });

        setContentView(rootLayout);
        ViewCompat.requestApplyInsets(rootLayout);
    }

    /**
     * Computes exact keyboard lift using BOTH WindowInsetsCompat.Type.ime() and visible display frame
     * fallback (fixes translucent Samsung One UI / Android 13-16 windows where IME insets can report 0).
     * Never double-pads if the OS already shrank rootLayout via ADJUST_RESIZE.
     */
    private void applyKeyboardAndSystemInsets() {
        if (rootLayout == null || bottomColumn == null) return;
        int screenH = getResources().getDisplayMetrics().heightPixels;
        int rootH = rootLayout.getHeight();

        // Fallback visible frame check in case translucent window did not propagate IME inset
        int visibleFrameGap = 0;
        try {
            Rect visibleRect = new Rect();
            rootLayout.getWindowVisibleDisplayFrame(visibleRect);
            if (visibleRect.bottom > 0 && screenH > visibleRect.bottom) {
                int gap = screenH - visibleRect.bottom;
                if (gap > dp(100)) {
                    visibleFrameGap = gap;
                }
            }
        } catch (Throwable ignored) {}

        int detectedImePx = Math.max(rawWindowImeBottomInset, visibleFrameGap);
        currentImeBottomInset = detectedImePx;
        // Check if OS already shrunk rootLayout to fit above keyboard (avoid double padding!)
        int osShrinkPx = (rootH > 0 && screenH > rootH) ? (screenH - rootH) : 0;
        int effectiveKeyboardPad;
        if (detectedImePx > dp(80)) {
            if (osShrinkPx > dp(80)) {
                // Window already resized above keyboard; only add remaining delta if any
                effectiveKeyboardPad = Math.max(0, detectedImePx - osShrinkPx);
            } else {
                effectiveKeyboardPad = detectedImePx;
            }
        } else {
            effectiveKeyboardPad = currentSystemBottomInset;
        }

        int finalBottomPad = Math.max(currentSystemBottomInset, effectiveKeyboardPad) + dp(12);
        if (bottomColumn.getPaddingBottom() != finalBottomPad) {
            bottomColumn.setPadding(dp(10), dp(8), dp(10), finalBottomPad);
        }

        // Keep effective IME height synced for sheet height calculation without stealing EditText focus
        if (detectedImePx != lastKnownKeyboardInsetPx) {
            boolean justOpened = detectedImePx > dp(80) && lastKnownKeyboardInsetPx <= dp(80);
            lastKnownKeyboardInsetPx = detectedImePx;
            updateSheetHeightForCurrentViewport();
            if (justOpened && answerScrollView != null && answerCardContainer != null
                && answerCardContainer.getVisibility() == View.VISIBLE) {
                scrollAnswerToBottomWithoutStealingFocus();
            }
        } else {
            updateSheetHeightForCurrentViewport();
        }
    }

    /**
     * Smooth ~1.25s code-driven bottom-to-top entrance animation when long-pressing Home button
     * (within 1-3s target: snappy, fluid, silky rise from bottom without blocking taps!).
     */
    private void playPopupEntranceAnimation() {
        if (bottomColumn == null) return;
        float risePx = Math.max(dp(220), getResources().getDisplayMetrics().heightPixels * 0.28f);

        // 1. Subtle neon bottom-edge aura pulse rising & fading cleanly over 1.2s
        if (entranceGlowView != null) {
            entranceGlowView.animate().cancel();
            entranceGlowView.setVisibility(View.VISIBLE);
            entranceGlowView.setTranslationY(dp(90));
            entranceGlowView.setAlpha(0f);
            entranceGlowView.animate()
                .translationY(0f)
                .alpha(0.85f)
                .setDuration(480L)
                .setInterpolator(new DecelerateInterpolator(2.0f))
                .withEndAction(() -> {
                    if (entranceGlowView != null) {
                        entranceGlowView.animate()
                            .alpha(0f)
                            .setDuration(720L)
                            .setInterpolator(new DecelerateInterpolator(1.5f))
                            .withEndAction(() -> {
                                if (entranceGlowView != null) {
                                    entranceGlowView.setVisibility(View.GONE);
                                }
                            })
                            .start();
                    }
                })
                .start();
        }

        // 2. Smooth upward slide + subtle pop of the main Ask Hinata bottom bar
        if (promptCard != null && promptCard.getVisibility() == View.VISIBLE) {
            promptCard.animate().cancel();
            promptCard.setTranslationY(risePx);
            promptCard.setAlpha(0f);
            promptCard.setScaleX(0.93f);
            promptCard.setScaleY(0.93f);
            promptCard.animate()
                .translationY(0f)
                .alpha(1f)
                .scaleX(1f)
                .scaleY(1f)
                .setDuration(820L)
                .setInterpolator(new OvershootInterpolator(0.65f))
                .start();
        }

        // 3. Staggered upward glide for floating neon action pills (total choreography ~1.25s)
        animatePillRiseUp(selectScreenPillBtn, risePx * 0.85f, 180L, 760L);
        animatePillRiseUp(askInAppPillBtn, risePx * 0.80f, 300L, 760L);
        animatePillRiseUp(talkLivePillBtn, risePx * 0.78f, 410L, 760L);

        // If answer sheet is already open (e.g., resuming from sticker), glide the entire bottomColumn smoothly
        if (answerCardContainer != null && answerCardContainer.getVisibility() == View.VISIBLE) {
            bottomColumn.animate().cancel();
            bottomColumn.setTranslationY(risePx * 0.75f);
            bottomColumn.setAlpha(0f);
            bottomColumn.animate()
                .translationY(0f)
                .alpha(1f)
                .setDuration(850L)
                .setInterpolator(new DecelerateInterpolator(2.2f))
                .start();
        }
    }

    private void animatePillRiseUp(@Nullable View pill, float startOffsetY, long delayMs, long durationMs) {
        if (pill == null) return;
        pill.animate().cancel();
        pill.setTranslationY(startOffsetY);
        pill.setAlpha(0f);
        pill.setScaleX(0.92f);
        pill.setScaleY(0.92f);
        pill.animate()
            .translationY(0f)
            .alpha(1f)
            .scaleX(1f)
            .scaleY(1f)
            .setStartDelay(delayMs)
            .setDuration(durationMs)
            .setInterpolator(new OvershootInterpolator(0.75f))
            .start();
    }

    private LinearLayout buildCompactNeonPillButton(View iconView, String label) {
        LinearLayout pill = new LinearLayout(this);
        pill.setOrientation(LinearLayout.HORIZONTAL);
        pill.setGravity(Gravity.CENTER);
        pill.setClickable(true);
        pill.setPadding(dp(10), dp(9), dp(11), dp(9));
        pill.setBackground(new NeonCrimsonGlassDrawable(this, 24f, false, false));

        LinearLayout.LayoutParams iconLp = new LinearLayout.LayoutParams(dp(15), dp(15));
        iconLp.rightMargin = dp(5);
        pill.addView(iconView, iconLp);

        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 11.5f);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setSingleLine(true);
        tv.setEllipsize(TextUtils.TruncateAt.END);
        pill.addView(tv);
        return pill;
    }

    private LinearLayout buildNeonPillButton(View iconView, String label) {
        LinearLayout pill = new LinearLayout(this);
        pill.setOrientation(LinearLayout.HORIZONTAL);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setClickable(true);
        pill.setPadding(dp(16), dp(11), dp(16), dp(11));
        pill.setBackground(new NeonCrimsonGlassDrawable(this, 26f, false, false));

        LinearLayout.LayoutParams iconLp = new LinearLayout.LayoutParams(dp(17), dp(17));
        iconLp.rightMargin = dp(7);
        pill.addView(iconView, iconLp);

        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 13f);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setSingleLine(true);
        tv.setEllipsize(TextUtils.TruncateAt.END);
        pill.addView(tv);
        return pill;
    }

    private void setSelectedActionMode(int mode) {
        sSelectedActionMode = mode;
        applySelectedActionPillStyles();
    }

    private void applySelectedActionPillStyles() {
        boolean selectActive = sSelectedActionMode == ACTION_MODE_SELECT_SCREEN;

        setPillPurpleState(selectScreenPillBtn, selectActive);
        setPillPurpleState(selectAgainPillBtn, selectActive);
    }

    private void setPillPurpleState(@Nullable LinearLayout pill, boolean selected) {
        if (pill == null) return;
        Drawable bg = pill.getBackground();
        if (bg instanceof NeonCrimsonGlassDrawable) {
            ((NeonCrimsonGlassDrawable) bg).setSelectedPurple(selected);
        }
        pill.invalidate();
    }

    private void setupDragDownToMinimise(View handle) {
        handle.setOnTouchListener(new View.OnTouchListener() {
            private float startY;
            @Override
            public boolean onTouch(View v, MotionEvent event) {
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        startY = event.getRawY();
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (event.getRawY() - startY > dp(42)) {
                            minimiseToHinataSticker();
                        }
                        return true;
                }
                return false;
            }
        });
    }

    private void enterScreenSelectionMode(boolean initialAssist) {
        hideSoftKeyboard();
        if (localAssistBitmap == null || localAssistBitmap.isRecycled()) {
            triggerLiveProjectionSelection();
            return;
        }
        isSelectingOnScreen = true;
        isAdjustingCropSelection = !initialAssist;
        frozenBgImageView.setImageBitmap(localAssistBitmap);
        frozenBgImageView.setVisibility(View.VISIBLE);
        cropOverlayView.resetSelection();
        cropOverlayView.setVisibility(View.VISIBLE);
        if (cropHintView != null) {
            cropHintView.setVisibility(initialAssist ? View.GONE : View.VISIBLE);
        }
        if (cropConfirmBar != null) {
            cropConfirmBar.setVisibility(initialAssist ? View.GONE : View.VISIBLE);
        }
        if (cropConfirmBtn != null) {
            cropConfirmBtn.setVisibility(View.GONE);
        }
        updateChromeVisibility();
    }

    private void exitScreenSelectionMode() {
        isSelectingOnScreen = false;
        isAdjustingCropSelection = false;
        if (cropOverlayView != null) {
            cropOverlayView.resetSelection();
            cropOverlayView.setVisibility(View.GONE);
        }
        if (cropHintView != null) {
            cropHintView.setVisibility(View.GONE);
        }
        if (cropConfirmBar != null) {
            cropConfirmBar.setVisibility(View.GONE);
        }
        if (cropConfirmBtn != null) {
            cropConfirmBtn.setVisibility(View.GONE);
        }
        if (frozenBgImageView != null) {
            frozenBgImageView.setVisibility(View.GONE);
        }
        updateChromeVisibility();
    }

    private void onCropSelectionChanged(@Nullable Rect activeRect) {
        if (!isSelectingOnScreen) return;
        boolean hasRect = activeRect != null && activeRect.width() > 8 && activeRect.height() > 8;
        isAdjustingCropSelection = hasRect || isAdjustingCropSelection;
        if (cropHintView != null) {
            cropHintView.setVisibility(View.VISIBLE);
        }
        if (cropConfirmBar != null) {
            cropConfirmBar.setVisibility(View.VISIBLE);
        }
        if (cropConfirmBtn != null) {
            cropConfirmBtn.setVisibility(hasRect ? View.VISIBLE : View.GONE);
        }
        updateChromeVisibility();
    }

    private void onLocalScreenRegionSelected(Rect viewRect) {
        if (localAssistBitmap == null || localAssistBitmap.isRecycled()) {
            exitScreenSelectionMode();
            return;
        }
        int vw = Math.max(1, cropOverlayView.getWidth());
        int vh = Math.max(1, cropOverlayView.getHeight());
        int bw = localAssistBitmap.getWidth();
        int bh = localAssistBitmap.getHeight();
        float sx = (float) bw / (float) vw;
        float sy = (float) bh / (float) vh;

        int left = Math.max(0, Math.min(bw - 1, Math.round(viewRect.left * sx)));
        int top = Math.max(0, Math.min(bh - 1, Math.round(viewRect.top * sy)));
        int right = Math.max(left + 1, Math.min(bw, Math.round(viewRect.right * sx)));
        int bottom = Math.max(top + 1, Math.min(bh, Math.round(viewRect.bottom * sy)));

        Bitmap cropped = null;
        try {
            if (right - left >= 24 && bottom - top >= 24) {
                cropped = Bitmap.createBitmap(localAssistBitmap, left, top, right - left, bottom - top);
            } else {
                cropped = localAssistBitmap;
            }
            // Compact crisp JPEG (1080px, q=78) cuts upload & AI vision wait time substantially
            String b64 = HinataAssistantPlugin.encodeBitmapJpeg(cropped, 1080, 78);
            if (b64 != null && !b64.isEmpty()) {
                attachCroppedBase64(b64);
            }
        } catch (Throwable ignored) {
        } finally {
            if (cropped != null && cropped != localAssistBitmap && !cropped.isRecycled()) {
                cropped.recycle();
            }
        }
        // CRITICAL FIX: Immediately exit screen selection mode once the region is cropped & attached,
        // and re-enable keyboard focus so the user can type immediately without losing text!
        exitScreenSelectionMode();
        restoreSavedDraftPromptIfAny();
        mainHandler.postDelayed(this::focusPromptInputForTyping, 160L);
    }

    private void attachCroppedBase64(String b64) {
        if (b64 == null || b64.isEmpty()) return;
        boolean added = false;
        synchronized (sSessionTurns) {
            if (sStagedImagesBase64.size() >= MAX_POPUP_IMAGES) {
                Toast.makeText(
                    this,
                    "Maximum " + MAX_POPUP_IMAGES + " images can be attached at one time in the popup.",
                    Toast.LENGTH_SHORT
                ).show();
                return;
            }
            // Avoid accidental duplicate of the exact last image
            if (sStagedImagesBase64.isEmpty()
                || !sStagedImagesBase64.get(sStagedImagesBase64.size() - 1).equals(b64)) {
                sStagedImagesBase64.add(b64);
                added = true;
            }
        }
        refreshCroppedChipFromState();
        if (added) {
            startBackgroundPreExtractionForStagedImages();
        }
    }

    private void removeStagedImageAt(int index) {
        synchronized (sSessionTurns) {
            if (index >= 0 && index < sStagedImagesBase64.size()) {
                sStagedImagesBase64.remove(index);
            }
        }
        refreshCroppedChipFromState();
        startBackgroundPreExtractionForStagedImages();
    }

    private void refreshCroppedChipFromState() {
        if (stagedImagesContainer == null || thumbStripRow == null || stagedImagesCountLabel == null) {
            return;
        }
        List<String> snapshot = getStagedImagesSnapshot();
        thumbStripRow.removeAllViews();
        if (snapshot.isEmpty()) {
            stagedImagesContainer.setVisibility(View.GONE);
            return;
        }

        stagedImagesCountLabel.setText("Attached (" + snapshot.size() + "/" + MAX_POPUP_IMAGES + ")");
        for (int i = 0; i < snapshot.size(); i++) {
            final int removeIdx = i;
            String b64 = snapshot.get(i);
            try {
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                Bitmap thumb = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (thumb == null) continue;

                LinearLayout chip = new LinearLayout(this);
                chip.setOrientation(LinearLayout.HORIZONTAL);
                chip.setGravity(Gravity.CENTER_VERTICAL);
                chip.setPadding(dp(5), dp(4), dp(7), dp(4));
                GradientDrawable chipBg = new GradientDrawable();
                chipBg.setColor(0xCC2A0B1B);
                chipBg.setStroke(dp(1), 0x88FF2E7E);
                chipBg.setCornerRadius(dp(14));
                chip.setBackground(chipBg);
                LinearLayout.LayoutParams cLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                );
                cLp.rightMargin = dp(6);
                chip.setLayoutParams(cLp);

                ImageView iv = new ImageView(this);
                iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
                iv.setImageBitmap(thumb);
                LinearLayout.LayoutParams ivLp = new LinearLayout.LayoutParams(dp(64), dp(40));
                ivLp.rightMargin = dp(6);
                iv.setLayoutParams(ivLp);
                chip.addView(iv);

                TextView idxTag = new TextView(this);
                idxTag.setText("#" + (i + 1));
                idxTag.setTextColor(0xFFFDE68A);
                idxTag.setTextSize(11f);
                idxTag.setTypeface(Typeface.DEFAULT_BOLD);
                idxTag.setPadding(0, 0, dp(4), 0);
                chip.addView(idxTag);

                TextView delBtn = new TextView(this);
                delBtn.setText("×");
                delBtn.setTextColor(Color.WHITE);
                delBtn.setTextSize(16f);
                delBtn.setPadding(dp(4), 0, dp(4), 0);
                delBtn.setOnClickListener(v -> removeStagedImageAt(removeIdx));
                chip.addView(delBtn);

                thumbStripRow.addView(chip);
            } catch (Throwable ignored) {}
        }

        stagedImagesContainer.setVisibility(thumbStripRow.getChildCount() > 0 ? View.VISIBLE : View.GONE);
    }

    private void triggerSelectFromScreen(boolean forceLiveCurrentScreen) {
        // Only reuse localAssistBitmap if this is the unbroken initial Home-press frame AND
        // the caller didn't explicitly ask for a fresh live screen capture (e.g. from Answer Card).
        if (!forceLiveCurrentScreen
            && isInitialFreshScreenStillCurrent
            && localAssistBitmap != null
            && !localAssistBitmap.isRecycled()) {
            enterScreenSelectionMode(false);
            return;
        }
        // Always discard stale screenshots and capture the CURRENT live screen via MediaProjection!
        isInitialFreshScreenStillCurrent = false;
        recycleLocalBitmap();
        HinataAssistantPlugin.clearCachedAssistBitmapOnly();
        triggerLiveProjectionSelection();
    }

    private void triggerLiveProjectionSelection() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            Toast.makeText(
                this,
                "Allow 'Display over other apps' once to select from screen.",
                Toast.LENGTH_SHORT
            ).show();
            try {
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getPackageName())
                );
                startActivityForResult(permIntent, REQ_OVERLAY_FOR_SELECT);
            } catch (Throwable ignored) {}
            return;
        }
        if (HinataAssistantService.hasActiveProjection()) {
            saveDraftPromptBeforeTransition();
            isMinimizing = true;
            // Brief 110ms beat so user clearly sees the button glow Neon Purple before live crop launches
            mainHandler.postDelayed(() -> {
                Intent svc = new Intent(HinataAssistActivity.this, HinataAssistantService.class);
                svc.setAction(HinataAssistantService.ACTION_START_SELECT_LIVE);
                startService(svc);
                finish();
                overridePendingTransition(0, 0);
            }, 110L);
            return;
        }
        MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (mpm == null) {
            Toast.makeText(this, "Screen selection unavailable on this device.", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            saveDraftPromptBeforeTransition();
            startActivityForResult(mpm.createScreenCaptureIntent(), REQ_MEDIA_PROJECTION);
        } catch (Throwable ignored) {}
    }

    private void openGalleryImagePicker() {
        int currentCount = getStagedImagesSnapshot().size();
        if (currentCount >= MAX_POPUP_IMAGES) {
            Toast.makeText(
                this,
                "Maximum " + MAX_POPUP_IMAGES + " images already attached in the popup.",
                Toast.LENGTH_SHORT
            ).show();
            return;
        }
        try {
            saveDraftPromptBeforeTransition();
            isPickingGalleryImage = true;
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.setType("image/*");
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            startActivityForResult(
                Intent.createChooser(intent, "Select up to " + (MAX_POPUP_IMAGES - currentCount) + " images"),
                REQ_PICK_GALLERY_IMAGE
            );
        } catch (Throwable e) {
            isPickingGalleryImage = false;
            Toast.makeText(this, "Could not open Gallery picker.", Toast.LENGTH_SHORT).show();
        }
    }

    @Nullable
    private Bitmap decodeSampledUriBitmap(Uri uri, int maxDim) {
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            try (InputStream is = getContentResolver().openInputStream(uri)) {
                if (is == null) return null;
                BitmapFactory.decodeStream(is, null, bounds);
            }
            int sample = 1;
            int maxSide = Math.max(bounds.outWidth, bounds.outHeight);
            while (maxSide / (sample * 2) >= maxDim) {
                sample *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            try (InputStream is2 = getContentResolver().openInputStream(uri)) {
                if (is2 == null) return null;
                return BitmapFactory.decodeStream(is2, null, opts);
            }
        } catch (Throwable ignored) {
            return null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, @Nullable Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_PICK_GALLERY_IMAGE) {
            isPickingGalleryImage = false;
            if (resultCode == RESULT_OK && data != null) {
                List<Uri> pickedUris = new ArrayList<>();
                ClipData clipData = data.getClipData();
                if (clipData != null && clipData.getItemCount() > 0) {
                    for (int i = 0; i < clipData.getItemCount(); i++) {
                        Uri u = clipData.getItemAt(i).getUri();
                        if (u != null) pickedUris.add(u);
                    }
                } else if (data.getData() != null) {
                    pickedUris.add(data.getData());
                }

                int addedCount = 0;
                for (Uri uri : pickedUris) {
                    if (getStagedImagesSnapshot().size() >= MAX_POPUP_IMAGES) {
                        break;
                    }
                    Bitmap picked = decodeSampledUriBitmap(uri, 1280);
                    if (picked != null) {
                        String b64 = HinataAssistantPlugin.encodeBitmapJpeg(picked, 960, 74);
                        if (!picked.isRecycled()) {
                            picked.recycle();
                        }
                        if (b64 != null && !b64.isEmpty()) {
                            synchronized (sSessionTurns) {
                                if (sStagedImagesBase64.size() < MAX_POPUP_IMAGES) {
                                    sStagedImagesBase64.add(b64);
                                    addedCount++;
                                }
                            }
                        }
                    }
                }

                if (addedCount > 0) {
                    exitScreenSelectionMode();
                    refreshCroppedChipFromState();
                    restoreSavedDraftPromptIfAny();
                    startBackgroundPreExtractionForStagedImages();
                    pendingInputFocusOnWindowGain = true;
                    mainHandler.postDelayed(this::focusPromptInputForTyping, 160L);
                    int totalNow = getStagedImagesSnapshot().size();
                    Toast.makeText(
                        this,
                        "Attached " + totalNow + "/" + MAX_POPUP_IMAGES + " image(s) — type your question or tap Send!",
                        Toast.LENGTH_SHORT
                    ).show();
                } else if (!pickedUris.isEmpty()) {
                    restoreSavedDraftPromptIfAny();
                    Toast.makeText(this, "Maximum 10 images limit reached or could not read image.", Toast.LENGTH_SHORT).show();
                } else {
                    restoreSavedDraftPromptIfAny();
                }
            } else {
                restoreSavedDraftPromptIfAny();
            }
            return;
        }
        if (requestCode == REQ_OVERLAY_FOR_SELECT) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
                triggerLiveProjectionSelection();
            } else {
                Toast.makeText(this, "Display over other apps is needed for live screen selection.", Toast.LENGTH_SHORT).show();
            }
            return;
        }
        if (requestCode == REQ_OVERLAY_FOR_MINIMISE) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
                launchMinimizedStickerAndFinish();
            } else {
                // User declined overlay permission — still dismiss sheet cleanly without hanging
                finish();
                overridePendingTransition(0, 0);
            }
            return;
        }
        if (requestCode == REQ_MEDIA_PROJECTION && resultCode == RESULT_OK && data != null) {
            isMinimizing = true;
            Intent svc = new Intent(this, HinataAssistantService.class);
            svc.setAction(HinataAssistantService.ACTION_START_PROJECTION_AND_SELECT);
            svc.putExtra(HinataAssistantService.EXTRA_RESULT_CODE, resultCode);
            svc.putExtra(HinataAssistantService.EXTRA_RESULT_DATA, data);
            ContextCompat.startForegroundService(this, svc);
            finish();
            overridePendingTransition(0, 0);
        }
    }

    /**
     * "ASK IN APP" button handler:
     * Directly launches MainActivity into AI Chat with any typed prompt AND all currently selected/attached images
     * (up to 10 images) without needing the user to manually launch StudyQuiz AI!
     */
    private void openInAppAiChat() {
        String draftPrompt = (promptInput != null && promptInput.getText() != null)
            ? promptInput.getText().toString().trim()
            : "";
        openInAppAiChatInternal(draftPrompt, getStagedImagesSnapshot(), false);
    }

    private void openInAppAiChatInternal(
        String draftPrompt,
        List<String> stagedImages,
        boolean openWhiteboard
    ) {
        hideSoftKeyboard();
        stopLiveVoice();
        cancelActiveRequest();

        // Store payload safely in RAM inside HinataAssistantPlugin (avoids Android 1MB Binder Intent limits)
        HinataAssistantPlugin.stagePendingAiChatHandoff(draftPrompt, stagedImages, openWhiteboard);

        // Hide floating Hinata sticker if visible so the app opens cleanly
        try {
            Intent hideSticker = new Intent(this, HinataAssistantService.class);
            hideSticker.setAction(HinataAssistantService.ACTION_HIDE_STICKER);
            startService(hideSticker);
        } catch (Throwable ignored) {}

        // Clean up temporary overlay session state while preserving the staged handoff in HinataAssistantPlugin
        isHandingOffToApp = true;
        isMinimizing = false;
        HinataAssistActivity.clearSessionState();
        HinataAssistantPlugin.clearCachedAssistBitmapOnly();

        try {
            Intent appIntent = new Intent(this, MainActivity.class);
            appIntent.setAction(HinataAssistantPlugin.ACTION_OPEN_AI_CHAT);
            appIntent.putExtra(HinataAssistantPlugin.EXTRA_OPEN_AI_CHAT, true);
            appIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            startActivity(appIntent);
        } catch (Throwable e) {
            Toast.makeText(this, "Could not open StudyQuiz AI Chat.", Toast.LENGTH_SHORT).show();
        }

        finish();
        overridePendingTransition(0, 0);
    }

    private boolean shouldAutoLaunchWhiteboard(String prompt, List<SessionTurn> priorTurns) {
        if (sExplainWithDrawingEnabled) return true;
        if (prompt == null || prompt.trim().isEmpty()) return false;
        String lower = prompt.toLowerCase(Locale.ROOT);
        if (lower.matches(".*(\\bdraw\\b|\\bdiagram\\b|\\bfigure\\b|\\bsketch\\b|\\bwhiteboard\\b|banakar|bana kar|chitra|aakriti|board par|चित्र|डायग्राम|बनाकर).*")) {
            return true;
        }
        boolean currentConfused = lower.matches(".*(samajh nahi|nahi samjha|nhi samjha|not clear|still confused|didn't understand|don't understand|fir se|phir se|dobara|समझ नहीं|फिर से|दोबारा).*");
        if (currentConfused && priorTurns != null && !priorTurns.isEmpty()) {
            int priorUserCount = 0;
            for (SessionTurn t : priorTurns) {
                if ("user".equals(t.role)) priorUserCount++;
            }
            if (priorUserCount >= 2 || lower.contains("still confused") || lower.contains("abhi bhi")) {
                return true;
            }
        }
        return false;
    }

    private String resolveActiveSmartboardApiBase() {
        String apiBase = sWarmConnectedApiBase != null
            ? sWarmConnectedApiBase
            : HinataAssistantPlugin.getStoredApiBaseUrl(getApplicationContext());
        if (apiBase == null || apiBase.trim().isEmpty()) {
            apiBase = HinataAssistantPlugin.DEFAULT_API_BASE_URL;
        }
        return apiBase.replaceAll("/+$", "");
    }

    private String guessAssetMimeType(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".ttf")) return "font/ttf";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    @Nullable
    private WebResourceResponse serveLocalPublicAsset(Uri uri) {
        if (uri == null) return null;
        String host = uri.getHost();
        if (host == null || !host.equalsIgnoreCase("localhost")) return null;
        String rawPath = uri.getPath();
        if (rawPath == null || rawPath.isEmpty() || "/".equals(rawPath)) {
            rawPath = "/index.html";
        }
        if (rawPath.startsWith("/api/") || rawPath.startsWith("/ws/")) {
            return null;
        }
        String relPath = rawPath.startsWith("/") ? rawPath.substring(1) : rawPath;
        if (relPath.contains("..")) return null;
        String assetPath = "public/" + relPath;
        try {
            InputStream stream = getAssets().open(assetPath);
            String mime = guessAssetMimeType(assetPath);
            String encoding = (mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json") || mime.contains("svg"))
                ? "UTF-8"
                : null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            return new WebResourceResponse(mime, encoding, 200, "OK", headers, stream);
        } catch (IOException ignored) {
            // SPA fallback for extensionless routes -> public/index.html
            if (!relPath.contains(".")) {
                try {
                    InputStream indexStream = getAssets().open("public/index.html");
                    Map<String, String> headers = new HashMap<>();
                    headers.put("Cache-Control", "no-cache");
                    return new WebResourceResponse("text/html", "UTF-8", 200, "OK", headers, indexStream);
                } catch (IOException ignored2) {}
            }
            return null;
        }
    }

    private final class AndroidSmartboardBridge {
        @JavascriptInterface
        public String getApiBaseUrl() {
            return resolveActiveSmartboardApiBase();
        }

        @JavascriptInterface
        public void onClose() {
            mainHandler.post(() -> closeInOverlaySmartboard(true));
        }

        @JavascriptInterface
        public void onAskInApp(String promptText) {
            mainHandler.post(() -> {
                String finalPrompt = (promptText != null && !promptText.trim().isEmpty())
                    ? promptText.trim()
                    : (lastSmartboardPrompt != null ? lastSmartboardPrompt : "");
                List<String> imgs = lastSmartboardImages != null
                    ? lastSmartboardImages
                    : Collections.emptyList();
                closeInOverlaySmartboard(false);
                openInAppAiChatInternal(finalPrompt, imgs, false);
            });
        }
    }

    @SuppressWarnings("SetJavaScriptEnabled")
    private void ensureSmartboardWebViewCreated() {
        if (smartboardWebView != null || smartboardCardContainer == null) return;
        smartboardWebView = new WebView(this);
        smartboardWebView.setBackgroundColor(Color.TRANSPARENT);
        smartboardWebView.setVerticalScrollBarEnabled(false);
        WebSettings settings = smartboardWebView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                cm.setAcceptThirdPartyCookies(smartboardWebView, true);
            }
        } catch (Throwable ignored) {}
        smartboardWebView.addJavascriptInterface(new AndroidSmartboardBridge(), "AndroidSmartboardBridge");
        smartboardWebView.setWebChromeClient(new WebChromeClient());
        smartboardWebView.setWebViewClient(new WebViewClient() {
            @Nullable
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request != null && request.getUrl() != null) {
                    WebResourceResponse localResp = serveLocalPublicAsset(request.getUrl());
                    if (localResp != null) return localResp;
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                String apiBaseQuoted = JSONObject.quote(resolveActiveSmartboardApiBase());
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                    view.evaluateJavascript(
                        "try{window.__HINATA_EMBED_SMARTBOARD__=true;window.__HINATA_API_BASE__="
                            + apiBaseQuoted
                            + ";window.sessionStorage&&window.sessionStorage.setItem('sq_hinata_embed_smartboard','1');}catch(e){}",
                        null
                    );
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                smartboardPageReady = true;
                String apiBaseQuoted = JSONObject.quote(resolveActiveSmartboardApiBase());
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                    view.evaluateJavascript(
                        "try{window.__HINATA_EMBED_SMARTBOARD__=true;window.__HINATA_API_BASE__="
                            + apiBaseQuoted
                            + ";}catch(e){}",
                        null
                    );
                }
                if (pendingSmartboardPayloadJson != null) {
                    String payloadToSend = pendingSmartboardPayloadJson;
                    pendingSmartboardPayloadJson = null;
                    dispatchSmartboardPayloadToWebView(payloadToSend);
                }
            }
        });
        smartboardCardContainer.removeAllViews();
        smartboardCardContainer.addView(smartboardWebView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
    }

    private void dispatchSmartboardPayloadToWebView(String jsonPayload) {
        if (smartboardWebView == null || jsonPayload == null) return;
        String apiBaseQuoted = JSONObject.quote(resolveActiveSmartboardApiBase());
        final String js = "try{window.__HINATA_EMBED_SMARTBOARD__=true;window.__HINATA_API_BASE__="
            + apiBaseQuoted
            + ";window.__HINATA_SMARTBOARD_PAYLOAD__=" + jsonPayload
            + ";if(typeof window.__HINATA_LAUNCH_SMARTBOARD__==='function'){window.__HINATA_LAUNCH_SMARTBOARD__("
            + jsonPayload + ");}}catch(e){}";
        smartboardWebView.post(() -> {
            if (smartboardWebView == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                smartboardWebView.evaluateJavascript(js, null);
            } else {
                smartboardWebView.loadUrl("javascript:" + js);
            }
        });
    }

    private void openInOverlaySmartboard(String prompt, List<String> imagesBase64) {
        String effectivePrompt = (prompt != null && !prompt.trim().isEmpty())
            ? prompt.trim()
            : "Explain this clearly step by step on the AI Smartboard.";
        lastSmartboardPrompt = effectivePrompt;
        lastSmartboardImages = imagesBase64 != null
            ? new ArrayList<>(imagesBase64)
            : Collections.emptyList();

        try {
            JSONObject payload = new JSONObject();
            payload.put("prompt", effectivePrompt);
            payload.put("reason", sExplainWithDrawingEnabled ? "manual_toggle" : "drawing_keyword");
            JSONArray imgs = new JSONArray();
            if (imagesBase64 != null) {
                for (String b64 : imagesBase64) {
                    if (b64 == null || b64.isEmpty()) continue;
                    JSONObject imgObj = new JSONObject();
                    imgObj.put("data", b64);
                    imgObj.put("mimeType", "image/jpeg");
                    imgs.put(imgObj);
                }
            }
            payload.put("images", imgs);
            pendingSmartboardPayloadJson = payload.toString();
        } catch (Throwable ignored) {
            pendingSmartboardPayloadJson = null;
        }

        ensureSmartboardWebViewCreated();
        isSmartboardOverlayOpen = true;
        updateChromeVisibility();

        // Load from the EXACT SAME https://localhost origin & local APK assets as MainActivity!
        // Shares the user's existing login session, loads in <150ms, and NEVER shows Login screen!
        String embedUrl = "https://localhost/?embedSmartboard=1#embedSmartboard=1";

        if (smartboardWebView != null) {
            if (smartboardPageReady && pendingSmartboardPayloadJson != null) {
                String payloadToSend = pendingSmartboardPayloadJson;
                pendingSmartboardPayloadJson = null;
                dispatchSmartboardPayloadToWebView(payloadToSend);
            } else {
                smartboardPageReady = false;
                smartboardWebView.loadUrl(embedUrl);
            }
        }
    }

    private void closeInOverlaySmartboard(boolean refreshChrome) {
        isSmartboardOverlayOpen = false;
        if (smartboardCardContainer != null) {
            smartboardCardContainer.setVisibility(View.GONE);
        }
        if (refreshChrome) {
            updateChromeVisibility();
        }
    }

    private void destroySmartboardWebView() {
        isSmartboardOverlayOpen = false;
        smartboardPageReady = false;
        pendingSmartboardPayloadJson = null;
        if (smartboardWebView != null) {
            try {
                if (smartboardCardContainer != null) {
                    smartboardCardContainer.removeView(smartboardWebView);
                }
                smartboardWebView.stopLoading();
                smartboardWebView.loadUrl("about:blank");
                smartboardWebView.destroy();
            } catch (Throwable ignored) {}
            smartboardWebView = null;
        }
    }

    private void submitPrompt(String rawPrompt) {
        String prompt = rawPrompt != null ? rawPrompt.trim() : "";
        List<String> attachedImages = getStagedImagesSnapshot();
        if (prompt.isEmpty() && attachedImages.isEmpty()) {
            triggerSelectFromScreen(false);
            return;
        }

        // Capture ONLY prior conversation history BEFORE adding the new user turn
        List<SessionTurn> priorTurns;
        String preExtractedCtx = null;
        String submittedSig = computeImagesSignature(attachedImages);
        synchronized (sSessionTurns) {
            int start = Math.max(0, sSessionTurns.size() - 6);
            priorTurns = new ArrayList<>(sSessionTurns.subList(start, sSessionTurns.size()));
            if (!submittedSig.isEmpty() && submittedSig.equals(sPreExtractedImageSignature)) {
                preExtractedCtx = sPreExtractedImageContext;
            }
        }

        // If "Explain Step by step with drawing" is ON or smart auto-trigger fires,
        // open the 90%-height AI Smartboard RIGHT INSIDE this floating overlay (NEVER launch MainActivity!).
        if (shouldAutoLaunchWhiteboard(prompt, priorTurns)) {
            synchronized (sSessionTurns) {
                sStagedImagesBase64.clear();
                sPreExtractedImageSignature = null;
                sPreExtractedImageContext = null;
            }
            sSavedDraftPrompt = "";
            if (promptInput != null) promptInput.setText("");
            hideSoftKeyboard();
            refreshCroppedChipFromState();
            exitScreenSelectionMode();
            openInOverlaySmartboard(prompt, attachedImages);
            return;
        }

        synchronized (sSessionTurns) {
            sStagedImagesBase64.clear();
            sPreExtractedImageSignature = null;
            sPreExtractedImageContext = null;
        }

        String effectivePrompt = prompt.isEmpty()
            ? (attachedImages.size() > 1
                ? "Look at all " + attachedImages.size() + " attached images/screen selections and respond naturally based on what is shown — solve clearly if it's a study question, or reply directly and casually if it's a video, reel, meme, or general screen."
                : "Look at this selected image/screen and respond naturally based on what is shown — solve clearly if it's a study question, or reply directly and casually if it's a video, reel, meme, or general screen.")
            : prompt;

        sSavedDraftPrompt = "";
        promptInput.setText("");
        hideSoftKeyboard();
        refreshCroppedChipFromState();
        exitScreenSelectionMode();

        String displayUserLabel = prompt.isEmpty()
            ? (attachedImages.size() > 1
                ? "Analyze " + attachedImages.size() + " attached images"
                : "Analyze selected image")
            : prompt;

        synchronized (sSessionTurns) {
            sSessionTurns.add(new SessionTurn("user", displayUserLabel, attachedImages));
        }
        sendScreenAskRequest(effectivePrompt, attachedImages, preExtractedCtx, priorTurns);
    }

    private void sendScreenAskRequest(
        String prompt,
        List<String> imagesBase64,
        @Nullable String preExtractedContext,
        List<SessionTurn> priorTurns
    ) {
        cancelActiveRequest();
        sRequestCancelled = false;
        sRequestInFlight = true;
        sResponseReadyUnread = false;
        sThinkingStatusText = "Just a sec...";
        if (thinkLabelView != null) {
            thinkLabelView.setText(sThinkingStatusText);
        }
        hideSoftKeyboard();
        updateChromeVisibility();

        final Context appCtx = getApplicationContext();
        final String apiBase = sWarmConnectedApiBase != null
            ? sWarmConnectedApiBase
            : HinataAssistantPlugin.getStoredApiBaseUrl(appCtx);
        new Thread(() -> {
            String finalReply = executeAskWithFallbackStatic(
                appCtx,
                apiBase,
                prompt,
                imagesBase64,
                preExtractedContext,
                priorTurns
            );
            if (sRequestCancelled) return;

            sRequestInFlight = false;
            sActiveHttpCall = null;
            synchronized (sSessionTurns) {
                sSessionTurns.add(new SessionTurn("assistant", finalReply));
            }

            sMainHandler.post(() -> {
                if (sRequestCancelled) return;
                HinataAssistActivity active = sActiveActivityRef.get();
                if (active != null && !active.isFinishing() && !active.isDestroyed()) {
                    sResponseReadyUnread = false;
                    active.hideSoftKeyboard();
                    active.renderSessionTurns();
                } else {
                    // User minimized while AI was thinking — keep response saved & show "Response is ready" above sticker!
                    sResponseReadyUnread = true;
                    try {
                        Intent readyIntent = new Intent(appCtx, HinataAssistantService.class);
                        readyIntent.setAction(HinataAssistantService.ACTION_SHOW_RESPONSE_READY);
                        appCtx.startService(readyIntent);
                    } catch (Throwable ignored) {}
                }
            });
        }, "HinataScreenAsk").start();
    }

    private static boolean isDeviceOnline(@Nullable Context context) {
        if (context == null) return true;
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network active = cm.getActiveNetwork();
                if (active == null) return false;
                NetworkCapabilities caps = cm.getNetworkCapabilities(active);
                return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            } else {
                @SuppressWarnings("deprecation")
                NetworkInfo info = cm.getActiveNetworkInfo();
                return info != null && info.isConnected();
            }
        } catch (Throwable ignored) {
            return true;
        }
    }

    private static void updateThinkingStatusUi(String text) {
        sThinkingStatusText = text;
        sMainHandler.post(() -> {
            HinataAssistActivity active = sActiveActivityRef.get();
            if (active != null && active.thinkLabelView != null && sRequestInFlight) {
                active.thinkLabelView.setText(sThinkingStatusText);
            }
        });
    }

    @NonNull
    private static String executeAskWithFallbackStatic(
        Context appCtx,
        String apiBase,
        String prompt,
        @Nullable List<String> imagesBase64,
        @Nullable String preExtractedContext,
        List<SessionTurn> priorTurns
    ) {
        if (!isDeviceOnline(appCtx)) {
            return "No internet connection detected. Please turn on Mobile Data or Wi-Fi and tap Send again.";
        }

        List<String> candidateBases = new ArrayList<>();
        if (HinataAssistantPlugin.isValidPublicHttpsUrl(sWarmConnectedApiBase)) {
            candidateBases.add(sWarmConnectedApiBase.trim().replaceAll("/+$", ""));
        }
        if (!candidateBases.contains(HinataAssistantPlugin.FALLBACK_API_BASE_URL)) {
            candidateBases.add(HinataAssistantPlugin.FALLBACK_API_BASE_URL);
        }
        if (HinataAssistantPlugin.isValidPublicHttpsUrl(apiBase)) {
            String cleanBase = apiBase.trim().replaceAll("/+$", "");
            if (!candidateBases.contains(cleanBase)) {
                candidateBases.add(cleanBase);
            }
        }
        if (!candidateBases.contains(HinataAssistantPlugin.DEFAULT_API_BASE_URL)) {
            candidateBases.add(HinataAssistantPlugin.DEFAULT_API_BASE_URL);
        }

        String lastError = null;

        try {
            JSONObject screenAskBody = new JSONObject();
            screenAskBody.put("question", prompt);
            screenAskBody.put("prompt", prompt);
            if (preExtractedContext != null && !preExtractedContext.isEmpty()) {
                screenAskBody.put("extractedImageContext", preExtractedContext);
            }

            JSONArray imgsArray = new JSONArray();
            if (imagesBase64 != null && !imagesBase64.isEmpty()) {
                screenAskBody.put("imageBase64", imagesBase64.get(0));
                screenAskBody.put("mimeType", "image/jpeg");
                for (int i = 0; i < imagesBase64.size() && i < MAX_POPUP_IMAGES; i++) {
                    String b64 = imagesBase64.get(i);
                    if (b64 == null || b64.isEmpty()) continue;
                    JSONObject imgObj = new JSONObject();
                    imgObj.put("mimeType", "image/jpeg");
                    imgObj.put("data", b64);
                    imgObj.put("label", "Popup Image #" + (i + 1));
                    imgsArray.put(imgObj);
                }
                screenAskBody.put("images", imgsArray);
            }

            JSONArray hist = new JSONArray();
            for (SessionTurn t : priorTurns) {
                JSONObject item = new JSONObject();
                item.put("role", t.role);
                item.put("text", t.text);
                hist.put(item);
            }
            screenAskBody.put("history", hist);

            JSONObject chatBody = new JSONObject();
            JSONArray messages = new JSONArray();
            for (SessionTurn t : priorTurns) {
                JSONObject m = new JSONObject();
                m.put("role", t.role);
                m.put("text", t.text);
                messages.put(m);
            }
            JSONObject userMsg = new JSONObject();
            userMsg.put("role", "user");
            userMsg.put("text", prompt);
            messages.put(userMsg);
            chatBody.put("messages", messages);
            chatBody.put("forceQuiz", false);
            chatBody.put("fastAssistantMode", true);
            if (preExtractedContext != null && !preExtractedContext.isEmpty()) {
                chatBody.put("extractedImageContext", preExtractedContext);
            }
            if (imgsArray.length() > 0) {
                chatBody.put("images", imgsArray);
            }

            for (String candidateBase : candidateBases) {
                if (sRequestCancelled) return "";

                // 1. Primary endpoint: POST /api/assistant/screen-ask (already pre-warmed on popup open!)
                HttpAttempt primary = executePostWithWarmupRetry(candidateBase, "/api/assistant/screen-ask", screenAskBody);
                if (primary.reply != null && !primary.reply.isEmpty()) {
                    sWarmConnectedApiBase = candidateBase;
                    if (!candidateBase.equals(apiBase)) {
                        HinataAssistantPlugin.saveStoredApiBaseUrl(appCtx, candidateBase);
                    }
                    return primary.reply;
                }
                if (primary.errorMessage != null && !primary.errorMessage.isEmpty()) {
                    lastError = primary.errorMessage;
                }

                // 2. Fallback endpoint: POST /api/chat (supports older Render deployments returning 404 or transient drops)
                if (
                    !sRequestCancelled
                        && (primary.statusCode == 404 || primary.nonJson || primary.networkFailed || primary.statusCode >= 500)
                ) {
                    HttpAttempt fallback = executePostWithWarmupRetry(candidateBase, "/api/chat", chatBody);
                    if (fallback.reply != null && !fallback.reply.isEmpty()) {
                        sWarmConnectedApiBase = candidateBase;
                        if (!candidateBase.equals(apiBase)) {
                            HinataAssistantPlugin.saveStoredApiBaseUrl(appCtx, candidateBase);
                        }
                        return fallback.reply;
                    }
                    if (fallback.errorMessage != null && !fallback.errorMessage.isEmpty()) {
                        lastError = fallback.errorMessage;
                    }
                }
            }

            if (lastError != null && !lastError.isEmpty()) {
                return lastError;
            }
            return "StudyQuiz AI server is waking up or temporarily busy. Please tap Send once more.";
        } catch (Throwable e) {
            return "Could not reach StudyQuiz AI server right now. Please check your internet connection and tap Send again.";
        }
    }

    private static final class HttpAttempt {
        int statusCode = 0;
        boolean nonJson = false;
        boolean networkFailed = false;
        @Nullable String reply = null;
        @Nullable String errorMessage = null;
    }

    private static HttpAttempt executePostWithWarmupRetry(String apiBase, String endpointPath, JSONObject bodyJson) {
        HttpAttempt last = new HttpAttempt();
        String url = apiBase + endpointPath;
        String payloadStr = bodyJson.toString();

        for (int attempt = 0; attempt < 2; attempt++) {
            if (sRequestCancelled) return last;
            HttpAttempt current = new HttpAttempt();
            try {
                Request.Builder reqBuilder = new Request.Builder()
                    .url(url)
                    .header("Accept", "application/json")
                    .post(RequestBody.create(payloadStr, JSON_MEDIA));
                if (attempt > 0) {
                    // Force a fresh socket on retry so stale pooled connections never fail twice
                    reqBuilder.header("Connection", "close");
                }
                Call call = sHttpClient.newCall(reqBuilder.build());
                sActiveHttpCall = call;

                try (Response response = call.execute()) {
                    current.statusCode = response.code();
                    String respText = response.body() != null ? response.body().string() : "";
                    String trimmed = respText.trim();

                    if (trimmed.startsWith("{")) {
                        try {
                            JSONObject json = new JSONObject(trimmed);
                            String extractedReply = extractStringField(json, "reply", "answer", "text", "explanation");
                            if (extractedReply != null && !extractedReply.isEmpty()) {
                                current.reply = extractedReply;
                                return current;
                            }
                            String extractedErr = extractStringField(json, "error", "message");
                            if (extractedErr != null && !extractedErr.isEmpty()) {
                                current.errorMessage = extractedErr;
                                if (current.statusCode < 500) {
                                    return current;
                                }
                            }
                        } catch (Throwable ignored) {
                            current.nonJson = true;
                        }
                    } else {
                        current.nonJson = true;
                    }
                }
            } catch (SocketTimeoutException timeoutEx) {
                if (sRequestCancelled) return current;
                current.networkFailed = true;
                current.errorMessage = "StudyQuiz AI server is waking up from sleep and took a little too long. Please tap Send once more (it should reply fast now!).";
            } catch (UnknownHostException hostEx) {
                if (sRequestCancelled) return current;
                current.networkFailed = true;
                current.errorMessage = "Cannot reach StudyQuiz AI server right now. Please check your Mobile Data / Wi-Fi connection and try again.";
            } catch (IOException ioEx) {
                if (sRequestCancelled) return current;
                current.networkFailed = true;
                current.errorMessage = "Connection to StudyQuiz AI server was interrupted while waking up. Please tap Send once more.";
            }

            last = current;
            // On 404 or non-JSON HTML proxy response, let caller immediately fall back to /api/chat or next server without wasting a warmup cycle
            if (current.statusCode == 404 || (current.nonJson && current.statusCode < 500)) {
                return current;
            }
            // Retry once after properly waking up sleeping Render server (timeout / IOException / 502 / 503 / 504 / HTML cold start)
            if (attempt == 0 && !sRequestCancelled) {
                updateThinkingStatusUi("Waking AI server... just a sec...");
                wakeUpServerHealth(apiBase);
            }
        }
        return last;
    }

    @Nullable
    private static String extractStringField(JSONObject json, String... keys) {
        for (String key : keys) {
            if (json.has(key) && !json.isNull(key)) {
                String val = json.optString(key, "").trim();
                if (!val.isEmpty()) return val;
            }
        }
        return null;
    }

    private static boolean wakeUpServerHealth(String apiBase) {
        for (int i = 0; i < 2; i++) {
            if (sRequestCancelled) return false;
            try {
                Request healthReq = new Request.Builder()
                    .url(apiBase + "/api/health")
                    .header("Accept", "application/json")
                    .header("Connection", "close")
                    .get()
                    .build();
                try (Response resp = sHealthClient.newCall(healthReq).execute()) {
                    if (resp.isSuccessful()) {
                        return true;
                    }
                }
            } catch (Throwable ignored) {}
            try {
                Thread.sleep(1500L);
            } catch (InterruptedException ignored) {
                return false;
            }
        }
        return false;
    }

    private void cancelActiveRequest() {
        cancelInFlightRequestFromOutside();
        updateChromeVisibility();
    }

    private void renderSessionTurns() {
        answerMessagesList.removeAllViews();
        List<SessionTurn> copy;
        synchronized (sSessionTurns) {
            copy = new ArrayList<>(sSessionTurns);
        }

        int screenW = getResources().getDisplayMetrics().widthPixels;
        int userMaxW = Math.round(screenW * 0.74f);

        for (SessionTurn turn : copy) {
            boolean isUser = "user".equals(turn.role);

            // Outer row controls standard AI chat alignment: User RIGHT, AI LEFT full-width
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(isUser ? Gravity.END : Gravity.START);
            LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            );
            rowLp.bottomMargin = dp(12);
            row.setLayoutParams(rowLp);

            LinearLayout bubble = new LinearLayout(this);
            bubble.setOrientation(LinearLayout.VERTICAL);

            if (isUser) {
                // Right-aligned violet-to-cyan gradient user prompt bubble (exact match to neon mockup!)
                GradientDrawable uBg = new GradientDrawable(
                    GradientDrawable.Orientation.TL_BR,
                    new int[] { 0xFF7C3AED, 0xFF3B82F6, 0xFF0284C7 }
                );
                uBg.setCornerRadii(new float[] {
                    dp(20), dp(20),
                    dp(20), dp(20),
                    dp(6), dp(6),
                    dp(20), dp(20)
                });
                bubble.setBackground(uBg);
                bubble.setPadding(dp(16), dp(11), dp(16), dp(11));

                if (!turn.imagesBase64.isEmpty()) {
                    HorizontalScrollView userImgScroll = new HorizontalScrollView(this);
                    userImgScroll.setHorizontalScrollBarEnabled(false);
                    LinearLayout userImgRow = new LinearLayout(this);
                    userImgRow.setOrientation(LinearLayout.HORIZONTAL);
                    for (int idx = 0; idx < turn.imagesBase64.size(); idx++) {
                        String b64 = turn.imagesBase64.get(idx);
                        try {
                            byte[] imgBytes = Base64.decode(b64, Base64.DEFAULT);
                            Bitmap thumb = BitmapFactory.decodeByteArray(imgBytes, 0, imgBytes.length);
                            if (thumb != null) {
                                ImageView iv = new ImageView(this);
                                iv.setImageBitmap(thumb);
                                iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
                                LinearLayout.LayoutParams ivLp = new LinearLayout.LayoutParams(
                                    turn.imagesBase64.size() > 1 ? dp(104) : dp(140),
                                    turn.imagesBase64.size() > 1 ? dp(70) : dp(84)
                                );
                                if (idx < turn.imagesBase64.size() - 1) {
                                    ivLp.rightMargin = dp(6);
                                }
                                iv.setLayoutParams(ivLp);
                                userImgRow.addView(iv);
                            }
                        } catch (Throwable ignored) {}
                    }
                    userImgScroll.addView(userImgRow);
                    LinearLayout.LayoutParams scrollLp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    );
                    scrollLp.bottomMargin = dp(6);
                    userImgScroll.setLayoutParams(scrollLp);
                    bubble.addView(userImgScroll);
                }

                TextView tv = new TextView(this);
                tv.setTextIsSelectable(true);
                tv.setText(turn.text);
                tv.setTextColor(Color.WHITE);
                tv.setTextSize(15f);
                tv.setLineSpacing(dp(2), 1.06f);
                tv.setMaxWidth(userMaxW);
                bubble.addView(tv, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ));

                row.addView(bubble, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ));
            } else {
                // Left-aligned full-width plum frosted-glass Hinata AI response card (exact match to neon mockup!)
                GradientDrawable aBg = new GradientDrawable();
                aBg.setColor(0xD41C1324);
                aBg.setStroke(dp(1), 0x45F472B6);
                aBg.setCornerRadii(new float[] {
                    dp(18), dp(18),
                    dp(18), dp(18),
                    dp(18), dp(18),
                    dp(18), dp(18)
                });
                bubble.setBackground(aBg);
                bubble.setPadding(dp(16), dp(13), dp(16), dp(14));

                TextView senderTag = new TextView(this);
                senderTag.setText("✦ Hinata AI");
                senderTag.setTextColor(0xFFFF4D8D);
                senderTag.setTextSize(12.5f);
                senderTag.setTypeface(Typeface.DEFAULT_BOLD);
                LinearLayout.LayoutParams tagLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                );
                tagLp.bottomMargin = dp(6);
                senderTag.setLayoutParams(tagLp);
                bubble.addView(senderTag);

                TextView tv = new TextView(this);
                tv.setTextIsSelectable(true);
                tv.setText(formatRichAiSpannable(turn.text));
                tv.setTextColor(0xFFF8FAFC);
                tv.setTextSize(15.5f);
                tv.setLineSpacing(dp(3), 1.12f);
                bubble.addView(tv, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ));

                LinearLayout.LayoutParams aiBubbleLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                );
                aiBubbleLp.rightMargin = dp(8);
                row.addView(bubble, aiBubbleLp);
            }

            answerMessagesList.addView(row);
        }

        scrollAnswerToBottomWithoutStealingFocus();
        updateChromeVisibility();
    }

    private void updateChromeVisibility() {
        boolean hasTurns;
        synchronized (sSessionTurns) {
            hasTurns = !sSessionTurns.isEmpty();
        }

        // While actively resizing/confirming a screen selection box, hide bottomColumn so the user
        // can stretch corners/edges all the way down the screen and tap ✓ Use Selection cleanly!
        if (isSelectingOnScreen && isAdjustingCropSelection) {
            hideSoftKeyboard();
            rootLayout.setBackgroundColor(Color.TRANSPARENT);
            bottomColumn.setVisibility(View.GONE);
            if (thinkingWarpScanView != null) {
                thinkingWarpScanView.setScanning(false);
            }
            return;
        }
        bottomColumn.setVisibility(View.VISIBLE);

        // CRITICAL UX RULE:
        // During AI processing (sRequestInFlight == true), NEVER cover the full screen and NEVER keep keyboard open!
        // Show ONLY the compact "Just a sec..." Warp Scan bar at the bottom + right-aligned "Minimise" pill!
        if (sRequestInFlight) {
            hideSoftKeyboard();
            rootLayout.setBackgroundColor(Color.TRANSPARENT);
            answerCardContainer.setVisibility(View.GONE);
            floatingPillsRow.setVisibility(View.GONE);
            promptCard.setVisibility(View.GONE);
            topBarRow.setVisibility(View.VISIBLE);
            selectAgainPillBtn.setVisibility(View.GONE);
            if (askInAppTopPillBtn != null) {
                askInAppTopPillBtn.setVisibility(View.GONE);
            }
            if (topBarSpacer != null) {
                topBarSpacer.setVisibility(View.VISIBLE);
            }
            if (minimisePillLabel != null) {
                minimisePillLabel.setVisibility(View.VISIBLE);
            }
            minimisePillBtn.setVisibility(View.VISIBLE);
            thinkingBar.setVisibility(View.VISIBLE);
            if (thinkingWarpScanView != null) {
                thinkingWarpScanView.setScanning(true);
            }
            if (thinkLabelView != null) {
                thinkLabelView.setText(sThinkingStatusText);
            }
            wasAnswerCardVisible = false;
            return;
        }

        if (thinkingWarpScanView != null) {
            thinkingWarpScanView.setScanning(false);
        }

        // In-Overlay 90%-Height AI Smartboard mode: keep soft crimson-pink top action pills cleanly above the Smartboard!
        if (isSmartboardOverlayOpen && !isSelectingOnScreen) {
            hideSoftKeyboard();
            rootLayout.setBackgroundColor(0x660D030A);
            answerCardContainer.setVisibility(View.GONE);
            floatingPillsRow.setVisibility(View.GONE);
            promptCard.setVisibility(View.GONE);
            thinkingBar.setVisibility(View.GONE);
            topBarRow.setVisibility(View.VISIBLE);
            selectAgainPillBtn.setVisibility(View.VISIBLE);
            if (askInAppTopPillBtn != null) {
                askInAppTopPillBtn.setVisibility(View.VISIBLE);
            }
            if (topBarSpacer != null) {
                topBarSpacer.setVisibility(View.GONE);
            }
            if (minimisePillLabel != null) {
                float density = getResources().getDisplayMetrics().density;
                int screenWidthDp = Math.round(getResources().getDisplayMetrics().widthPixels / Math.max(1f, density));
                minimisePillLabel.setVisibility(screenWidthDp < 345 ? View.GONE : View.VISIBLE);
            }
            minimisePillBtn.setVisibility(View.VISIBLE);
            if (smartboardCardContainer != null) {
                int screenH = getResources().getDisplayMetrics().heightPixels;
                int targetSbH = Math.max(dp(420), Math.round(screenH * 0.90f) - dp(76));
                ViewGroup.LayoutParams sbLp = smartboardCardContainer.getLayoutParams();
                if (sbLp != null && sbLp.height != targetSbH) {
                    sbLp.height = targetSbH;
                    smartboardCardContainer.setLayoutParams(sbLp);
                }
                smartboardCardContainer.setVisibility(View.VISIBLE);
            }
            wasAnswerCardVisible = false;
            return;
        }

        if (smartboardCardContainer != null) {
            smartboardCardContainer.setVisibility(View.GONE);
        }

        boolean showAnswerCard = (hasTurns || liveActive) && !isSelectingOnScreen;

        // Subtle crimson-obsidian backdrop tint only when sheet or initial bar is open
        rootLayout.setBackgroundColor(isSelectingOnScreen ? Color.TRANSPARENT : 0x4A0D030A);

        if (showAnswerCard) {
            // Ensure answer sheet rises cleanly to ~75% of screen height from bottom (keyboard stays hidden!)
            updateSheetHeightForCurrentViewport();
            answerCardContainer.setVisibility(View.VISIBLE);
            if (!wasAnswerCardVisible) {
                hideSoftKeyboard();
                answerCardContainer.setTranslationY(dp(110));
                answerCardContainer.setAlpha(0f);
                answerCardContainer.animate()
                    .translationY(0f)
                    .alpha(1f)
                    .setDuration(260L)
                    .setInterpolator(new DecelerateInterpolator())
                    .start();
            }
            wasAnswerCardVisible = true;
        } else {
            answerCardContainer.setVisibility(View.GONE);
            wasAnswerCardVisible = false;
        }

        thinkingBar.setVisibility(View.GONE);
        promptCard.setVisibility(View.VISIBLE);
        topBarRow.setVisibility(showAnswerCard ? View.VISIBLE : View.GONE);
        selectAgainPillBtn.setVisibility(showAnswerCard ? View.VISIBLE : View.GONE);
        if (askInAppTopPillBtn != null) {
            askInAppTopPillBtn.setVisibility(showAnswerCard ? View.VISIBLE : View.GONE);
        }
        if (topBarSpacer != null) {
            topBarSpacer.setVisibility(View.GONE);
        }
        if (minimisePillLabel != null) {
            float density = getResources().getDisplayMetrics().density;
            int screenWidthDp = Math.round(getResources().getDisplayMetrics().widthPixels / Math.max(1f, density));
            // On ultra-narrow Android screens (< 345dp), compact Minimise to icon-only so Select & ASK IN APP stay crisp
            minimisePillLabel.setVisibility(screenWidthDp < 345 ? View.GONE : View.VISIBLE);
        }
        minimisePillBtn.setVisibility(showAnswerCard ? View.VISIBLE : View.GONE);
        floatingPillsRow.setVisibility(!showAnswerCard ? View.VISIBLE : View.GONE);
        applySelectedActionPillStyles();
    }

    private void minimiseToHinataSticker() {
        hideSoftKeyboard();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            Toast.makeText(
                this,
                "Allow 'Display over other apps' so Hinata sticker can float over other apps.",
                Toast.LENGTH_SHORT
            ).show();
            try {
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getPackageName())
                );
                startActivityForResult(permIntent, REQ_OVERLAY_FOR_MINIMISE);
                return;
            } catch (Throwable ignored) {}
        }
        launchMinimizedStickerAndFinish();
    }

    private void launchMinimizedStickerAndFinish() {
        saveDraftPromptBeforeTransition();
        isMinimizing = true;
        isInitialFreshScreenStillCurrent = false;
        recycleLocalBitmap();
        HinataAssistantPlugin.clearCachedAssistBitmapOnly();
        hideSoftKeyboard();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
            try {
                Intent svc = new Intent(this, HinataAssistantService.class);
                svc.setAction(HinataAssistantService.ACTION_SHOW_STICKER);
                startService(svc);
            } catch (Throwable ignored) {}
        }
        finish();
        overridePendingTransition(0, 0);
    }

    private void closeCompletely() {
        isMinimizing = false;
        HinataAssistantPlugin.clearAssistMemory();
        finish();
        overridePendingTransition(0, 0);
    }

    private void toggleSpeakLastAnswer() {
        if (!ttsReady || textToSpeech == null) return;
        if (ttsSpeaking) {
            textToSpeech.stop();
            ttsSpeaking = false;
            if (ttsSpeakerIcon != null) ttsSpeakerIcon.setActive(false);
            return;
        }
        String lastAnswer = "";
        synchronized (sSessionTurns) {
            for (int i = sSessionTurns.size() - 1; i >= 0; i--) {
                if ("assistant".equals(sSessionTurns.get(i).role)) {
                    lastAnswer = sSessionTurns.get(i).text;
                    break;
                }
            }
        }
        if (lastAnswer.isEmpty()) return;
        String clean = stripRichMarkup(lastAnswer);
        ttsSpeaking = true;
        if (ttsSpeakerIcon != null) ttsSpeakerIcon.setActive(true);
        textToSpeech.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "hinata_assist_tts");
    }

    // -------------------------------------------------------------------------
    // Real-time Gemini 3.8 Live API Voice via /ws/live-assistant (OkHttp WS)
    // -------------------------------------------------------------------------
    private void toggleLiveVoice() {
        if (liveActive) {
            stopLiveVoice();
            return;
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, REQ_RECORD_AUDIO);
            } else {
                Toast.makeText(this, "Microphone permission is required for Live Voice.", Toast.LENGTH_SHORT).show();
            }
            return;
        }

        startLiveVoiceSession();
    }

    @Override
    public void onRequestPermissionsResult(
        int requestCode,
        @NonNull String[] permissions,
        @NonNull int[] grantResults
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_RECORD_AUDIO) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                startLiveVoiceSession();
            } else {
                Toast.makeText(
                    this,
                    "Microphone permission is required to talk live with Hinata.",
                    Toast.LENGTH_SHORT
                ).show();
            }
        }
    }

    private void startLiveVoiceSession() {
        liveActive = true;
        liveTranscriptBuilder.setLength(0);
        exitScreenSelectionMode();
        updateLiveMicUi(true);
        updateChromeVisibility();

        String httpBase = sWarmConnectedApiBase != null
            ? sWarmConnectedApiBase
            : HinataAssistantPlugin.getStoredApiBaseUrl(this);
        String wsUrl = httpBase.replaceFirst("^http", "ws") + "/ws/live-assistant";

        Request req = new Request.Builder().url(wsUrl).build();
        liveWebSocket = httpClient.newWebSocket(req, new WebSocketListener() {
            @Override
            public void onOpen(@NonNull WebSocket webSocket, @NonNull Response response) {
                try {
                    JSONObject init = new JSONObject();
                    init.put("type", "init");
                    webSocket.send(init.toString());

                    // Send attached cropped screenshots (or full assist screenshot) immediately to Gemini Live!
                    List<String> staged = getStagedImagesSnapshot();
                    if (!staged.isEmpty()) {
                        for (String img : staged) {
                            if (img == null || img.isEmpty()) continue;
                            JSONObject frame = new JSONObject();
                            frame.put("type", "image");
                            frame.put("data", img);
                            frame.put("mimeType", "image/jpeg");
                            webSocket.send(frame.toString());
                        }
                    } else if (localAssistBitmap != null && !localAssistBitmap.isRecycled()) {
                        String img = HinataAssistantPlugin.encodeBitmapJpeg(localAssistBitmap, 1024, 75);
                        if (img != null && !img.isEmpty()) {
                            JSONObject frame = new JSONObject();
                            frame.put("type", "image");
                            frame.put("data", img);
                            frame.put("mimeType", "image/jpeg");
                            webSocket.send(frame.toString());
                        }
                    }
                } catch (Throwable ignored) {}
                startMicAndSpeakerStreaming(webSocket);
            }

            @Override
            public void onMessage(@NonNull WebSocket webSocket, @NonNull String text) {
                try {
                    JSONObject msg = new JSONObject(text);
                    String type = msg.optString("type", "");
                    if ("audio".equals(type)) {
                        String b64 = msg.optString("data", "");
                        if (!b64.isEmpty()) {
                            byte[] pcm24k = Base64.decode(b64, Base64.DEFAULT);
                            if (audioTrack != null) {
                                audioTrack.write(pcm24k, 0, pcm24k.length);
                            }
                        }
                    } else if ("output_transcript".equals(type)) {
                        String chunk = msg.optString("text", "");
                        if (!chunk.isEmpty()) {
                            mainHandler.post(() -> appendLiveTranscriptChunk(chunk));
                        }
                    } else if ("turn_complete".equals(type)) {
                        mainHandler.post(() -> finalizeLiveTranscriptTurn());
                    } else if ("error".equals(type)) {
                        String err = msg.optString("message", "Live voice disconnected.");
                        mainHandler.post(() -> {
                            Toast.makeText(HinataAssistActivity.this, err, Toast.LENGTH_SHORT).show();
                            stopLiveVoice();
                        });
                    }
                } catch (Throwable ignored) {}
            }

            @Override
            public void onFailure(@NonNull WebSocket webSocket, @NonNull Throwable t, @Nullable Response response) {
                mainHandler.post(() -> {
                    if (liveActive) {
                        Toast.makeText(
                            HinataAssistActivity.this,
                            "Live voice server is waking up or unavailable right now. Please try again in a moment.",
                            Toast.LENGTH_SHORT
                        ).show();
                    }
                    stopLiveVoice();
                });
            }

            @Override
            public void onClosed(@NonNull WebSocket webSocket, int code, @NonNull String reason) {
                mainHandler.post(() -> stopLiveVoice());
            }
        });
    }

    private void startMicAndSpeakerStreaming(WebSocket ws) {
        try {
            int outMinBuf = AudioTrack.getMinBufferSize(
                24000,
                AudioFormat.CHANNEL_OUT_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            );
            audioTrack = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build())
                .setAudioFormat(new AudioFormat.Builder()
                    .setSampleRate(24000)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build())
                .setBufferSizeInBytes(Math.max(outMinBuf * 2, 9600))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build();
            audioTrack.play();

            int inMinBuf = AudioRecord.getMinBufferSize(
                16000,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            );
            audioRecord = new AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                16000,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                Math.max(inMinBuf * 2, 6400)
            );
            audioRecord.startRecording();

            micCaptureThread = new Thread(() -> {
                byte[] buf = new byte[3200]; // ~100ms of 16kHz PCM16
                while (liveActive && audioRecord != null) {
                    int read = audioRecord.read(buf, 0, buf.length);
                    if (read > 0 && liveWebSocket != null) {
                        try {
                            String b64 = Base64.encodeToString(buf, 0, read, Base64.NO_WRAP);
                            JSONObject pkt = new JSONObject();
                            pkt.put("type", "audio");
                            pkt.put("data", b64);
                            ws.send(pkt.toString());
                        } catch (Throwable ignored) {}
                    }
                }
            }, "HinataLiveMic");
            micCaptureThread.start();
        } catch (Throwable ignored) {
            mainHandler.post(this::stopLiveVoice);
        }
    }

    private void appendLiveTranscriptChunk(String chunk) {
        liveTranscriptBuilder.append(chunk);
        if (activeLiveTranscriptView == null) {
            activeLiveTranscriptView = new TextView(this);
            activeLiveTranscriptView.setTextColor(0xFFBAE6FD);
            activeLiveTranscriptView.setTextSize(14.5f);
            activeLiveTranscriptView.setLineSpacing(dp(3), 1.05f);
            answerMessagesList.addView(activeLiveTranscriptView);
        }
        activeLiveTranscriptView.setText(formatRichAiSpannable(liveTranscriptBuilder.toString()));
        scrollAnswerToBottomWithoutStealingFocus();
    }

    private void finalizeLiveTranscriptTurn() {
        String text = liveTranscriptBuilder.toString().trim();
        liveTranscriptBuilder.setLength(0);
        activeLiveTranscriptView = null;
        if (!text.isEmpty()) {
            synchronized (sSessionTurns) {
                sSessionTurns.add(new SessionTurn("assistant", text));
            }
            renderSessionTurns();
        }
    }

    private void stopLiveVoice() {
        liveActive = false;
        activeLiveTranscriptView = null;
        if (liveWebSocket != null) {
            try {
                liveWebSocket.close(1000, "Stopped");
            } catch (Throwable ignored) {}
            liveWebSocket = null;
        }
        if (audioRecord != null) {
            try {
                audioRecord.stop();
                audioRecord.release();
            } catch (Throwable ignored) {}
            audioRecord = null;
        }
        if (audioTrack != null) {
            try {
                audioTrack.stop();
                audioTrack.release();
            } catch (Throwable ignored) {}
            audioTrack = null;
        }
        updateLiveMicUi(false);
    }

    private void updateLiveMicUi(boolean active) {
        if (liveMicBtn == null) return;
        if (active) {
            GradientDrawable bg = new GradientDrawable();
            bg.setShape(GradientDrawable.OVAL);
            bg.setColor(0xFFE11D48);
            bg.setStroke(dp(1), 0xFFFF80B5);
            liveMicBtn.setBackground(bg);
        } else {
            liveMicBtn.setBackground(new NeonCrimsonGlassDrawable(this, 22f, true, false));
        }
        if (liveMicIcon != null) {
            liveMicIcon.setRecording(active);
        }
    }

    // -------------------------------------------------------------------------
    // Native Rich Multi-Color + Glow + Highlight + Underline Renderer
    // -------------------------------------------------------------------------
    private static final Pattern RICH_TOKEN_PATTERN = Pattern.compile(
        "\\{\\{([a-zA-Z-]+):([^}]+)\\}\\}"
            + "|==([^=\\n]+)=="
            + "|__([^_\\n]+)__"
            + "|\\*\\*([^*\\n]+)\\*\\*"
            + "|`([^`\\n]+)`"
    );

    private static String normalizeStrayHtmlFormattingNative(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        return raw
            .replaceAll("(?i)<mark\\b[^>]*>([\\s\\S]*?)</mark>", "==$1==")
            .replaceAll("(?i)<u\\b[^>]*>([\\s\\S]*?)</u>", "__$1__")
            .replaceAll("(?i)<(?:b|strong)\\b[^>]*>([\\s\\S]*?)</(?:b|strong)>", "**$1**")
            .replaceAll("(?i)<br\\s*/?>", "\n")
            .replaceAll("(?i)</?(?:span|font|div|p)\\b[^>]*>", "");
    }

    /**
     * Automatically upgrades plain Markdown bold lead-ins (**Term:**, **Correct Answer:**, **Formula:**, etc.)
     * into vibrant multi-color + glow tokens when the model didn't wrap them in {{color:...}}.
     */
    private static String enrichMarkdownWithSemanticColorsNative(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        String t = raw;
        t = t.replaceAll(
            "(?m)\\*\\*((?:Correct Answer|Verified Answer|Final Answer|सही उत्तर|सत्यापित उत्तर)[^*\\n]{0,40})\\*\\*",
            "{{glow-green:$1}}"
        );
        t = t.replaceAll(
            "(?m)\\*\\*((?:Answer|Solution|उत्तर|हल|Explanation|व्याख्या)\\s*:?)\\*\\*",
            "{{emerald:$1}}"
        );
        t = t.replaceAll(
            "(?m)\\*\\*((?:Formula|Equation|SI Unit|सूत्र|समीकरण|मात्रक)[^*\\n]{0,36})\\*\\*",
            "{{cyan:$1}}"
        );
        t = t.replaceAll(
            "(?m)\\*\\*((?:Exam Tip|Marking Tip|Key Insight|Why High-Value|Mnemonic|बोर्ड टिप|परीक्षा टिप|मुख्य बिंदु)[^*\\n]{0,40})\\*\\*",
            "{{gold:$1}}"
        );
        t = t.replaceAll(
            "(?m)\\*\\*((?:Common Mistake|Warning|Trap|Exception|अपवाद|सावधानी|गलती)[^*\\n]{0,40})\\*\\*",
            "{{pink:$1}}"
        );
        return t;
    }

    private static CharSequence formatRichAiSpannable(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        String cleaned = enrichMarkdownWithSemanticColorsNative(normalizeStrayHtmlFormattingNative(raw));
        SpannableStringBuilder out = new SpannableStringBuilder();
        String[] lines = cleaned.split("\\r?\\n");
        String[] bulletPalette = new String[] { "cyan", "gold", "emerald", "purple", "orange", "pink" };
        int bulletColorIdx = 0;

        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            String trimmed = line.trim();
            int lineStart = out.length();

            if (trimmed.startsWith("### ")) {
                appendInlineRich(out, trimmed.substring(4), 0);
                out.setSpan(new StyleSpan(Typeface.BOLD), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new ForegroundColorSpan(0xFFF0ABFC), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new RelativeSizeSpan(1.06f), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (trimmed.startsWith("## ") || trimmed.startsWith("# ")) {
                String head = trimmed.replaceFirst("^#{1,2}\\s+", "");
                appendInlineRich(out, head, 0);
                out.setSpan(new StyleSpan(Typeface.BOLD), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new ForegroundColorSpan(0xFF67E8F9), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new RelativeSizeSpan(1.12f), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (trimmed.startsWith("> ")) {
                appendInlineRich(out, trimmed.substring(2), 0);
                out.setSpan(new ForegroundColorSpan(0xFFFDE68A), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new BackgroundColorSpan(0x28F59E0B), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (trimmed.startsWith("- ") || trimmed.startsWith("* ") || trimmed.startsWith("• ")) {
                String body = trimmed.replaceFirst("^[-*•]\\s+", "");
                if (!body.contains("{{")) {
                    String cTag = bulletPalette[bulletColorIdx % bulletPalette.length];
                    bulletColorIdx++;
                    body = body.replaceFirst("^\\*\\*([^*\\n]{2,55}:?)\\*\\*", "{{" + cTag + ":$1}}");
                }
                out.append("• ");
                appendInlineRich(out, body, 0);
            } else {
                appendInlineRich(out, line, 0);
            }

            if (i < lines.length - 1) {
                out.append("\n");
            }
        }
        return out;
    }

    private static void appendInlineRich(SpannableStringBuilder out, String text, int depth) {
        if (text == null || text.isEmpty()) return;
        if (depth > 3) {
            out.append(text);
            return;
        }
        Matcher m = RICH_TOKEN_PATTERN.matcher(text);
        int last = 0;
        while (m.find()) {
            if (m.start() > last) {
                out.append(text.substring(last, m.start()));
            }
            int spanStart = out.length();
            if (m.group(1) != null && m.group(2) != null) {
                String tag = m.group(1).toLowerCase(Locale.US);
                String inner = m.group(2);
                appendInlineRich(out, inner, depth + 1);
                int spanEnd = out.length();
                out.setSpan(new StyleSpan(Typeface.BOLD), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                if ("formula".equals(tag)) {
                    out.setSpan(new TypefaceSpan("monospace"), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                    out.setSpan(new ForegroundColorSpan(0xFFA5F3FC), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                    out.setSpan(new BackgroundColorSpan(0x3306B6D4), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                } else if ("quote".equals(tag)) {
                    out.setSpan(new StyleSpan(Typeface.ITALIC), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                    out.setSpan(new ForegroundColorSpan(0xFFFDE68A), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                } else if ("highlight".equals(tag)) {
                    out.setSpan(new BackgroundColorSpan(0x55FACC15), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                    out.setSpan(new ForegroundColorSpan(0xFFFEF08A), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                } else {
                    out.setSpan(new ForegroundColorSpan(colorForTag(tag)), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                    int bgGlow = bgGlowColorForTag(tag);
                    if (bgGlow != 0) {
                        out.setSpan(new BackgroundColorSpan(bgGlow), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                    }
                }
            } else if (m.group(3) != null) {
                appendInlineRich(out, m.group(3), depth + 1);
                int spanEnd = out.length();
                out.setSpan(new BackgroundColorSpan(0x55FACC15), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new ForegroundColorSpan(0xFFFEF08A), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new StyleSpan(Typeface.BOLD), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (m.group(4) != null) {
                appendInlineRich(out, m.group(4), depth + 1);
                int spanEnd = out.length();
                out.setSpan(new UnderlineSpan(), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new ForegroundColorSpan(0xFFE0F2FE), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (m.group(5) != null) {
                appendInlineRich(out, m.group(5), depth + 1);
                out.setSpan(new StyleSpan(Typeface.BOLD), spanStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (m.group(6) != null) {
                out.append(m.group(6));
                int spanEnd = out.length();
                out.setSpan(new TypefaceSpan("monospace"), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new ForegroundColorSpan(0xFF67E8F9), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
            }
            last = m.end();
        }
        if (last < text.length()) {
            out.append(text.substring(last));
        }
    }

    private static int colorForTag(String tag) {
        switch (tag) {
            case "gold":
            case "amber":
            case "glow-gold":
                return 0xFFFDE047;
            case "orange":
            case "glow-orange":
                return 0xFFFB923C;
            case "cyan":
            case "glow-cyan":
                return 0xFF67E8F9;
            case "blue":
            case "glow-blue":
                return 0xFF7DD3FC;
            case "green":
            case "emerald":
            case "glow-green":
                return 0xFF6EE7B7;
            case "neon":
            case "glow-neon":
                return 0xFFBEF264;
            case "pink":
            case "rose":
            case "glow-pink":
                return 0xFFF472B6;
            case "red":
            case "glow-red":
                return 0xFFFDA4AF;
            case "purple":
            case "violet":
            case "glow-purple":
                return 0xFFF0ABFC;
            case "black":
                return 0xFFE2E8F0;
            default:
                return 0xFFFFFFFF;
        }
    }

    private static int bgGlowColorForTag(String tag) {
        if ("black".equals(tag)) return 0x660F172A;
        if (!tag.startsWith("glow-")) return 0;
        switch (tag) {
            case "glow-green":
                return 0x3810B981;
            case "glow-cyan":
            case "glow-blue":
                return 0x3806B6D4;
            case "glow-gold":
                return 0x38FACC15;
            case "glow-orange":
                return 0x38F97316;
            case "glow-red":
            case "glow-pink":
                return 0x38F43F5E;
            case "glow-purple":
                return 0x38D946EF;
            case "glow-neon":
                return 0x3884CC16;
            case "glow-white":
                return 0x28FFFFFF;
            default:
                return 0;
        }
    }

    private static String stripRichMarkup(String raw) {
        if (raw == null) return "";
        String t = normalizeStrayHtmlFormattingNative(raw);
        for (int i = 0; i < 3; i++) {
            t = t.replaceAll("\\{\\{[a-zA-Z-]+:([\\s\\S]*?)\\}\\}", "$1");
            t = t.replaceAll("==([\\s\\S]*?)==", "$1");
            t = t.replaceAll("__([\\s\\S]*?)__", "$1");
            t = t.replaceAll("\\*\\*([\\s\\S]*?)\\*\\*", "$1");
            t = t.replaceAll("`([^`]+)`", "$1");
        }
        return t.replaceAll("(?m)^#{1,4}\\s+", "").trim();
    }

    // -------------------------------------------------------------------------
    // Neon Crimson-Magenta Frosted Glass Surface Drawable (Hardware-Accelerated)
    // -------------------------------------------------------------------------
    private static final class NeonCrimsonGlassDrawable extends Drawable {
        private final float density;
        private final float cornerRadiusDp;
        private final boolean isCircle;
        private final boolean richCardGlow;
        private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint sheenPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint sheenPaint2 = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint outerHaloPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint midGlowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint borderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF rect = new RectF();
        private int lastW = -1;
        private int lastH = -1;
        private boolean selectedPurple = false;

        NeonCrimsonGlassDrawable(Context ctx, float cornerRadiusDp, boolean isCircle, boolean richCardGlow) {
            this.density = ctx.getResources().getDisplayMetrics().density;
            this.cornerRadiusDp = cornerRadiusDp;
            this.isCircle = isCircle;
            this.richCardGlow = richCardGlow;

            outerHaloPaint.setStyle(Paint.Style.STROKE);
            outerHaloPaint.setStrokeWidth(6.5f * density);
            outerHaloPaint.setColor(0x28FF1E6E);

            midGlowPaint.setStyle(Paint.Style.STROKE);
            midGlowPaint.setStrokeWidth(3.2f * density);
            midGlowPaint.setColor(0x5EFF2E7E);

            borderPaint.setStyle(Paint.Style.STROKE);
            borderPaint.setStrokeWidth(1.45f * density);
        }

        void setSelectedPurple(boolean selected) {
            if (this.selectedPurple == selected) return;
            this.selectedPurple = selected;
            if (selected) {
                outerHaloPaint.setColor(0x48A855F7);
                midGlowPaint.setColor(0x88C084FC);
                borderPaint.setStrokeWidth(1.85f * density);
            } else {
                outerHaloPaint.setColor(0x28FF1E6E);
                midGlowPaint.setColor(0x5EFF2E7E);
                borderPaint.setStrokeWidth(1.45f * density);
            }
            lastW = -1;
            lastH = -1;
            invalidateSelf();
        }

        private void rebuildShaders(int w, int h) {
            lastW = w;
            lastH = h;
            if (w <= 0 || h <= 0) return;

            if (selectedPurple) {
                // Vibrant Neon Purple frosted glass fill for selected action pill!
                fillPaint.setShader(new LinearGradient(
                    0f, 0f, w, h,
                    new int[] { 0xF56D28D9, 0xF54C1D95, 0xF57E22CE },
                    new float[] { 0f, 0.52f, 1f },
                    Shader.TileMode.CLAMP
                ));

                borderPaint.setShader(new LinearGradient(
                    0f, 0f, w, h,
                    new int[] { 0xFFF0ABFC, 0xFFC084FC, 0xFFA855F7, 0xFFF0ABFC },
                    new float[] { 0f, 0.35f, 0.70f, 1f },
                    Shader.TileMode.CLAMP
                ));

                float rad1 = Math.max(w, h) * 0.58f;
                sheenPaint.setShader(new RadialGradient(
                    w * 0.14f, h * 0.16f, Math.max(1f, rad1),
                    new int[] { 0x5CE879F9, 0x00A855F7 },
                    new float[] { 0f, 1f },
                    Shader.TileMode.CLAMP
                ));
                sheenPaint2.setShader(new RadialGradient(
                    w * 0.88f, h * 0.86f, Math.max(1f, rad1),
                    new int[] { 0x529333EA, 0x007E22CE },
                    new float[] { 0f, 1f },
                    Shader.TileMode.CLAMP
                ));
                return;
            }

            // Rich dark crimson-obsidian glass gradient
            fillPaint.setShader(new LinearGradient(
                0f, 0f, w, h,
                isCircle
                    ? new int[] { 0xE63D0920, 0xEC1B0612, 0xE633081C }
                    : (richCardGlow
                        ? new int[] { 0xEC2B0617, 0xF00D040A, 0xEC19050F, 0xEC2F071A }
                        : new int[] { 0xF032081A, 0xF212050D, 0xF02B0718 }),
                isCircle
                    ? new float[] { 0f, 0.55f, 1f }
                    : (richCardGlow
                        ? new float[] { 0f, 0.36f, 0.72f, 1f }
                        : new float[] { 0f, 0.5f, 1f }),
                Shader.TileMode.CLAMP
            ));

            // Soft luminous ruby-magenta border gradient
            borderPaint.setShader(new LinearGradient(
                0f, 0f, w, h,
                new int[] { 0xFFFF5C9E, 0xFFE11D62, 0xFFFF2E7E, 0xFFFF5C9E },
                new float[] { 0f, 0.35f, 0.70f, 1f },
                Shader.TileMode.CLAMP
            ));

            // Soft crimson corner aura glows (matches silky ruby reflections inside mockup card & bar)
            float rad1 = Math.max(w, h) * (richCardGlow ? 0.65f : 0.55f);
            sheenPaint.setShader(new RadialGradient(
                w * 0.10f, h * 0.14f, Math.max(1f, rad1),
                new int[] { richCardGlow ? 0x45FF1E6E : 0x38FF1E6E, 0x00FF1E6E },
                new float[] { 0f, 1f },
                Shader.TileMode.CLAMP
            ));
            sheenPaint2.setShader(new RadialGradient(
                w * 0.90f, h * 0.88f, Math.max(1f, rad1),
                new int[] { richCardGlow ? 0x48E11D62 : 0x34E11D62, 0x00E11D62 },
                new float[] { 0f, 1f },
                Shader.TileMode.CLAMP
            ));
        }

        @Override
        public void draw(@NonNull Canvas canvas) {
            Rect b = getBounds();
            int w = b.width();
            int h = b.height();
            if (w <= 0 || h <= 0) return;
            if (w != lastW || h != lastH) {
                rebuildShaders(w, h);
            }
            float inset = 3.2f * density;
            rect.set(b.left + inset, b.top + inset, b.right - inset, b.bottom - inset);

            if (isCircle) {
                float cx = rect.centerX();
                float cy = rect.centerY();
                float r = Math.min(rect.width(), rect.height()) / 2f;
                canvas.drawCircle(cx, cy, r, outerHaloPaint);
                canvas.drawCircle(cx, cy, r, midGlowPaint);
                canvas.drawCircle(cx, cy, r, fillPaint);
                canvas.drawCircle(cx, cy, r, sheenPaint);
                canvas.drawCircle(cx, cy, r, borderPaint);
            } else {
                float r = Math.min(cornerRadiusDp * density, Math.min(rect.width(), rect.height()) / 2f);
                canvas.drawRoundRect(rect, r, r, outerHaloPaint);
                canvas.drawRoundRect(rect, r, r, midGlowPaint);
                canvas.drawRoundRect(rect, r, r, fillPaint);
                canvas.drawRoundRect(rect, r, r, sheenPaint);
                canvas.drawRoundRect(rect, r, r, sheenPaint2);
                canvas.drawRoundRect(rect, r, r, borderPaint);
            }
        }

        @Override
        public void setAlpha(int alpha) {
            fillPaint.setAlpha(alpha);
            borderPaint.setAlpha(alpha);
        }

        @Override
        public void setColorFilter(@Nullable ColorFilter colorFilter) {
            fillPaint.setColorFilter(colorFilter);
            borderPaint.setColorFilter(colorFilter);
        }

        @Override
        @SuppressWarnings("deprecation")
        public int getOpacity() {
            return PixelFormat.TRANSLUCENT;
        }
    }

    // -------------------------------------------------------------------------
    // Crisp Custom Vector Icon Views (Scan Frame, 4-Point Sparkle, Speaker, Plus, Mic)
    // -------------------------------------------------------------------------
    private static final class ScanCropIconView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path = new Path();

        ScanCropIconView(Context ctx) {
            super(ctx);
            float d = ctx.getResources().getDisplayMetrics().density;
            paint.setColor(Color.WHITE);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(1.9f * d);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth();
            float h = getHeight();
            float pad = Math.min(w, h) * 0.12f;
            float l = pad;
            float t = pad;
            float r = w - pad;
            float b = h - pad;
            float seg = (r - l) * 0.28f;

            path.reset();
            // Top-left corner
            path.moveTo(l, t + seg);
            path.lineTo(l, t);
            path.lineTo(l + seg, t);
            // Top-right corner
            path.moveTo(r - seg, t);
            path.lineTo(r, t);
            path.lineTo(r, t + seg);
            // Bottom-left corner
            path.moveTo(l, b - seg);
            path.lineTo(l, b);
            path.lineTo(l + seg, b);
            // Bottom-right corner
            path.moveTo(r - seg, b);
            path.lineTo(r, b);
            path.lineTo(r, b - seg);
            canvas.drawPath(path, paint);

            // Inner crop square
            float inPad = (r - l) * 0.30f;
            canvas.drawRect(l + inPad, t + inPad, r - inPad, b - inPad, paint);
        }
    }

    private static final class SparkleIconView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path = new Path();

        SparkleIconView(Context ctx, int color) {
            super(ctx);
            paint.setColor(color);
            paint.setStyle(Paint.Style.FILL);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float cx = getWidth() / 2f;
            float cy = getHeight() / 2f;
            float r = Math.min(cx, cy) * 0.90f;
            float inner = r * 0.26f;

            path.reset();
            path.moveTo(cx, cy - r);
            path.quadTo(cx, cy, cx + r, cy);
            path.quadTo(cx, cy, cx, cy + r);
            path.quadTo(cx, cy, cx - r, cy);
            path.quadTo(cx, cy, cx, cy - r);
            path.close();
            // Keep subtle crisp 4-point star waist
            if (inner > 0) {
                canvas.drawPath(path, paint);
            }
        }
    }

    private static final class PlusIconView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);

        PlusIconView(Context ctx) {
            super(ctx);
            float d = ctx.getResources().getDisplayMetrics().density;
            paint.setColor(Color.WHITE);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2.4f * d);
            paint.setStrokeCap(Paint.Cap.ROUND);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float cx = getWidth() / 2f;
            float cy = getHeight() / 2f;
            float arm = Math.min(cx, cy) * 0.68f;
            canvas.drawLine(cx - arm, cy, cx + arm, cy, paint);
            canvas.drawLine(cx, cy - arm, cx, cy + arm, paint);
        }
    }

    private static final class SpeakerIconView extends View {
        private final Paint strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path conePath = new Path();
        private final RectF arcRect1 = new RectF();
        private final RectF arcRect2 = new RectF();
        private boolean active = false;

        SpeakerIconView(Context ctx) {
            super(ctx);
            float d = ctx.getResources().getDisplayMetrics().density;
            strokePaint.setColor(Color.WHITE);
            strokePaint.setStyle(Paint.Style.STROKE);
            strokePaint.setStrokeWidth(1.9f * d);
            strokePaint.setStrokeCap(Paint.Cap.ROUND);
            strokePaint.setStrokeJoin(Paint.Join.ROUND);
        }

        void setActive(boolean speaking) {
            this.active = speaking;
            strokePaint.setColor(speaking ? 0xFFFF85B3 : Color.WHITE);
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth();
            float h = getHeight();
            float cy = h / 2f;

            // Speaker body + cone
            conePath.reset();
            conePath.moveTo(w * 0.14f, cy - h * 0.15f);
            conePath.lineTo(w * 0.30f, cy - h * 0.15f);
            conePath.lineTo(w * 0.50f, cy - h * 0.34f);
            conePath.lineTo(w * 0.50f, cy + h * 0.34f);
            conePath.lineTo(w * 0.30f, cy + h * 0.15f);
            conePath.lineTo(w * 0.14f, cy + h * 0.15f);
            conePath.close();
            canvas.drawPath(conePath, strokePaint);

            // Inner & outer sound waves
            float r1 = w * 0.16f;
            arcRect1.set(w * 0.50f - r1 * 0.35f, cy - r1, w * 0.50f + r1 * 1.45f, cy + r1);
            canvas.drawArc(arcRect1, -46f, 92f, false, strokePaint);

            float r2 = w * 0.28f;
            arcRect2.set(w * 0.50f - r2 * 0.15f, cy - r2, w * 0.50f + r2 * 1.50f, cy + r2);
            canvas.drawArc(arcRect2, -48f, 96f, false, strokePaint);
        }
    }

    private static final class MicIconView extends View {
        private final Paint strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF capsuleRect = new RectF();
        private final RectF cradleRect = new RectF();
        private boolean recording = false;

        MicIconView(Context ctx) {
            super(ctx);
            float d = ctx.getResources().getDisplayMetrics().density;
            strokePaint.setColor(Color.WHITE);
            strokePaint.setStyle(Paint.Style.STROKE);
            strokePaint.setStrokeWidth(1.9f * d);
            strokePaint.setStrokeCap(Paint.Cap.ROUND);
            strokePaint.setStrokeJoin(Paint.Join.ROUND);

            fillPaint.setColor(Color.WHITE);
            fillPaint.setStyle(Paint.Style.FILL);
        }

        void setRecording(boolean isRec) {
            this.recording = isRec;
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth();
            float h = getHeight();
            float cx = w / 2f;

            if (recording) {
                float sq = Math.min(w, h) * 0.24f;
                float cy = h / 2f;
                capsuleRect.set(cx - sq, cy - sq, cx + sq, cy + sq);
                canvas.drawRoundRect(capsuleRect, sq * 0.35f, sq * 0.35f, fillPaint);
                return;
            }

            // Mic capsule
            float capW = w * 0.30f;
            float capTop = h * 0.10f;
            float capBot = h * 0.58f;
            capsuleRect.set(cx - capW / 2f, capTop, cx + capW / 2f, capBot);
            canvas.drawRoundRect(capsuleRect, capW / 2f, capW / 2f, strokePaint);

            // U-cradle arc around bottom of capsule
            float crW = w * 0.56f;
            cradleRect.set(cx - crW / 2f, h * 0.26f, cx + crW / 2f, h * 0.72f);
            canvas.drawArc(cradleRect, 0f, 180f, false, strokePaint);

            // Stem & base line
            canvas.drawLine(cx, h * 0.72f, cx, h * 0.88f, strokePaint);
            canvas.drawLine(cx - w * 0.18f, h * 0.88f, cx + w * 0.18f, h * 0.88f, strokePaint);
        }
    }

    // -------------------------------------------------------------------------
    // Neon Coral-Pink -> Magenta -> Violet Gradient Send Button + White ArrowUp
    // -------------------------------------------------------------------------
    private static final class StylishSendButtonView extends View {
        private final Paint haloPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint arrowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path arrowPath = new Path();
        private boolean isPressedVisual = false;

        StylishSendButtonView(Context context) {
            super(context);
            setClickable(true);
            float d = context.getResources().getDisplayMetrics().density;

            haloPaint.setStyle(Paint.Style.STROKE);
            haloPaint.setStrokeWidth(3.5f * d);
            haloPaint.setColor(0x55FF2E7E);

            arrowPaint.setStyle(Paint.Style.STROKE);
            arrowPaint.setStrokeWidth(2.45f * d);
            arrowPaint.setStrokeCap(Paint.Cap.ROUND);
            arrowPaint.setStrokeJoin(Paint.Join.ROUND);
            arrowPaint.setColor(Color.WHITE);
        }

        @Override
        protected void onSizeChanged(int w, int h, int oldw, int oldh) {
            super.onSizeChanged(w, h, oldw, oldh);
            // Exact match to neon mockup: luminous coral-pink -> hot magenta -> violet gradient
            fillPaint.setShader(new LinearGradient(
                0f, 0f, w, h,
                new int[] { 0xFFFB7185, 0xFFEC4899, 0xFFA855F7 },
                new float[] { 0f, 0.52f, 1f },
                Shader.TileMode.CLAMP
            ));
        }

        @Override
        public boolean onTouchEvent(MotionEvent event) {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    isPressedVisual = true;
                    animate().scaleX(0.92f).scaleY(0.92f).setDuration(90L).start();
                    invalidate();
                    break;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    isPressedVisual = false;
                    animate().scaleX(1f).scaleY(1f).setDuration(120L).start();
                    invalidate();
                    break;
            }
            return super.onTouchEvent(event);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth();
            float h = getHeight();
            float cx = w / 2f;
            float cy = h / 2f;
            float r = Math.min(w, h) / 2f - 2.5f;

            canvas.drawCircle(cx, cy, r, haloPaint);
            fillPaint.setAlpha(isPressedVisual ? 225 : 255);
            canvas.drawCircle(cx, cy, r, fillPaint);

            // Crisp white Lucide ArrowUp (vertical shaft + symmetrical top chevron)
            float half = r * 0.44f;
            arrowPath.reset();
            arrowPath.moveTo(cx, cy + half);
            arrowPath.lineTo(cx, cy - half);
            arrowPath.moveTo(cx - half * 0.78f, cy - half * 0.16f);
            arrowPath.lineTo(cx, cy - half);
            arrowPath.lineTo(cx + half * 0.78f, cy - half * 0.16f);
            canvas.drawPath(arrowPath, arrowPaint);
        }
    }

    // -------------------------------------------------------------------------
    // Crisp Open-In-App Icon View (Arrow launching out of rounded square)
    // -------------------------------------------------------------------------
    private static final class OpenInAppIconView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path = new Path();

        OpenInAppIconView(Context ctx) {
            super(ctx);
            float d = ctx.getResources().getDisplayMetrics().density;
            paint.setColor(0xFF67E8F9);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2.0f * d);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth();
            float h = getHeight();
            float p = Math.min(w, h) * 0.14f;
            float l = p;
            float t = p;
            float r = w - p;
            float b = h - p;
            float mid = (r - l) * 0.48f;

            path.reset();
            // Open rounded frame (bottom-left L + sides)
            path.moveTo(l + mid, t + (b - t) * 0.12f);
            path.lineTo(l + (r - l) * 0.14f, t + (b - t) * 0.12f);
            path.quadTo(l, t + (b - t) * 0.12f, l, t + (b - t) * 0.28f);
            path.lineTo(l, b - (b - t) * 0.14f);
            path.quadTo(l, b, l + (r - l) * 0.14f, b);
            path.lineTo(r - (r - l) * 0.24f, b);
            path.quadTo(r - (r - l) * 0.10f, b, r - (r - l) * 0.10f, b - (b - t) * 0.14f);
            path.lineTo(r - (r - l) * 0.10f, t + mid);

            // Diagonal launch arrow to top-right
            path.moveTo(l + (r - l) * 0.44f, b - (b - t) * 0.44f);
            path.lineTo(r, t);
            path.moveTo(r - (r - l) * 0.34f, t);
            path.lineTo(r, t);
            path.lineTo(r, t + (b - t) * 0.34f);

            canvas.drawPath(path, paint);
        }
    }

    // -------------------------------------------------------------------------
    // Animated Warp Scan Effect Overlay for "Just a sec..." Waiting Bar
    // -------------------------------------------------------------------------
    private static final class WarpScanOverlayView extends View {
        private final float density;
        private final float cornerRadiusDp;
        private final Paint beamPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint coreLinePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint warpWavePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path clipPath = new Path();
        private final RectF boundsRect = new RectF();
        private ValueAnimator animator;
        private float progress = 0f;
        private boolean scanning = false;

        WarpScanOverlayView(Context ctx, float cornerRadiusDp) {
            super(ctx);
            this.density = ctx.getResources().getDisplayMetrics().density;
            this.cornerRadiusDp = cornerRadiusDp;
            setClickable(false);
            setFocusable(false);

            coreLinePaint.setStyle(Paint.Style.STROKE);
            coreLinePaint.setStrokeWidth(2.4f * density);
            coreLinePaint.setColor(0xEE67E8F9);

            warpWavePaint.setStyle(Paint.Style.STROKE);
            warpWavePaint.setStrokeWidth(1.2f * density);
            warpWavePaint.setColor(0x66C084FC);
        }

        void setScanning(boolean active) {
            if (this.scanning == active) return;
            this.scanning = active;
            if (active) {
                startScanAnimator();
            } else {
                stopScanAnimator();
            }
            invalidate();
        }

        private void startScanAnimator() {
            stopScanAnimator();
            animator = ValueAnimator.ofFloat(0f, 1f);
            animator.setDuration(1450L);
            animator.setRepeatCount(ValueAnimator.INFINITE);
            animator.setRepeatMode(ValueAnimator.REVERSE);
            animator.setInterpolator(new LinearInterpolator());
            animator.addUpdateListener(a -> {
                progress = (float) a.getAnimatedValue();
                invalidate();
            });
            animator.start();
        }

        private void stopScanAnimator() {
            if (animator != null) {
                try {
                    animator.cancel();
                } catch (Throwable ignored) {}
                animator = null;
            }
        }

        @Override
        protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
            int maxBarHeight = Math.round(66f * density);
            int w = MeasureSpec.getSize(widthMeasureSpec);
            int hMode = MeasureSpec.getMode(heightMeasureSpec);
            int hSize = MeasureSpec.getSize(heightMeasureSpec);
            int h;
            if (hMode == MeasureSpec.EXACTLY) {
                h = Math.min(hSize, maxBarHeight);
            } else if (hMode == MeasureSpec.AT_MOST) {
                h = Math.min(maxBarHeight, hSize);
            } else {
                h = maxBarHeight;
            }
            setMeasuredDimension(w, h);
        }

        @Override
        protected void onDetachedFromWindow() {
            stopScanAnimator();
            super.onDetachedFromWindow();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (!scanning) return;
            int w = getWidth();
            int h = getHeight();
            if (w <= 0 || h <= 0) return;

            float inset = 3.5f * density;
            boundsRect.set(inset, inset, w - inset, h - inset);
            float r = Math.min(cornerRadiusDp * density, Math.min(boundsRect.width(), boundsRect.height()) / 2f);

            canvas.save();
            clipPath.reset();
            clipPath.addRoundRect(boundsRect, r, r, Path.Direction.CW);
            canvas.clipPath(clipPath);

            // Sweeping luminous Warp Scan energy band (cyan -> violet -> magenta -> transparent)
            float beamHalfW = Math.max(w * 0.24f, 64f * density);
            float scanX = inset + (boundsRect.width() * progress);

            beamPaint.setShader(new LinearGradient(
                scanX - beamHalfW,
                0f,
                scanX + beamHalfW,
                0f,
                new int[] {
                    0x0006B6D4,
                    0x3822D3EE,
                    0x7AA855F7,
                    0x99EC4899,
                    0x7A22D3EE,
                    0x0006B6D4
                },
                new float[] { 0f, 0.28f, 0.46f, 0.52f, 0.68f, 1f },
                Shader.TileMode.CLAMP
            ));
            canvas.drawRect(scanX - beamHalfW, inset, scanX + beamHalfW, h - inset, beamPaint);

            // Subtle curved warp refraction lines trailing the scanner beam
            float cy = h / 2f;
            float waveOffset = 10f * density;
            canvas.drawLine(scanX - waveOffset, inset + 4f * density, scanX - waveOffset * 0.35f, h - inset - 4f * density, warpWavePaint);
            canvas.drawLine(scanX + waveOffset, inset + 4f * density, scanX + waveOffset * 0.35f, h - inset - 4f * density, warpWavePaint);

            // Crisp glowing cyan-white warp laser core line
            coreLinePaint.setShader(new LinearGradient(
                scanX,
                inset,
                scanX,
                h - inset,
                new int[] { 0x3367E8F9, 0xFFF0ABFC, 0xFF67E8F9, 0x33EC4899 },
                new float[] { 0f, 0.35f, 0.65f, 1f },
                Shader.TileMode.CLAMP
            ));
            canvas.drawLine(scanX, inset, scanX, h - inset, coreLinePaint);

            // Subtle ambient top & bottom edge laser shimmer
            float edgeGlowH = 2.2f * density;
            beamPaint.setAlpha(210);
            canvas.drawRect(scanX - beamHalfW * 0.7f, inset, scanX + beamHalfW * 0.7f, inset + edgeGlowH, beamPaint);
            canvas.drawRect(scanX - beamHalfW * 0.7f, h - inset - edgeGlowH, scanX + beamHalfW * 0.7f, h - inset, beamPaint);
            beamPaint.setAlpha(255);

            // Subtle center warp pulse ring along the beam
            warpWavePaint.setAlpha(110);
            canvas.drawCircle(scanX, cy, 14f * density, warpWavePaint);
            warpWavePaint.setAlpha(255);

            canvas.restore();
        }
    }

    // -------------------------------------------------------------------------
    // Circle-to-Search / Rectangle Cropper View (4-Corner + 4-Edge + Move Resizable!)
    // Keeps selection open in adjust mode until the user confirms via "✓ Use Selection"!
    // -------------------------------------------------------------------------
    private static final class CircleOrRectCropView extends View {
        interface OnSelectionChangedListener {
            void onSelectionChanged(@Nullable Rect rect);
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

        private final OnSelectionChangedListener listener;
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

        CircleOrRectCropView(Context context, OnSelectionChangedListener listener) {
            super(context);
            this.listener = listener;
            float d = context.getResources().getDisplayMetrics().density;

            scrimPaint.setColor(0x8A0D040B);

            glowPaint.setStyle(Paint.Style.STROKE);
            glowPaint.setStrokeWidth(11f * d);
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

        void resetSelection() {
            freehandPath.reset();
            dragMode = MODE_NONE;
            hasSelection = false;
            invalidate();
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
            drawBracket(canvas, left, top, len, r, true, true);
            drawBracket(canvas, right, top, len, r, false, true);
            drawBracket(canvas, left, bottom, len, r, true, false);
            drawBracket(canvas, right, bottom, len, r, false, false);

            // Luminous 4-corner grip dots + 4 midpoint edge grab bars so user can effortlessly expand/shrink!
            if (hasSelection) {
                float dotR = 7.5f * d;
                drawHandleDot(canvas, left, top, dotR);
                drawHandleDot(canvas, right, top, dotR);
                drawHandleDot(canvas, left, bottom, dotR);
                drawHandleDot(canvas, right, bottom, dotR);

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

        private void drawBracket(Canvas c, float cx, float cy, float len, float r, boolean isLeft, boolean isTop) {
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
                        if (listener != null) {
                            listener.onSelectionChanged(null);
                        }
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
                        listener.onSelectionChanged(getSelectedRect());
                    }
                    return true;
            }
            return super.onTouchEvent(event);
        }
    }
}
