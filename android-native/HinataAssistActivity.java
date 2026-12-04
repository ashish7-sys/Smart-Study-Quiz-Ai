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
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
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
import android.view.inputmethod.EditorInfo;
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
import java.io.IOException;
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
    private static final MediaType JSON_MEDIA = MediaType.parse("application/json; charset=utf-8");

    // In-RAM session history preserved while minimized to the Chubby Hinata sticker; wiped on close!
    private static final List<SessionTurn> sSessionTurns = new ArrayList<>();
    private static String sStagedCropBase64 = null;

    private static final class SessionTurn {
        final String role; // "user" | "assistant"
        final String text;
        SessionTurn(String role, String text) {
            this.role = role;
            this.text = text;
        }
    }

    public static void clearSessionState() {
        synchronized (sSessionTurns) {
            sSessionTurns.clear();
            sStagedCropBase64 = null;
        }
    }

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final OkHttpClient httpClient = new OkHttpClient.Builder()
        .connectTimeout(25, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build();

    private Bitmap localAssistBitmap;
    private boolean isSelectingOnScreen = false;
    private boolean isMinimizing = false;
    private boolean isRequestInFlight = false;
    private Call activeHttpCall;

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

    // Thinking bar ("Just a sec...")
    private LinearLayout thinkingBar;

    // Prompt bar ("Ask Hinata")
    private LinearLayout promptCard;
    private LinearLayout cropThumbChip;
    private ImageView cropThumbImage;
    private EditText promptInput;
    private TextView liveMicBtn;
    private TextView sendBtn;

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
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
        }

        // Hide any floating Hinata sticker while the overlay sheet is open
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
        handleLaunchIntent(intent);
    }

    @Override
    protected void onDestroy() {
        stopLiveVoice();
        cancelActiveRequest();
        if (textToSpeech != null) {
            try {
                textToSpeech.stop();
                textToSpeech.shutdown();
            } catch (Throwable ignored) {}
            textToSpeech = null;
        }
        recycleLocalBitmap();
        if (!isMinimizing) {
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
            if (!sSessionTurns.isEmpty() || isRequestInFlight || liveActive) {
                minimiseToHinataSticker();
                return;
            }
        }
        closeCompletely();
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
            renderSessionTurns();
            refreshCroppedChipFromState();
            return;
        }

        // Fresh Home-button Assist launch: grab RAM screenshot and allow immediate circle/drag selection!
        recycleLocalBitmap();
        localAssistBitmap = HinataAssistantPlugin.getFreshAssistBitmapCopy();
        synchronized (sSessionTurns) {
            sSessionTurns.clear();
            sStagedCropBase64 = null;
        }
        refreshCroppedChipFromState();
        renderSessionTurns();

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
            synchronized (sSessionTurns) {
                if (!sSessionTurns.isEmpty() || isRequestInFlight || liveActive) {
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

        // Draggable Floating Dark Frosted-Glass Answer Card (exact match to Screenshot 4)
        answerCardContainer = new FrameLayout(this);
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(0xF0111821);
        cardBg.setCornerRadius(dp(26));
        cardBg.setStroke(dp(1), 0x3347D1FF);
        answerCardContainer.setBackground(cardBg);
        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(360)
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

        // Compact "Just a sec..." Thinking Bar (exact match to Screenshot 6)
        thinkingBar = new LinearLayout(this);
        thinkingBar.setOrientation(LinearLayout.HORIZONTAL);
        thinkingBar.setGravity(Gravity.CENTER_VERTICAL);
        thinkingBar.setPadding(dp(20), dp(12), dp(14), dp(12));
        GradientDrawable thinkBg = new GradientDrawable();
        thinkBg.setColor(0xF5131B24);
        thinkBg.setCornerRadius(dp(30));
        thinkBg.setStroke(dp(1), 0x3338BDF8);
        thinkingBar.setBackground(thinkBg);
        thinkingBar.setVisibility(View.GONE);

        TextView thinkLabel = new TextView(this);
        thinkLabel.setText("Just a sec...");
        thinkLabel.setTextColor(0xFFE2E8F0);
        thinkLabel.setTextSize(16f);
        thinkingBar.addView(thinkLabel, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView stopThinkBtn = new TextView(this);
        stopThinkBtn.setText("■");
        stopThinkBtn.setTextColor(Color.WHITE);
        stopThinkBtn.setTextSize(14f);
        stopThinkBtn.setGravity(Gravity.CENTER);
        GradientDrawable stopBg = new GradientDrawable();
        stopBg.setShape(GradientDrawable.OVAL);
        stopBg.setColor(0xFF006684);
        stopThinkBtn.setBackground(stopBg);
        stopThinkBtn.setOnClickListener(v -> cancelActiveRequest());
        thinkingBar.addView(stopThinkBtn, new LinearLayout.LayoutParams(dp(42), dp(42)));
        bottomColumn.addView(thinkingBar);

        // Bottom Rounded "Ask Hinata" Prompt Card (exact match to Screenshots 1, 2 & 4)
        promptCard = new LinearLayout(this);
        promptCard.setOrientation(LinearLayout.VERTICAL);
        promptCard.setPadding(dp(14), dp(10), dp(12), dp(10));
        GradientDrawable promptBg = new GradientDrawable();
        promptBg.setColor(0xF5141C24);
        promptBg.setCornerRadius(dp(28));
        promptBg.setStroke(dp(1), 0x3838BDF8);
        promptCard.setBackground(promptBg);

        // Cropped image thumbnail chip inside top of prompt bar (Screenshot 1!)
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

        // Input row: [ + (Select from Screen) | Ask Hinata | Mic/Live | Send ↑ ]
        LinearLayout inputRow = new LinearLayout(this);
        inputRow.setOrientation(LinearLayout.HORIZONTAL);
        inputRow.setGravity(Gravity.CENTER_VERTICAL);

        TextView plusSelectBtn = new TextView(this);
        plusSelectBtn.setText("+");
        plusSelectBtn.setTextColor(0xFFE2E8F0);
        plusSelectBtn.setTextSize(22f);
        plusSelectBtn.setGravity(Gravity.CENTER);
        plusSelectBtn.setContentDescription("Select from Screen");
        plusSelectBtn.setOnClickListener(v -> triggerSelectFromScreen());
        inputRow.addView(plusSelectBtn, new LinearLayout.LayoutParams(dp(40), dp(40)));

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

        sendBtn = new TextView(this);
        sendBtn.setText("↑");
        sendBtn.setTextColor(Color.WHITE);
        sendBtn.setTextSize(18f);
        sendBtn.setTypeface(Typeface.DEFAULT_BOLD);
        sendBtn.setGravity(Gravity.CENTER);
        GradientDrawable sendBg = new GradientDrawable();
        sendBg.setShape(GradientDrawable.OVAL);
        sendBg.setColor(0xFF006684); // Teal-blue matching Gemini arrow button
        sendBtn.setBackground(sendBg);
        sendBtn.setOnClickListener(v -> submitPrompt(promptInput.getText().toString()));
        inputRow.addView(sendBtn, new LinearLayout.LayoutParams(dp(42), dp(42)));

        promptCard.addView(inputRow);
        bottomColumn.addView(promptCard);

        setContentView(rootLayout);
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
        if (localAssistBitmap == null || localAssistBitmap.isRecycled()) {
            triggerLiveProjectionSelection();
            return;
        }
        isSelectingOnScreen = true;
        frozenBgImageView.setImageBitmap(localAssistBitmap);
        frozenBgImageView.setVisibility(View.VISIBLE);
        cropOverlayView.resetSelection();
        cropOverlayView.setVisibility(View.VISIBLE);
        if (!initialAssist) {
            answerCardContainer.setVisibility(View.GONE);
            topBarRow.setVisibility(View.GONE);
        }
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

    @Override
    protected void onActivityResult(int requestCode, int resultCode, @Nullable Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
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

        String effectivePrompt = prompt.isEmpty()
            ? "Solve or explain this selected screen part clearly step-by-step in simple Hinglish/English with key points bolded, colored, highlighted, and underlined."
            : prompt;

        promptInput.setText("");
        sStagedCropBase64 = null;
        refreshCroppedChipFromState();
        exitScreenSelectionMode();

        synchronized (sSessionTurns) {
            sSessionTurns.add(new SessionTurn("user", prompt.isEmpty() ? "Explain selected screen" : prompt));
        }
        renderSessionTurns();
        sendScreenAskRequest(effectivePrompt, imgB64);
    }

    private void sendScreenAskRequest(String prompt, @Nullable String imageBase64) {
        cancelActiveRequest();
        isRequestInFlight = true;
        updateChromeVisibility();

        try {
            JSONObject body = new JSONObject();
            body.put("prompt", prompt);
            if (imageBase64 != null && !imageBase64.isEmpty()) {
                body.put("imageBase64", imageBase64);
                body.put("mimeType", "image/jpeg");
            }
            JSONArray hist = new JSONArray();
            synchronized (sSessionTurns) {
                int start = Math.max(0, sSessionTurns.size() - 8);
                for (int i = start; i < sSessionTurns.size(); i++) {
                    SessionTurn t = sSessionTurns.get(i);
                    JSONObject item = new JSONObject();
                    item.put("role", t.role);
                    item.put("text", t.text);
                    hist.put(item);
                }
            }
            body.put("history", hist);

            String url = HinataAssistantPlugin.getStoredApiBaseUrl(this) + "/api/assistant/screen-ask";
            Request req = new Request.Builder()
                .url(url)
                .post(RequestBody.create(body.toString(), JSON_MEDIA))
                .build();

            activeHttpCall = httpClient.newCall(req);
            activeHttpCall.enqueue(new Callback() {
                @Override
                public void onFailure(@NonNull Call call, @NonNull IOException e) {
                    if (call.isCanceled()) return;
                    mainHandler.post(() -> {
                        isRequestInFlight = false;
                        synchronized (sSessionTurns) {
                            sSessionTurns.add(new SessionTurn(
                                "assistant",
                                "Could not reach StudyQuiz AI server right now. Please check your internet connection and tap once more."
                            ));
                        }
                        renderSessionTurns();
                        updateChromeVisibility();
                    });
                }

                @Override
                public void onResponse(@NonNull Call call, @NonNull Response response) throws IOException {
                    String respText = response.body() != null ? response.body().string() : "";
                    response.close();
                    String reply = "Could not parse AI response.";
                    try {
                        JSONObject json = new JSONObject(respText);
                        if (json.has("reply")) {
                            reply = json.getString("reply");
                        } else if (json.has("error")) {
                            reply = json.getString("error");
                        }
                    } catch (Throwable ignored) {}

                    final String finalReply = reply;
                    mainHandler.post(() -> {
                        isRequestInFlight = false;
                        synchronized (sSessionTurns) {
                            sSessionTurns.add(new SessionTurn("assistant", finalReply));
                        }
                        renderSessionTurns();
                        updateChromeVisibility();
                    });
                }
            });
        } catch (Throwable e) {
            isRequestInFlight = false;
            updateChromeVisibility();
        }
    }

    private void cancelActiveRequest() {
        if (activeHttpCall != null) {
            try {
                activeHttpCall.cancel();
            } catch (Throwable ignored) {}
            activeHttpCall = null;
        }
        isRequestInFlight = false;
        updateChromeVisibility();
    }

    private void renderSessionTurns() {
        answerMessagesList.removeAllViews();
        List<SessionTurn> copy;
        synchronized (sSessionTurns) {
            copy = new ArrayList<>(sSessionTurns);
        }

        for (SessionTurn turn : copy) {
            TextView tv = new TextView(this);
            tv.setTextIsSelectable(true);
            tv.setLineSpacing(dp(3), 1.05f);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            );
            lp.bottomMargin = dp(12);
            tv.setLayoutParams(lp);

            if ("user".equals(turn.role)) {
                tv.setText(turn.text);
                tv.setTextColor(0xFF93C5FD);
                tv.setTextSize(13.5f);
                tv.setTypeface(Typeface.DEFAULT_BOLD);
            } else {
                tv.setText(formatRichAiSpannable(turn.text));
                tv.setTextColor(0xFFF1F5F9);
                tv.setTextSize(15f);
            }
            answerMessagesList.addView(tv);
        }

        answerScrollView.post(() -> answerScrollView.fullScroll(View.FOCUS_DOWN));
        updateChromeVisibility();
    }

    private void updateChromeVisibility() {
        boolean hasTurns;
        synchronized (sSessionTurns) {
            hasTurns = !sSessionTurns.isEmpty();
        }
        boolean showAnswerCard = (hasTurns || liveActive) && !isSelectingOnScreen;

        answerCardContainer.setVisibility(showAnswerCard ? View.VISIBLE : View.GONE);
        thinkingBar.setVisibility(isRequestInFlight ? View.VISIBLE : View.GONE);
        promptCard.setVisibility(isRequestInFlight ? View.GONE : View.VISIBLE);
        topBarRow.setVisibility((showAnswerCard || isRequestInFlight) ? View.VISIBLE : View.GONE);
        selectAgainPillBtn.setVisibility((showAnswerCard && !isRequestInFlight) ? View.VISIBLE : View.GONE);
        floatingPillsRow.setVisibility(!showAnswerCard && !isRequestInFlight ? View.VISIBLE : View.GONE);
    }

    private void minimiseToHinataSticker() {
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
    // Circle-to-Search / Rectangle Cropper View (exact white L-brackets!)
    // -------------------------------------------------------------------------
    private static final class CircleOrRectCropView extends View {
        interface OnRegionSelectedListener {
            void onSelected(Rect rect);
        }

        private final OnRegionSelectedListener listener;
        private final Paint scrimPaint = new Paint();
        private final Paint glowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint bracketPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint tracePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path freehandPath = new Path();

        private float minX, minY, maxX, maxY;
        private boolean isDrawing = false;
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

            tracePaint.setStyle(Paint.Style.STROKE);
            tracePaint.setStrokeWidth(3.5f * d);
            tracePaint.setStrokeCap(Paint.Cap.ROUND);
            tracePaint.setColor(0xBB7DD3FC);
        }

        void resetSelection() {
            freehandPath.reset();
            isDrawing = false;
            hasSelection = false;
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (!isDrawing && !hasSelection) {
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

            if (isDrawing) {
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
            float x = event.getX();
            float y = event.getY();
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    freehandPath.reset();
                    freehandPath.moveTo(x, y);
                    minX = maxX = x;
                    minY = maxY = y;
                    isDrawing = true;
                    hasSelection = false;
                    invalidate();
                    return true;

                case MotionEvent.ACTION_MOVE:
                    freehandPath.lineTo(x, y);
                    minX = Math.min(minX, x);
                    maxX = Math.max(maxX, x);
                    minY = Math.min(minY, y);
                    maxY = Math.max(maxY, y);
                    invalidate();
                    return true;

                case MotionEvent.ACTION_UP:
                    isDrawing = false;
                    float d = getResources().getDisplayMetrics().density;
                    int minSize = Math.round(32 * d);
                    int left = Math.round(minX);
                    int top = Math.round(minY);
                    int right = Math.round(maxX);
                    int bottom = Math.round(maxY);
                    if (right - left < minSize || bottom - top < minSize) {
                        int padW = Math.round(getWidth() * 0.42f);
                        int padH = Math.round(getHeight() * 0.18f);
                        left = Math.max(0, Math.round(x) - padW);
                        top = Math.max(0, Math.round(y) - padH);
                        right = Math.min(getWidth(), Math.round(x) + padW);
                        bottom = Math.min(getHeight(), Math.round(y) + padH);
                        minX = left;
                        maxX = right;
                        minY = top;
                        maxY = bottom;
                    }
                    hasSelection = true;
                    invalidate();
                    if (listener != null) {
                        listener.onSelected(new Rect(left, top, right, bottom));
                    }
                    return true;
            }
            return super.onTouchEvent(event);
        }
    }
}
