package com.studyquiz.ai;

import android.Manifest;
import android.app.Activity;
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
import android.text.style.BackgroundColorSpan;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import android.text.style.TypefaceSpan;
import android.text.style.UnderlineSpan;
import android.util.Base64;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.view.Window;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.OvershootInterpolator;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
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
import java.util.List;
import java.util.Locale;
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

    private static final int REQ_MEDIA_PROJECTION = 49021;
    private static final int REQ_RECORD_AUDIO = 49022;
    private static final int REQ_OVERLAY_FOR_MINIMISE = 49023;
    private static final int REQ_OVERLAY_FOR_SELECT = 49024;
    private static final int REQ_PICK_GALLERY_IMAGE = 49025;
    private static final MediaType JSON_MEDIA = MediaType.parse("application/json; charset=utf-8");

    // In-RAM session history & background request state preserved while minimized to Chubby Hinata sticker!
    private static final List<SessionTurn> sSessionTurns = new ArrayList<>();
    private static String sStagedCropBase64 = null;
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
    private static volatile Call sActiveHttpCall = null;
    private static volatile WeakReference<HinataAssistActivity> sActiveActivityRef = new WeakReference<>(null);

    private static final class SessionTurn {
        final String role; // "user" | "assistant"
        final String text;
        @Nullable final String imageBase64;
        SessionTurn(String role, String text) {
            this(role, text, null);
        }
        SessionTurn(String role, String text, @Nullable String imageBase64) {
            this.role = role;
            this.text = text;
            this.imageBase64 = imageBase64;
        }
    }

    public static void clearSessionState() {
        synchronized (sSessionTurns) {
            sSessionTurns.clear();
            sStagedCropBase64 = null;
        }
        sResponseReadyUnread = false;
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
    private boolean isMinimizing = false;
    private boolean isPickingGalleryImage = false;
    private boolean wasAnswerCardVisible = false;
    private int currentImeBottomInset = 0;
    private int currentSystemBottomInset = 0;

    // Action pill selected state (turns selected pill vibrant Neon Purple!)
    private static final int ACTION_MODE_NONE = 0;
    private static final int ACTION_MODE_SELECT_SCREEN = 1;
    private static final int ACTION_MODE_SUMMARISE = 2;
    private static volatile int sSelectedActionMode = ACTION_MODE_NONE;

    // UI views
    private FrameLayout rootLayout;
    private View entranceGlowView;
    private ImageView frozenBgImageView;
    private CircleOrRectCropView cropOverlayView;
    private LinearLayout bottomColumn;
    private LinearLayout floatingPillsRow;
    private LinearLayout topBarRow;
    private LinearLayout selectAgainPillBtn;
    private LinearLayout selectScreenPillBtn;
    private LinearLayout summarisePillBtn;
    private LinearLayout talkLivePillBtn;
    private LinearLayout minimisePillBtn;
    private FrameLayout answerCardContainer;
    private ScrollView answerScrollView;
    private LinearLayout answerMessagesList;
    private FrameLayout ttsSpeakerBtn;
    private SpeakerIconView ttsSpeakerIcon;
    private int lastKnownKeyboardInsetPx = 0;
    private ViewTreeObserver.OnGlobalLayoutListener keyboardGlobalLayoutListener;

    // Thinking bar ("Just a sec...")
    private LinearLayout thinkingBar;
    private TextView thinkLabelView;

    // Prompt bar ("Ask Hinata")
    private LinearLayout promptCard;
    private LinearLayout cropThumbChip;
    private ImageView cropThumbImage;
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
        getWindow().setSoftInputMode(
            WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN
                | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        );
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
        }

        sActiveActivityRef = new WeakReference<>(this);
        sResponseReadyUnread = false;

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
        prewarmServerInBackground();
    }

    /**
     * Silently pings /api/health the instant the overlay opens so cloud servers wake up
     * while the student is still circling or typing — cutting perceived AI latency dramatically.
     */
    private void prewarmServerInBackground() {
        final String apiBase = HinataAssistantPlugin.getStoredApiBaseUrl(getApplicationContext());
        new Thread(() -> {
            try {
                Request req = new Request.Builder()
                    .url(apiBase + "/api/health")
                    .header("Accept", "application/json")
                    .get()
                    .build();
                try (Response ignored = sHealthClient.newCall(req).execute()) {
                    // Warmed up silently
                }
            } catch (Throwable ignored) {}
        }, "HinataPrewarm").start();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        sActiveActivityRef = new WeakReference<>(this);
        sResponseReadyUnread = false;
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
        recycleLocalBitmap();
        if (!isMinimizing && !isPickingGalleryImage) {
            // Strict privacy & memory cleanup: clear RAM screenshot & temporary session on full close
            HinataAssistantPlugin.clearAssistMemory();
        }
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (isSelectingOnScreen) {
            exitScreenSelectionMode();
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
            String croppedB64 = intent.getStringExtra(EXTRA_CROPPED_BASE64);
            if (croppedB64 != null && !croppedB64.isEmpty()) {
                attachCroppedBase64(croppedB64);
                exitScreenSelectionMode();
                renderSessionTurns();
                hideSoftKeyboard();
                return;
            }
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
            hideSoftKeyboard();
            return;
        }

        // Fresh Home-button Assist launch: consume fresh RAM screenshot ONCE for immediate selection!
        cancelActiveRequest();
        recycleLocalBitmap();
        localAssistBitmap = HinataAssistantPlugin.consumeFreshAssistBitmapCopy();
        isInitialFreshScreenStillCurrent = (localAssistBitmap != null && !localAssistBitmap.isRecycled());
        synchronized (sSessionTurns) {
            sSessionTurns.clear();
            sStagedCropBase64 = null;
        }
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
        rootLayout.requestFocus();

        // 1. Frozen RAM screenshot backdrop (only visible during screen selection)
        frozenBgImageView = new ImageView(this);
        frozenBgImageView.setScaleType(ImageView.ScaleType.FIT_XY);
        frozenBgImageView.setVisibility(View.GONE);
        rootLayout.addView(frozenBgImageView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Tap outside backdrop to dismiss/minimise when not cropping
        View outsideScrim = new View(this);
        outsideScrim.setBackgroundColor(Color.TRANSPARENT);
        outsideScrim.setOnClickListener(v -> {
            if (isSelectingOnScreen) return;
            hideSoftKeyboard();
            synchronized (sSessionTurns) {
                if (!sSessionTurns.isEmpty() || sRequestInFlight || liveActive) {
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

        // 2. Interactive Circle / Rectangle Screen Cropper (white rounded L-brackets!)
        cropOverlayView = new CircleOrRectCropView(this, this::onLocalScreenRegionSelected);
        cropOverlayView.setVisibility(View.GONE);
        rootLayout.addView(cropOverlayView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // 3. Bottom floating stack (Top Neon Pills + Neon Crimson Answer Card + Action Pills + Thinking / Ask Hinata bar)
        bottomColumn = new LinearLayout(this);
        bottomColumn.setOrientation(LinearLayout.VERTICAL);
        bottomColumn.setClipChildren(false);
        bottomColumn.setClipToPadding(false);
        bottomColumn.setPadding(dp(10), dp(8), dp(10), dp(14));
        FrameLayout.LayoutParams bottomLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM
        );
        rootLayout.addView(bottomColumn, bottomLp);

        // Top floating row above Answer Card: "Select from Screen" (left) + "Minimise" (right)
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

        selectAgainPillBtn = buildNeonPillButton(new ScanCropIconView(this), "Select from Screen");
        // Always capture the CURRENT live screen when user taps Select from Screen above the Answer Card!
        selectAgainPillBtn.setOnClickListener(v -> {
            setSelectedActionMode(ACTION_MODE_SELECT_SCREEN);
            triggerSelectFromScreen(true);
        });
        topBarRow.addView(selectAgainPillBtn, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        View topSpacer = new View(this);
        topBarRow.addView(topSpacer, new LinearLayout.LayoutParams(0, dp(1), 1f));

        minimisePillBtn = buildNeonPillButton(new SparkleIconView(this, Color.WHITE), "Minimise");
        minimisePillBtn.setOnClickListener(v -> minimiseToHinataSticker());
        topBarRow.addView(minimisePillBtn, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        bottomColumn.addView(topBarRow);

        // Draggable Floating Neon Crimson-Magenta Frosted-Glass Answer Card (~75% screen height from bottom!)
        answerCardContainer = new FrameLayout(this);
        answerCardContainer.setClipChildren(false);
        answerCardContainer.setClipToPadding(false);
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

        // Floating Neon Action Pills stacked neatly above prompt bar (initial Home-press state)
        floatingPillsRow = new LinearLayout(this);
        floatingPillsRow.setOrientation(LinearLayout.VERTICAL);
        floatingPillsRow.setClipChildren(false);
        floatingPillsRow.setClipToPadding(false);
        LinearLayout.LayoutParams pillsLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        pillsLp.bottomMargin = dp(10);
        floatingPillsRow.setLayoutParams(pillsLp);

        selectScreenPillBtn = buildNeonPillButton(new ScanCropIconView(this), "Select from Screen");
        LinearLayout.LayoutParams p1Lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        p1Lp.bottomMargin = dp(8);
        selectScreenPillBtn.setLayoutParams(p1Lp);
        selectScreenPillBtn.setOnClickListener(v -> {
            setSelectedActionMode(ACTION_MODE_SELECT_SCREEN);
            triggerSelectFromScreen(false);
        });
        floatingPillsRow.addView(selectScreenPillBtn);

        LinearLayout secondPillRow = new LinearLayout(this);
        secondPillRow.setOrientation(LinearLayout.HORIZONTAL);
        secondPillRow.setClipChildren(false);
        secondPillRow.setClipToPadding(false);

        summarisePillBtn = buildNeonPillButton(new SparkleIconView(this, Color.WHITE), "Summarise screen");
        LinearLayout.LayoutParams p2Lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        p2Lp.rightMargin = dp(8);
        summarisePillBtn.setLayoutParams(p2Lp);
        summarisePillBtn.setOnClickListener(v -> {
            setSelectedActionMode(ACTION_MODE_SUMMARISE);
            summariseCurrentScreen();
        });
        secondPillRow.addView(summarisePillBtn);

        talkLivePillBtn = buildNeonPillButton(new MicIconView(this), "Talk Live");
        talkLivePillBtn.setOnClickListener(v -> toggleLiveVoice());
        secondPillRow.addView(talkLivePillBtn);

        floatingPillsRow.addView(secondPillRow);
        bottomColumn.addView(floatingPillsRow);

        // Compact "Just a sec..." Neon Crimson Thinking Bar (ONLY bar visible at bottom during AI processing!)
        thinkingBar = new LinearLayout(this);
        thinkingBar.setOrientation(LinearLayout.HORIZONTAL);
        thinkingBar.setGravity(Gravity.CENTER_VERTICAL);
        thinkingBar.setPadding(dp(20), dp(13), dp(14), dp(13));
        thinkingBar.setBackground(new NeonCrimsonGlassDrawable(this, 32f, false, false));
        thinkingBar.setVisibility(View.GONE);

        View pulseDot = new View(this);
        GradientDrawable dotBg = new GradientDrawable();
        dotBg.setShape(GradientDrawable.OVAL);
        dotBg.setColor(0xFFFF4D94);
        pulseDot.setBackground(dotBg);
        LinearLayout.LayoutParams dotLp = new LinearLayout.LayoutParams(dp(10), dp(10));
        dotLp.rightMargin = dp(12);
        thinkingBar.addView(pulseDot, dotLp);

        thinkLabelView = new TextView(this);
        thinkLabelView.setText("Just a sec...");
        thinkLabelView.setTextColor(0xFFFDF2F8);
        thinkLabelView.setTextSize(15.5f);
        thinkLabelView.setTypeface(Typeface.DEFAULT_BOLD);
        thinkingBar.addView(thinkLabelView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView stopThinkBtn = new TextView(this);
        stopThinkBtn.setText("■");
        stopThinkBtn.setTextColor(Color.WHITE);
        stopThinkBtn.setTextSize(13f);
        stopThinkBtn.setGravity(Gravity.CENTER);
        stopThinkBtn.setBackground(new NeonCrimsonGlassDrawable(this, 21f, true, false));
        stopThinkBtn.setOnClickListener(v -> cancelActiveRequest());
        thinkingBar.addView(stopThinkBtn, new LinearLayout.LayoutParams(dp(42), dp(42)));
        bottomColumn.addView(thinkingBar);

        // Bottom Rounded Neon Crimson "Ask Hinata" Prompt Pill Bar
        promptCard = new LinearLayout(this);
        promptCard.setOrientation(LinearLayout.VERTICAL);
        promptCard.setClipChildren(false);
        promptCard.setClipToPadding(false);
        promptCard.setPadding(dp(12), dp(11), dp(12), dp(11));
        promptCard.setBackground(new NeonCrimsonGlassDrawable(this, 34f, false, false));

        // Attached image thumbnail chip inside top of prompt bar (screen crop OR gallery photo)
        cropThumbChip = new LinearLayout(this);
        cropThumbChip.setOrientation(LinearLayout.HORIZONTAL);
        cropThumbChip.setGravity(Gravity.CENTER_VERTICAL);
        cropThumbChip.setPadding(dp(6), dp(4), dp(10), dp(4));
        GradientDrawable thumbChipBg = new GradientDrawable();
        thumbChipBg.setColor(0xCC2A0B1B);
        thumbChipBg.setStroke(dp(1), 0x88FF2E7E);
        thumbChipBg.setCornerRadius(dp(16));
        cropThumbChip.setBackground(thumbChipBg);
        LinearLayout.LayoutParams chipLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        chipLp.bottomMargin = dp(8);
        chipLp.leftMargin = dp(4);
        cropThumbChip.setLayoutParams(chipLp);
        cropThumbChip.setVisibility(View.GONE);

        cropThumbImage = new ImageView(this);
        cropThumbImage.setScaleType(ImageView.ScaleType.CENTER_CROP);
        LinearLayout.LayoutParams tImgLp = new LinearLayout.LayoutParams(dp(74), dp(42));
        tImgLp.rightMargin = dp(8);
        cropThumbImage.setLayoutParams(tImgLp);
        cropThumbChip.addView(cropThumbImage);

        TextView clearThumbBtn = new TextView(this);
        clearThumbBtn.setText("×");
        clearThumbBtn.setTextColor(Color.WHITE);
        clearThumbBtn.setTextSize(17f);
        clearThumbBtn.setPadding(dp(6), dp(2), dp(6), dp(2));
        clearThumbBtn.setOnClickListener(v -> {
            sStagedCropBase64 = null;
            refreshCroppedChipFromState();
        });
        cropThumbChip.addView(clearThumbBtn);
        promptCard.addView(cropThumbChip);

        // Input row: [ + (Gallery) | Ask Hinata | Vector Mic | Coral-Magenta-Violet ArrowUp Send ]
        LinearLayout inputRow = new LinearLayout(this);
        inputRow.setOrientation(LinearLayout.HORIZONTAL);
        inputRow.setGravity(Gravity.CENTER_VERTICAL);
        inputRow.setClipChildren(false);
        inputRow.setClipToPadding(false);

        FrameLayout plusGalleryBtn = new FrameLayout(this);
        plusGalleryBtn.setBackground(new NeonCrimsonGlassDrawable(this, 22f, true, false));
        plusGalleryBtn.setClickable(true);
        plusGalleryBtn.setContentDescription("Pick image from Gallery");
        plusGalleryBtn.addView(new PlusIconView(this), new FrameLayout.LayoutParams(dp(18), dp(18), Gravity.CENTER));
        plusGalleryBtn.setOnClickListener(v -> openGalleryImagePicker());
        LinearLayout.LayoutParams plusLp = new LinearLayout.LayoutParams(dp(44), dp(44));
        plusLp.rightMargin = dp(6);
        plusGalleryBtn.setLayoutParams(plusLp);
        inputRow.addView(plusGalleryBtn);

        promptInput = new EditText(this);
        promptInput.setHint("Ask Hinata");
        promptInput.setHintTextColor(0xFFA6909C);
        promptInput.setTextColor(Color.WHITE);
        promptInput.setTextSize(16.5f);
        promptInput.setBackgroundColor(Color.TRANSPARENT);
        promptInput.setMaxLines(3);
        promptInput.setImeOptions(EditorInfo.IME_ACTION_SEND);
        promptInput.setPadding(dp(6), dp(6), dp(6), dp(6));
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
            currentImeBottomInset = ime.bottom;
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

        int detectedImePx = Math.max(currentImeBottomInset, visibleFrameGap);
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

        // Keep effective IME height synced for sheet height calculation
        if (detectedImePx != lastKnownKeyboardInsetPx) {
            boolean justOpened = detectedImePx > dp(80) && lastKnownKeyboardInsetPx <= dp(80);
            lastKnownKeyboardInsetPx = detectedImePx;
            currentImeBottomInset = Math.max(currentImeBottomInset, detectedImePx);
            updateSheetHeightForCurrentViewport();
            if (justOpened && answerScrollView != null && answerCardContainer != null
                && answerCardContainer.getVisibility() == View.VISIBLE) {
                answerScrollView.post(() -> answerScrollView.fullScroll(View.FOCUS_DOWN));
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
        animatePillRiseUp(summarisePillBtn, risePx * 0.78f, 320L, 760L);
        animatePillRiseUp(talkLivePillBtn, risePx * 0.78f, 430L, 760L);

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

    private LinearLayout buildNeonPillButton(View iconView, String label) {
        LinearLayout pill = new LinearLayout(this);
        pill.setOrientation(LinearLayout.HORIZONTAL);
        pill.setGravity(Gravity.CENTER_VERTICAL);
        pill.setClickable(true);
        pill.setPadding(dp(18), dp(12), dp(18), dp(12));
        pill.setBackground(new NeonCrimsonGlassDrawable(this, 26f, false, false));

        LinearLayout.LayoutParams iconLp = new LinearLayout.LayoutParams(dp(18), dp(18));
        iconLp.rightMargin = dp(8);
        pill.addView(iconView, iconLp);

        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(13.5f);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setSingleLine(true);
        pill.addView(tv);
        return pill;
    }

    private void setSelectedActionMode(int mode) {
        sSelectedActionMode = mode;
        applySelectedActionPillStyles();
    }

    private void applySelectedActionPillStyles() {
        boolean selectActive = sSelectedActionMode == ACTION_MODE_SELECT_SCREEN;
        boolean summariseActive = sSelectedActionMode == ACTION_MODE_SUMMARISE;

        setPillPurpleState(selectScreenPillBtn, selectActive);
        setPillPurpleState(selectAgainPillBtn, selectActive);
        setPillPurpleState(summarisePillBtn, summariseActive);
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
        frozenBgImageView.setImageBitmap(localAssistBitmap);
        frozenBgImageView.setVisibility(View.VISIBLE);
        cropOverlayView.resetSelection();
        cropOverlayView.setVisibility(View.VISIBLE);
        updateChromeVisibility();
    }

    private void exitScreenSelectionMode() {
        isSelectingOnScreen = false;
        cropOverlayView.setVisibility(View.GONE);
        frozenBgImageView.setVisibility(View.GONE);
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
        // Keep the white corner bracket visible briefly while user types or taps Send!
        updateChromeVisibility();
    }

    private void attachCroppedBase64(String b64) {
        sStagedCropBase64 = b64;
        refreshCroppedChipFromState();
    }

    private void refreshCroppedChipFromState() {
        if (sStagedCropBase64 == null || sStagedCropBase64.isEmpty()) {
            cropThumbChip.setVisibility(View.GONE);
            cropThumbImage.setImageBitmap(null);
            return;
        }
        try {
            byte[] bytes = Base64.decode(sStagedCropBase64, Base64.DEFAULT);
            Bitmap thumb = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (thumb != null) {
                cropThumbImage.setImageBitmap(thumb);
                cropThumbChip.setVisibility(View.VISIBLE);
                return;
            }
        } catch (Throwable ignored) {}
        cropThumbChip.setVisibility(View.GONE);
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
            startActivityForResult(mpm.createScreenCaptureIntent(), REQ_MEDIA_PROJECTION);
        } catch (Throwable ignored) {}
    }

    private void openGalleryImagePicker() {
        try {
            isPickingGalleryImage = true;
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.setType("image/*");
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            startActivityForResult(Intent.createChooser(intent, "Select image from Gallery"), REQ_PICK_GALLERY_IMAGE);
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
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                Uri uri = data.getData();
                Bitmap picked = decodeSampledUriBitmap(uri, 1280);
                if (picked != null) {
                    String b64 = HinataAssistantPlugin.encodeBitmapJpeg(picked, 960, 74);
                    if (!picked.isRecycled()) {
                        picked.recycle();
                    }
                    if (b64 != null && !b64.isEmpty()) {
                        exitScreenSelectionMode();
                        attachCroppedBase64(b64);
                        Toast.makeText(this, "Image attached — ask your question or tap Send!", Toast.LENGTH_SHORT).show();
                    } else {
                        Toast.makeText(this, "Could not read selected image.", Toast.LENGTH_SHORT).show();
                    }
                } else {
                    Toast.makeText(this, "Could not open selected image.", Toast.LENGTH_SHORT).show();
                }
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

    private void summariseCurrentScreen() {
        setSelectedActionMode(ACTION_MODE_SUMMARISE);
        if (isInitialFreshScreenStillCurrent && localAssistBitmap != null && !localAssistBitmap.isRecycled()) {
            String fullB64 = HinataAssistantPlugin.encodeBitmapJpeg(localAssistBitmap, 960, 74);
            if (fullB64 != null) {
                sStagedCropBase64 = fullB64;
                refreshCroppedChipFromState();
                // Brief 110ms beat so user clearly sees "Summarise screen" glow Neon Purple before thinking bar appears
                mainHandler.postDelayed(
                    () -> submitPrompt("Summarize this screen clearly with key points highlighted and underlined."),
                    110L
                );
                return;
            }
        }
        triggerSelectFromScreen(true);
    }

    private void submitPrompt(String rawPrompt) {
        String prompt = rawPrompt != null ? rawPrompt.trim() : "";
        String imgB64 = sStagedCropBase64;
        if (prompt.isEmpty() && (imgB64 == null || imgB64.isEmpty())) {
            triggerSelectFromScreen(false);
            return;
        }

        // Capture ONLY prior conversation history BEFORE adding the new user turn
        List<SessionTurn> priorTurns;
        synchronized (sSessionTurns) {
            int start = Math.max(0, sSessionTurns.size() - 6);
            priorTurns = new ArrayList<>(sSessionTurns.subList(start, sSessionTurns.size()));
        }

        String effectivePrompt = prompt.isEmpty()
            ? "Solve or explain this selected image/screen clearly step-by-step in simple Hinglish/English with key points bolded, colored, highlighted, and underlined."
            : prompt;

        promptInput.setText("");
        hideSoftKeyboard();
        sStagedCropBase64 = null;
        refreshCroppedChipFromState();
        exitScreenSelectionMode();

        synchronized (sSessionTurns) {
            sSessionTurns.add(new SessionTurn("user", prompt.isEmpty() ? "Explain selected image" : prompt, imgB64));
        }
        sendScreenAskRequest(effectivePrompt, imgB64, priorTurns);
    }

    private void sendScreenAskRequest(
        String prompt,
        @Nullable String imageBase64,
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
        final String apiBase = HinataAssistantPlugin.getStoredApiBaseUrl(appCtx);
        new Thread(() -> {
            String finalReply = executeAskWithFallbackStatic(appCtx, apiBase, prompt, imageBase64, priorTurns);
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
        @Nullable String imageBase64,
        List<SessionTurn> priorTurns
    ) {
        if (!isDeviceOnline(appCtx)) {
            return "No internet connection detected. Please turn on Mobile Data or Wi-Fi and tap Send again.";
        }

        List<String> candidateBases = new ArrayList<>();
        if (HinataAssistantPlugin.isValidPublicHttpsUrl(apiBase)) {
            candidateBases.add(apiBase.trim().replaceAll("/+$", ""));
        }
        if (!candidateBases.contains(HinataAssistantPlugin.DEFAULT_API_BASE_URL)) {
            candidateBases.add(HinataAssistantPlugin.DEFAULT_API_BASE_URL);
        }

        String lastError = null;

        try {
            JSONObject screenAskBody = new JSONObject();
            screenAskBody.put("question", prompt);
            screenAskBody.put("prompt", prompt);
            if (imageBase64 != null && !imageBase64.isEmpty()) {
                screenAskBody.put("imageBase64", imageBase64);
                screenAskBody.put("mimeType", "image/jpeg");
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

            if (imageBase64 != null && !imageBase64.isEmpty()) {
                JSONArray imgs = new JSONArray();
                JSONObject imgObj = new JSONObject();
                imgObj.put("mimeType", "image/jpeg");
                imgObj.put("data", imageBase64);
                imgObj.put("label", "Selected Screen Region");
                imgs.put(imgObj);
                chatBody.put("images", imgs);
            }

            for (String candidateBase : candidateBases) {
                if (sRequestCancelled) return "";

                // 1. Primary endpoint: POST /api/assistant/screen-ask
                HttpAttempt primary = executePostWithWarmupRetry(candidateBase, "/api/assistant/screen-ask", screenAskBody);
                if (primary.reply != null && !primary.reply.isEmpty()) {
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
                    updateThinkingStatusUi("Connecting to StudyQuiz AI...");
                    HttpAttempt fallback = executePostWithWarmupRetry(candidateBase, "/api/chat", chatBody);
                    if (fallback.reply != null && !fallback.reply.isEmpty()) {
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
            // On 404 let caller immediately fall back to /api/chat without wasting a warmup cycle
            if (current.statusCode == 404) {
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

                if (turn.imageBase64 != null && !turn.imageBase64.isEmpty()) {
                    try {
                        byte[] imgBytes = Base64.decode(turn.imageBase64, Base64.DEFAULT);
                        Bitmap thumb = BitmapFactory.decodeByteArray(imgBytes, 0, imgBytes.length);
                        if (thumb != null) {
                            ImageView iv = new ImageView(this);
                            iv.setImageBitmap(thumb);
                            iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
                            LinearLayout.LayoutParams ivLp = new LinearLayout.LayoutParams(dp(140), dp(84));
                            ivLp.bottomMargin = dp(6);
                            iv.setLayoutParams(ivLp);
                            bubble.addView(iv);
                        }
                    } catch (Throwable ignored) {}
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

        answerScrollView.post(() -> answerScrollView.fullScroll(View.FOCUS_DOWN));
        updateChromeVisibility();
    }

    private void updateChromeVisibility() {
        boolean hasTurns;
        synchronized (sSessionTurns) {
            hasTurns = !sSessionTurns.isEmpty();
        }

        // CRITICAL UX RULE:
        // During AI processing (sRequestInFlight == true), NEVER cover the full screen and NEVER keep keyboard open!
        // Show ONLY the compact "Just a sec..." bar at the bottom + right-aligned "Minimise" pill so user can minimize anytime!
        if (sRequestInFlight) {
            hideSoftKeyboard();
            rootLayout.setBackgroundColor(Color.TRANSPARENT);
            answerCardContainer.setVisibility(View.GONE);
            floatingPillsRow.setVisibility(View.GONE);
            promptCard.setVisibility(View.GONE);
            topBarRow.setVisibility(View.VISIBLE);
            selectAgainPillBtn.setVisibility(View.GONE);
            minimisePillBtn.setVisibility(View.VISIBLE);
            thinkingBar.setVisibility(View.VISIBLE);
            if (thinkLabelView != null) {
                thinkLabelView.setText(sThinkingStatusText);
            }
            wasAnswerCardVisible = false;
            return;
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

        String httpBase = HinataAssistantPlugin.getStoredApiBaseUrl(this);
        String wsUrl = httpBase.replaceFirst("^http", "ws") + "/ws/live-assistant";

        Request req = new Request.Builder().url(wsUrl).build();
        liveWebSocket = httpClient.newWebSocket(req, new WebSocketListener() {
            @Override
            public void onOpen(@NonNull WebSocket webSocket, @NonNull Response response) {
                try {
                    JSONObject init = new JSONObject();
                    init.put("type", "init");
                    webSocket.send(init.toString());

                    // Send attached cropped screenshot (or full assist screenshot) immediately to Gemini Live!
                    String img = sStagedCropBase64;
                    if ((img == null || img.isEmpty()) && localAssistBitmap != null && !localAssistBitmap.isRecycled()) {
                        img = HinataAssistantPlugin.encodeBitmapJpeg(localAssistBitmap, 1024, 75);
                    }
                    if (img != null && !img.isEmpty()) {
                        JSONObject frame = new JSONObject();
                        frame.put("type", "image");
                        frame.put("data", img);
                        frame.put("mimeType", "image/jpeg");
                        webSocket.send(frame.toString());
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
        answerScrollView.post(() -> answerScrollView.fullScroll(View.FOCUS_DOWN));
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
    // Native Rich Formatting Renderer (Gold/Cyan/Green/Pink/Highlight/Underline)
    // -------------------------------------------------------------------------
    private static final Pattern RICH_TOKEN_PATTERN = Pattern.compile(
        "\\{\\{(gold|amber|cyan|blue|green|emerald|pink|rose|red|purple|violet|formula|quote):([^}]+)\\}\\}"
            + "|==([^=\\n]+)=="
            + "|__([^_\\n]+)__"
            + "|\\*\\*([^*\\n]+)\\*\\*"
            + "|`([^`\\n]+)`"
    );

    private static CharSequence formatRichAiSpannable(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        SpannableStringBuilder out = new SpannableStringBuilder();
        String[] lines = raw.split("\\r?\\n");

        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            String trimmed = line.trim();
            int lineStart = out.length();

            if (trimmed.startsWith("### ")) {
                appendInlineRich(out, trimmed.substring(4));
                out.setSpan(new StyleSpan(Typeface.BOLD), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new ForegroundColorSpan(0xFFF0ABFC), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new RelativeSizeSpan(1.06f), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (trimmed.startsWith("## ") || trimmed.startsWith("# ")) {
                String head = trimmed.replaceFirst("^#{1,2}\\s+", "");
                appendInlineRich(out, head);
                out.setSpan(new StyleSpan(Typeface.BOLD), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new ForegroundColorSpan(0xFF67E8F9), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new RelativeSizeSpan(1.12f), lineStart, out.length(), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
                out.append("• ");
                appendInlineRich(out, trimmed.substring(2));
            } else {
                appendInlineRich(out, line);
            }

            if (i < lines.length - 1) {
                out.append("\n");
            }
        }
        return out;
    }

    private static void appendInlineRich(SpannableStringBuilder out, String text) {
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
                out.append(inner);
                int spanEnd = out.length();
                out.setSpan(new StyleSpan(Typeface.BOLD), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                if ("formula".equals(tag)) {
                    out.setSpan(new TypefaceSpan("monospace"), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                    out.setSpan(new ForegroundColorSpan(0xFFA5F3FC), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                    out.setSpan(new BackgroundColorSpan(0x3306B6D4), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                } else if ("quote".equals(tag)) {
                    out.setSpan(new StyleSpan(Typeface.ITALIC), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                    out.setSpan(new ForegroundColorSpan(0xFFFDE68A), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                } else {
                    out.setSpan(new ForegroundColorSpan(colorForTag(tag)), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                }
            } else if (m.group(3) != null) {
                out.append(m.group(3));
                int spanEnd = out.length();
                out.setSpan(new BackgroundColorSpan(0x55FACC15), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new ForegroundColorSpan(0xFFFEF08A), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new StyleSpan(Typeface.BOLD), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (m.group(4) != null) {
                out.append(m.group(4));
                int spanEnd = out.length();
                out.setSpan(new UnderlineSpan(), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new ForegroundColorSpan(0xFFE0F2FE), spanStart, spanEnd, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (m.group(5) != null) {
                out.append(m.group(5));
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
                return 0xFFFCD34D;
            case "cyan":
            case "blue":
                return 0xFF67E8F9;
            case "green":
            case "emerald":
                return 0xFF6EE7B7;
            case "pink":
            case "rose":
            case "red":
                return 0xFFFDA4AF;
            case "purple":
            case "violet":
                return 0xFFF0ABFC;
            default:
                return 0xFFFFFFFF;
        }
    }

    private static String stripRichMarkup(String raw) {
        if (raw == null) return "";
        String t = raw;
        for (int i = 0; i < 3; i++) {
            t = t.replaceAll("\\{\\{[a-zA-Z]+:([\\s\\S]*?)\\}\\}", "$1");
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
    // Circle-to-Search / Rectangle Cropper View (4-Corner + Edge + Move Resizable!)
    // -------------------------------------------------------------------------
    private static final class CircleOrRectCropView extends View {
        interface OnRegionSelectedListener {
            void onSelected(Rect rect);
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

        private final OnRegionSelectedListener listener;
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

        CircleOrRectCropView(Context context, OnRegionSelectedListener listener) {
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

        private int hitTestMode(float x, float y) {
            if (!hasSelection) return MODE_DRAW;
            float d = getResources().getDisplayMetrics().density;
            float cornerHit = 36f * d;
            float edgeHit = 24f * d;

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

            // Luminous corner grip dots so user can effortlessly pull any of the 4 corners!
            if (hasSelection) {
                float dotR = 6.5f * d;
                drawHandleDot(canvas, left, top, dotR);
                drawHandleDot(canvas, right, top, dotR);
                drawHandleDot(canvas, left, bottom, dotR);
                drawHandleDot(canvas, right, bottom, dotR);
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
                            float padW = getWidth() * 0.42f;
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
                        listener.onSelected(new Rect(
                            Math.max(0, Math.round(minX)),
                            Math.max(0, Math.round(minY)),
                            Math.min(getWidth(), Math.round(maxX)),
                            Math.min(getHeight(), Math.round(maxY))
                        ));
                    }
                    return true;
            }
            return super.onTouchEvent(event);
        }
    }
}
