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
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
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
import android.view.Window;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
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
import androidx.core.view.WindowInsetsCompat;
import java.io.IOException;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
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
    private static final OkHttpClient sHttpClient = new OkHttpClient.Builder()
        .connectTimeout(25, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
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
    private boolean isSelectingOnScreen = false;
    private boolean isMinimizing = false;
    private boolean isPickingGalleryImage = false;
    private boolean wasAnswerCardVisible = false;
    private int currentImeBottomInset = 0;
    private int currentSystemBottomInset = 0;

    // UI views
    private FrameLayout rootLayout;
    private ImageView frozenBgImageView;
    private CircleOrRectCropView cropOverlayView;
    private LinearLayout bottomColumn;
    private LinearLayout floatingPillsRow;
    private LinearLayout topBarRow;
    private TextView selectAgainPillBtn;
    private TextView minimisePillBtn;
    private FrameLayout answerCardContainer;
    private ScrollView answerScrollView;
    private LinearLayout answerMessagesList;
    private TextView ttsSpeakerBtn;

    // Thinking bar ("Wait a sec...")
    private LinearLayout thinkingBar;
    private TextView thinkLabelView;

    // Prompt bar ("Ask Hinata")
    private LinearLayout promptCard;
    private LinearLayout cropThumbChip;
    private ImageView cropThumbImage;
    private EditText promptInput;
    private TextView liveMicBtn;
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
            String croppedB64 = intent.getStringExtra(EXTRA_CROPPED_BASE64);
            if (croppedB64 != null && !croppedB64.isEmpty()) {
                attachCroppedBase64(croppedB64);
                exitScreenSelectionMode();
                renderSessionTurns();
                return;
            }
        }

        if (MODE_RESUME_FROM_STICKER.equals(mode)) {
            exitScreenSelectionMode();
            if (thinkLabelView != null) {
                thinkLabelView.setText(sThinkingStatusText);
            }
            renderSessionTurns();
            refreshCroppedChipFromState();
            hideSoftKeyboard();
            return;
        }

        // Fresh Home-button Assist launch: grab RAM screenshot and allow immediate circle/drag selection!
        cancelActiveRequest();
        recycleLocalBitmap();
        localAssistBitmap = HinataAssistantPlugin.getFreshAssistBitmapCopy();
        synchronized (sSessionTurns) {
            sSessionTurns.clear();
            sStagedCropBase64 = null;
        }
        refreshCroppedChipFromState();
        renderSessionTurns();
        hideSoftKeyboard();

        if (localAssistBitmap != null && !localAssistBitmap.isRecycled()) {
            // Show subtle transparent interactive crop layer immediately so user can circle/drag right away,
            // while keeping the floating pills + "Ask Hinata" bar visible below (just like Screenshots 1 & 2!)
            enterScreenSelectionMode(true);
        } else {
            exitScreenSelectionMode();
        }
    }

    private void buildOverlayUi() {
        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(0x55060B14);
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

        // 3. Bottom floating stack (Minimise pill + Answer Card + Action Pills + Thinking / Ask Hinata bar)
        bottomColumn = new LinearLayout(this);
        bottomColumn.setOrientation(LinearLayout.VERTICAL);
        bottomColumn.setPadding(dp(12), dp(8), dp(12), dp(14));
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
        LinearLayout.LayoutParams topRowLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        topRowLp.bottomMargin = dp(8);
        topBarRow.setLayoutParams(topRowLp);
        topBarRow.setVisibility(View.GONE);

        selectAgainPillBtn = buildDarkPillButton("⊡  Select from Screen", 0xEB0E2233, 0xFF7DD3FC);
        selectAgainPillBtn.setOnClickListener(v -> triggerSelectFromScreen());
        topBarRow.addView(selectAgainPillBtn, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        View topSpacer = new View(this);
        topBarRow.addView(topSpacer, new LinearLayout.LayoutParams(0, dp(1), 1f));

        // Floating "Minimise" pill (exact match to Screenshots 4 & 6)
        minimisePillBtn = buildDarkPillButton("✦  Minimise", 0xEB101720, Color.WHITE);
        minimisePillBtn.setOnClickListener(v -> minimiseToHinataSticker());
        topBarRow.addView(minimisePillBtn, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        bottomColumn.addView(topBarRow);

        // Draggable Floating Dark Frosted-Glass Answer Card (~75% screen height sheet from bottom!)
        answerCardContainer = new FrameLayout(this);
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(0xF2101722);
        cardBg.setCornerRadius(dp(26));
        cardBg.setStroke(dp(1), 0x3847D1FF);
        answerCardContainer.setBackground(cardBg);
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
        cardInner.setPadding(dp(16), dp(10), dp(16), dp(12));

        // Centered grab handle bar (drag down to Minimise to Chubby Hinata sticker!)
        View grabHandle = new View(this);
        GradientDrawable handleBg = new GradientDrawable();
        handleBg.setColor(0x66CBD5E1);
        handleBg.setCornerRadius(dp(4));
        grabHandle.setBackground(handleBg);
        LinearLayout.LayoutParams handleLp = new LinearLayout.LayoutParams(dp(42), dp(4));
        handleLp.gravity = Gravity.CENTER_HORIZONTAL;
        handleLp.bottomMargin = dp(10);
        grabHandle.setLayoutParams(handleLp);
        setupDragDownToMinimise(grabHandle);
        cardInner.addView(grabHandle);

        answerScrollView = new ScrollView(this);
        answerScrollView.setVerticalScrollBarEnabled(false);
        answerMessagesList = new LinearLayout(this);
        answerMessagesList.setOrientation(LinearLayout.VERTICAL);
        answerMessagesList.setPadding(0, 0, 0, dp(34));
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

        // Floating circular teal TTS Speaker button in bottom-right of Answer Card (Screenshot 4)
        ttsSpeakerBtn = new TextView(this);
        ttsSpeakerBtn.setText("🔊");
        ttsSpeakerBtn.setTextSize(15f);
        ttsSpeakerBtn.setGravity(Gravity.CENTER);
        GradientDrawable spkBg = new GradientDrawable();
        spkBg.setShape(GradientDrawable.OVAL);
        spkBg.setColor(0xE8005F7F);
        ttsSpeakerBtn.setBackground(spkBg);
        ttsSpeakerBtn.setOnClickListener(v -> toggleSpeakLastAnswer());
        FrameLayout.LayoutParams spkLp = new FrameLayout.LayoutParams(dp(38), dp(38), Gravity.BOTTOM | Gravity.END);
        spkLp.rightMargin = dp(12);
        spkLp.bottomMargin = dp(12);
        answerCardContainer.addView(ttsSpeakerBtn, spkLp);

        bottomColumn.addView(answerCardContainer);

        // Floating Action Pills stacked neatly above prompt bar (exact match to Screenshot 2)
        floatingPillsRow = new LinearLayout(this);
        floatingPillsRow.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams pillsLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        pillsLp.bottomMargin = dp(10);
        floatingPillsRow.setLayoutParams(pillsLp);

        TextView selectScreenPill = buildDarkPillButton("⊡  Select from Screen", 0xEB101720, Color.WHITE);
        LinearLayout.LayoutParams p1Lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        p1Lp.bottomMargin = dp(8);
        selectScreenPill.setLayoutParams(p1Lp);
        selectScreenPill.setOnClickListener(v -> triggerSelectFromScreen());
        floatingPillsRow.addView(selectScreenPill);

        LinearLayout secondPillRow = new LinearLayout(this);
        secondPillRow.setOrientation(LinearLayout.HORIZONTAL);

        TextView summarisePill = buildDarkPillButton("✦  Summarise screen", 0xEB101720, Color.WHITE);
        LinearLayout.LayoutParams p2Lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        p2Lp.rightMargin = dp(8);
        summarisePill.setLayoutParams(p2Lp);
        summarisePill.setOnClickListener(v -> summariseCurrentScreen());
        secondPillRow.addView(summarisePill);

        TextView talkLivePill = buildDarkPillButton("🎙  Talk Live", 0xEB0E2233, 0xFF7DD3FC);
        talkLivePill.setOnClickListener(v -> toggleLiveVoice());
        secondPillRow.addView(talkLivePill);

        floatingPillsRow.addView(secondPillRow);
        bottomColumn.addView(floatingPillsRow);

        // Compact "Wait a sec..." Thinking Bar (ONLY thing visible at bottom during AI processing!)
        thinkingBar = new LinearLayout(this);
        thinkingBar.setOrientation(LinearLayout.HORIZONTAL);
        thinkingBar.setGravity(Gravity.CENTER_VERTICAL);
        thinkingBar.setPadding(dp(18), dp(11), dp(12), dp(11));
        GradientDrawable thinkBg = new GradientDrawable();
        thinkBg.setColor(0xF5111924);
        thinkBg.setCornerRadius(dp(30));
        thinkBg.setStroke(dp(1), 0x4D38BDF8);
        thinkingBar.setBackground(thinkBg);
        thinkingBar.setVisibility(View.GONE);

        View pulseDot = new View(this);
        GradientDrawable dotBg = new GradientDrawable();
        dotBg.setShape(GradientDrawable.OVAL);
        dotBg.setColor(0xFF38BDF8);
        pulseDot.setBackground(dotBg);
        LinearLayout.LayoutParams dotLp = new LinearLayout.LayoutParams(dp(10), dp(10));
        dotLp.rightMargin = dp(12);
        thinkingBar.addView(pulseDot, dotLp);

        thinkLabelView = new TextView(this);
        thinkLabelView.setText("Wait a sec...");
        thinkLabelView.setTextColor(0xFFE2E8F0);
        thinkLabelView.setTextSize(15.5f);
        thinkLabelView.setTypeface(Typeface.DEFAULT_BOLD);
        thinkingBar.addView(thinkLabelView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView stopThinkBtn = new TextView(this);
        stopThinkBtn.setText("■");
        stopThinkBtn.setTextColor(Color.WHITE);
        stopThinkBtn.setTextSize(13f);
        stopThinkBtn.setGravity(Gravity.CENTER);
        GradientDrawable stopBg = new GradientDrawable();
        stopBg.setShape(GradientDrawable.OVAL);
        stopBg.setColor(0xFF006684);
        stopThinkBtn.setBackground(stopBg);
        stopThinkBtn.setOnClickListener(v -> cancelActiveRequest());
        thinkingBar.addView(stopThinkBtn, new LinearLayout.LayoutParams(dp(40), dp(40)));
        bottomColumn.addView(thinkingBar);

        // Bottom Rounded "Ask Hinata" Prompt Card
        promptCard = new LinearLayout(this);
        promptCard.setOrientation(LinearLayout.VERTICAL);
        promptCard.setPadding(dp(12), dp(9), dp(10), dp(9));
        GradientDrawable promptBg = new GradientDrawable();
        promptBg.setColor(0xF5141C24);
        promptBg.setCornerRadius(dp(28));
        promptBg.setStroke(dp(1), 0x3D38BDF8);
        promptCard.setBackground(promptBg);

        // Attached image thumbnail chip inside top of prompt bar (screen crop OR gallery photo)
        cropThumbChip = new LinearLayout(this);
        cropThumbChip.setOrientation(LinearLayout.HORIZONTAL);
        cropThumbChip.setGravity(Gravity.CENTER_VERTICAL);
        cropThumbChip.setPadding(dp(6), dp(4), dp(10), dp(4));
        GradientDrawable thumbChipBg = new GradientDrawable();
        thumbChipBg.setColor(0xFF1F2A36);
        thumbChipBg.setCornerRadius(dp(16));
        cropThumbChip.setBackground(thumbChipBg);
        LinearLayout.LayoutParams chipLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        chipLp.bottomMargin = dp(8);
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

        // Input row: [ + (Pick Photo from Gallery) | Ask Hinata | Mic/Live | Stylish Send Arrow ]
        LinearLayout inputRow = new LinearLayout(this);
        inputRow.setOrientation(LinearLayout.HORIZONTAL);
        inputRow.setGravity(Gravity.CENTER_VERTICAL);

        TextView plusGalleryBtn = new TextView(this);
        plusGalleryBtn.setText("+");
        plusGalleryBtn.setTextColor(0xFFE2E8F0);
        plusGalleryBtn.setTextSize(22f);
        plusGalleryBtn.setTypeface(Typeface.DEFAULT_BOLD);
        plusGalleryBtn.setGravity(Gravity.CENTER);
        plusGalleryBtn.setContentDescription("Pick image from Gallery");
        GradientDrawable plusBg = new GradientDrawable();
        plusBg.setShape(GradientDrawable.OVAL);
        plusBg.setColor(0x24FFFFFF);
        plusBg.setStroke(dp(1), 0x3338BDF8);
        plusGalleryBtn.setBackground(plusBg);
        plusGalleryBtn.setOnClickListener(v -> openGalleryImagePicker());
        LinearLayout.LayoutParams plusLp = new LinearLayout.LayoutParams(dp(38), dp(38));
        plusLp.rightMargin = dp(6);
        plusGalleryBtn.setLayoutParams(plusLp);
        inputRow.addView(plusGalleryBtn);

        promptInput = new EditText(this);
        promptInput.setHint("Ask Hinata");
        promptInput.setHintTextColor(0xFF94A3B8);
        promptInput.setTextColor(Color.WHITE);
        promptInput.setTextSize(16f);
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

        liveMicBtn = new TextView(this);
        liveMicBtn.setText("🎙");
        liveMicBtn.setTextSize(16f);
        liveMicBtn.setGravity(Gravity.CENTER);
        GradientDrawable micBg = new GradientDrawable();
        micBg.setShape(GradientDrawable.OVAL);
        micBg.setColor(0x33006684);
        liveMicBtn.setBackground(micBg);
        liveMicBtn.setOnClickListener(v -> toggleLiveVoice());
        LinearLayout.LayoutParams micLp = new LinearLayout.LayoutParams(dp(40), dp(40));
        micLp.rightMargin = dp(6);
        liveMicBtn.setLayoutParams(micLp);
        inputRow.addView(liveMicBtn);

        sendBtn = new StylishSendButtonView(this);
        sendBtn.setContentDescription("Send");
        sendBtn.setOnClickListener(v -> submitPrompt(promptInput.getText().toString()));
        inputRow.addView(sendBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));

        promptCard.addView(inputRow);
        bottomColumn.addView(promptCard);

        // Smooth edge-to-edge IME & system-bar inset handling (Android 13/14/15/16 Samsung One UI safe!)
        ViewCompat.setOnApplyWindowInsetsListener(rootLayout, (view, windowInsets) -> {
            Insets sysBars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            currentSystemBottomInset = sysBars.bottom;
            currentImeBottomInset = ime.bottom;
            int bottomPad = Math.max(sysBars.bottom, ime.bottom) + dp(12);
            bottomColumn.setPadding(dp(12), dp(8), dp(12), bottomPad);
            updateSheetHeightForCurrentViewport();
            return windowInsets;
        });
        rootLayout.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or2, ob) -> {
            if ((b - t) != (ob - ot)) {
                updateSheetHeightForCurrentViewport();
            }
        });

        setContentView(rootLayout);
        ViewCompat.requestApplyInsets(rootLayout);
    }

    private TextView buildDarkPillButton(String label, int bgColor, int textColor) {
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(textColor);
        tv.setTextSize(13.5f);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setPadding(dp(16), dp(10), dp(16), dp(10));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(bgColor);
        bg.setCornerRadius(dp(22));
        bg.setStroke(dp(1), 0x4038BDF8);
        tv.setBackground(bg);
        return tv;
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
            String b64 = HinataAssistantPlugin.encodeBitmapJpeg(cropped, 1400, 86);
            if (b64 != null && !b64.isEmpty()) {
                attachCroppedBase64(b64);
            }
        } catch (Throwable ignored) {
        } finally {
            if (cropped != null && cropped != localAssistBitmap && !cropped.isRecycled()) {
                cropped.recycle();
            }
        }
        // Keep the white corner bracket visible briefly like Screenshot 1 while user types or taps Send!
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

    private void triggerSelectFromScreen() {
        // Fast path 1: fresh RAM screenshot already held in this session -> instant circle/rect crop!
        if (localAssistBitmap != null && !localAssistBitmap.isRecycled()) {
            enterScreenSelectionMode(false);
            return;
        }
        Bitmap fresh = HinataAssistantPlugin.getFreshAssistBitmapCopy();
        if (fresh != null) {
            localAssistBitmap = fresh;
            enterScreenSelectionMode(false);
            return;
        }
        // Fast path 2: capture brand-new live screen via MediaProjection (after minimizing/switching apps)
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
            Intent svc = new Intent(this, HinataAssistantService.class);
            svc.setAction(HinataAssistantService.ACTION_START_SELECT_LIVE);
            startService(svc);
            finish();
            overridePendingTransition(0, 0);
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
                Bitmap picked = decodeSampledUriBitmap(uri, 1600);
                if (picked != null) {
                    String b64 = HinataAssistantPlugin.encodeBitmapJpeg(picked, 1400, 86);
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
        if (localAssistBitmap != null && !localAssistBitmap.isRecycled()) {
            String fullB64 = HinataAssistantPlugin.encodeBitmapJpeg(localAssistBitmap, 1280, 82);
            if (fullB64 != null) {
                sStagedCropBase64 = fullB64;
                refreshCroppedChipFromState();
                submitPrompt("Summarize this screen clearly with key points highlighted and underlined.");
                return;
            }
        }
        triggerSelectFromScreen();
    }

    private void submitPrompt(String rawPrompt) {
        String prompt = rawPrompt != null ? rawPrompt.trim() : "";
        String imgB64 = sStagedCropBase64;
        if (prompt.isEmpty() && (imgB64 == null || imgB64.isEmpty())) {
            triggerSelectFromScreen();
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
            String finalReply = executeAskWithFallbackStatic(apiBase, prompt, imageBase64, priorTurns);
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

    @NonNull
    private static String executeAskWithFallbackStatic(
        String apiBase,
        String prompt,
        @Nullable String imageBase64,
        List<SessionTurn> priorTurns
    ) {
        try {
            // 1. Primary endpoint: POST /api/assistant/screen-ask (send BOTH question & prompt keys!)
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

            HttpAttempt primary = executePostWithWarmupRetry(apiBase, "/api/assistant/screen-ask", screenAskBody);
            if (primary.reply != null && !primary.reply.isEmpty()) {
                return primary.reply;
            }

            // 2. Fallback endpoint: POST /api/chat (if older backend returns 404 or non-JSON on /api/assistant/screen-ask)
            if (primary.statusCode == 404 || primary.nonJson) {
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

                HttpAttempt fallback = executePostWithWarmupRetry(apiBase, "/api/chat", chatBody);
                if (fallback.reply != null && !fallback.reply.isEmpty()) {
                    return fallback.reply;
                }
                if (fallback.errorMessage != null && !fallback.errorMessage.isEmpty()) {
                    return fallback.errorMessage;
                }
            }

            if (primary.errorMessage != null && !primary.errorMessage.isEmpty()) {
                return primary.errorMessage;
            }
            return "StudyQuiz AI server is waking up or temporarily busy. Please tap Send once more.";
        } catch (Throwable e) {
            return "Could not reach StudyQuiz AI server right now. Please check your internet connection and try again.";
        }
    }

    private static final class HttpAttempt {
        int statusCode = 0;
        boolean nonJson = false;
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
                Request req = new Request.Builder()
                    .url(url)
                    .header("Accept", "application/json")
                    .post(RequestBody.create(payloadStr, JSON_MEDIA))
                    .build();
                Call call = sHttpClient.newCall(req);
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
            } catch (IOException ioEx) {
                if (sRequestCancelled) return current;
                current.errorMessage = "Network error while contacting StudyQuiz AI server. Please check your connection and try again.";
            }

            last = current;
            // On 404 let caller immediately fall back to /api/chat
            if (current.statusCode == 404) {
                return current;
            }
            // Retry once after waking up sleeping cloud server (502/503/504/HTML cold start)
            if (attempt == 0 && !sRequestCancelled) {
                sThinkingStatusText = "Waking AI server... just a sec...";
                sMainHandler.post(() -> {
                    HinataAssistActivity active = sActiveActivityRef.get();
                    if (active != null && active.thinkLabelView != null && sRequestInFlight) {
                        active.thinkLabelView.setText(sThinkingStatusText);
                    }
                });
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

    private static void wakeUpServerHealth(String apiBase) {
        try {
            Request healthReq = new Request.Builder()
                .url(apiBase + "/api/health")
                .get()
                .build();
            try (Response ignored = sHttpClient.newCall(healthReq).execute()) {
                // Warmed up
            }
        } catch (Throwable ignored) {}
        try {
            Thread.sleep(1400L);
        } catch (InterruptedException ignored) {}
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
                // Right-aligned user prompt bubble (standard AI chat look!)
                GradientDrawable uBg = new GradientDrawable(
                    GradientDrawable.Orientation.TL_BR,
                    new int[] { 0xFF1D4ED8, 0xFF0E7490 }
                );
                uBg.setCornerRadii(new float[] {
                    dp(18), dp(18),
                    dp(18), dp(18),
                    dp(5), dp(5),
                    dp(18), dp(18)
                });
                bubble.setBackground(uBg);
                bubble.setPadding(dp(14), dp(10), dp(14), dp(10));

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
                tv.setTextSize(14.5f);
                tv.setLineSpacing(dp(2), 1.05f);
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
                // Left-aligned full-width AI response card (exact normal ChatGPT/Gemini/StudyQuiz AI chat width!)
                GradientDrawable aBg = new GradientDrawable();
                aBg.setColor(0x1CFFFFFF);
                aBg.setStroke(dp(1), 0x2B38BDF8);
                aBg.setCornerRadii(new float[] {
                    dp(18), dp(18),
                    dp(18), dp(18),
                    dp(18), dp(18),
                    dp(5), dp(5)
                });
                bubble.setBackground(aBg);
                bubble.setPadding(dp(14), dp(11), dp(14), dp(11));

                TextView senderTag = new TextView(this);
                senderTag.setText("✦ Hinata AI");
                senderTag.setTextColor(0xFF67E8F9);
                senderTag.setTextSize(11.5f);
                senderTag.setTypeface(Typeface.DEFAULT_BOLD);
                LinearLayout.LayoutParams tagLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                );
                tagLp.bottomMargin = dp(5);
                senderTag.setLayoutParams(tagLp);
                bubble.addView(senderTag);

                TextView tv = new TextView(this);
                tv.setTextIsSelectable(true);
                tv.setText(formatRichAiSpannable(turn.text));
                tv.setTextColor(0xFFF1F5F9);
                tv.setTextSize(15f);
                tv.setLineSpacing(dp(3), 1.08f);
                bubble.addView(tv, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ));

                LinearLayout.LayoutParams aiBubbleLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                );
                aiBubbleLp.rightMargin = dp(10);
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

        // Subtle backdrop tint only when sheet or initial bar is open
        rootLayout.setBackgroundColor(isSelectingOnScreen ? Color.TRANSPARENT : 0x44060B14);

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
                mainHandler.post(() -> stopLiveVoice());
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
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(active ? 0xFFE11D48 : 0x33006684);
        liveMicBtn.setBackground(bg);
        liveMicBtn.setText(active ? "■" : "🎙");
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
    // Exact AiStudyChatView Send Button (fuchsia-500 -> purple-600 -> cyan-500 + Lucide ArrowUp)
    // -------------------------------------------------------------------------
    private static final class StylishSendButtonView extends View {
        private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint arrowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path arrowPath = new Path();
        private boolean isPressedVisual = false;

        StylishSendButtonView(Context context) {
            super(context);
            setClickable(true);
            float d = context.getResources().getDisplayMetrics().density;

            arrowPaint.setStyle(Paint.Style.STROKE);
            arrowPaint.setStrokeWidth(2.35f * d);
            arrowPaint.setStrokeCap(Paint.Cap.ROUND);
            arrowPaint.setStrokeJoin(Paint.Join.ROUND);
            arrowPaint.setColor(Color.WHITE);
        }

        @Override
        protected void onSizeChanged(int w, int h, int oldw, int oldh) {
            super.onSizeChanged(w, h, oldw, oldh);
            // Exact match to AiStudyChatView: bg-gradient-to-br from-fuchsia-500 via-purple-600 to-cyan-500
            fillPaint.setShader(new LinearGradient(
                0f, 0f, w, h,
                new int[] { 0xFFD946EF, 0xFF9333EA, 0xFF06B6D4 },
                new float[] { 0f, 0.50f, 1f },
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
            float r = Math.min(w, h) / 2f - 1f;

            fillPaint.setAlpha(isPressedVisual ? 225 : 255);
            canvas.drawCircle(cx, cy, r, fillPaint);

            // Exact Lucide ArrowUp (vertical shaft + symmetrical 45-degree top chevron)
            float half = r * 0.44f;
            arrowPath.reset();
            arrowPath.moveTo(cx, cy + half);
            arrowPath.lineTo(cx, cy - half);
            arrowPath.moveTo(cx - half * 0.78f, cy - half * 0.18f);
            arrowPath.lineTo(cx, cy - half);
            arrowPath.lineTo(cx + half * 0.78f, cy - half * 0.18f);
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

            scrimPaint.setColor(0x88060B14);

            glowPaint.setStyle(Paint.Style.STROKE);
            glowPaint.setStrokeWidth(11f * d);
            glowPaint.setColor(0x5538BDF8);

            bracketPaint.setStyle(Paint.Style.STROKE);
            bracketPaint.setStrokeWidth(4.5f * d);
            bracketPaint.setStrokeCap(Paint.Cap.ROUND);
            bracketPaint.setStrokeJoin(Paint.Join.ROUND);
            bracketPaint.setColor(Color.WHITE);

            handleFillPaint.setStyle(Paint.Style.FILL);
            handleFillPaint.setColor(0xFFFFFFFF);

            handleRingPaint.setStyle(Paint.Style.STROKE);
            handleRingPaint.setStrokeWidth(2.5f * d);
            handleRingPaint.setColor(0xFF38BDF8);

            tracePaint.setStyle(Paint.Style.STROKE);
            tracePaint.setStrokeWidth(3.5f * d);
            tracePaint.setStrokeCap(Paint.Cap.ROUND);
            tracePaint.setColor(0xBB7DD3FC);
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
