# StudyQuiz AI — Android Build & APK Runtime Readiness Report (Post-Phase 2)

**Initial Audit Date:** 2026-12-01  
**Phase 2 Remediation Completed:** 2026-12-01  
**Package ID:** `com.studyquiz.ai` (`capacitor.config.ts`)  
**Current Version:** `2.1.0` (`versionCode = 11`, `src/config/appVersion.ts` & `public/version.json`)  
**Capacitor Stack:** `@capacitor/core 8.x`, `@capacitor/android 8.x`, `@capacitor/cli 8.x`  
**Android SDK Targets:** `minSdkVersion = 24`, `compileSdkVersion = 36`, `targetSdkVersion = 36`

---

## 1. Readiness Classification (Updated)

### **Current Readiness Rating: Grade C — Code-Hardened & CI-Ready (Awaiting Codemagic Gradle Build & Physical Device Verification for Grade D)**

> **Strict Honesty Guarantee:** All 10 Android build, native plugin, manifest, CI signing, and WebView memory/layout defects identified in Phase 1 (`AUD-001`, `AUD-002`, `AUD-006`, `AUD-007`, `AUD-008`, `AUD-009`, `AUD-010`, `AUD-012`, `AUD-016`, `AUD-017`) have been fixed in the repository. However, **Grade D (Production Verified on Real Device)** is intentionally **NOT** claimed until Codemagic compiles the Android Gradle project and the signed APK is tested on a real Android 11–16 device.

---

## 2. Build Environment & Verification Honesty Table

| Check | Status | Actual Environment Findings |
|---|---|---|
| `npm run lint` (`tsc --noEmit`) | **PASSED** | Exit code 0; 0 TypeScript errors. |
| `npm run build` (`vite build`) | **PASSED** | Built in `1.39s`; `dist/` reduced from `11 MB` → **`9.6 MB`**; initial `index-*.js` reduced **59%** (`1,871.72 kB` → **`768.08 kB`**); zero Vite `__dirname` warnings; `dist/assets/aistudio/` confirmed absent. |
| `node --check scripts/setup-android-native.mjs` | **PASSED** | Valid ESM syntax. |
| Unit & Regression Tests (`npx tsx --test ...`) | **PASSED (14/14)** | All 14 tests passed. |
| `java` / `javac` / `gradle` / Android SDK | **NOT INSTALLED** | Unavailable in this Linux build container (`ANDROID_HOME` unset). |
| Android Debug APK Build (`./gradlew assembleDebug`) | **NOT TESTED** | Must run in Codemagic CI (`android/` generated dynamically via `npx cap add android && node scripts/setup-android-native.mjs`). |
| Android Release APK Build (`./gradlew assembleRelease`) | **NOT TESTED** | Must run in Codemagic CI with permanent `studyquiz` keystore & `GITHUB_TOKEN`. |
| Real Android Device APK Installation & Runtime Test | **NOT TESTED** | Requires physical Android 11–16 device / emulator. |

---

## 3. Summary of Android Native & Pipeline Fixes Implemented

### 3.1 `scripts/setup-android-native.mjs` & Generated `AndroidManifest.xml`
- **`AUD-001` (FIXED):** Injects `<queries>` block declaring `android.media.action.IMAGE_CAPTURE`, `android.media.action.VIDEO_CAPTURE`, and `android.intent.action.SEND` so Android 11–16 package visibility allows Camera capture inside `BridgeWebChromeClient`.
- **`AUD-007` (FIXED):** Injects `android:windowSoftInputMode="adjustResize"` onto `MainActivity` so the soft keyboard resizes the WebView cleanly instead of covering bottom inputs.
- **`AUD-016` (FIXED):** Forces `android:allowBackup="false"` and generates `android/app/src/main/res/xml/network_security_config.xml` (`cleartextTrafficPermitted="false"`) wired via `android:networkSecurityConfig="@xml/network_security_config"`.
- **`AUD-002` (FIXED):** Copies new `FileExporterPlugin.java` alongside `MainActivity.java`, `FloatingOverlayPlugin.java`, `FloatingOverlayService.java`, `AppUpdaterPlugin.java`, and `GoogleAuthPlugin.java`.

### 3.2 `android-native/*.java` Native Bridge Plugins
- **`FileExporterPlugin.java` (NEW — `AUD-002`):**
  - Implements `@CapacitorPlugin(name = "FileExporter")` with `exportFile` (writes base64/UTF-8 bytes to `cacheDir/exports`, saves a copy to `Downloads/StudyQuizAI` via `MediaStore.Downloads` on API 29+, and launches a `FileProvider` `Intent.ACTION_SEND` chooser) and `shareText`.
- **`MainActivity.java` (UPDATED — `AUD-002`, `AUD-006`, `AUD-007`):**
  - Registers `FileExporterPlugin.class` alongside `FloatingOverlayPlugin`, `AppUpdaterPlugin`, and `GoogleAuthPlugin`.
  - Registers `ViewCompat.setOnApplyWindowInsetsListener` applying `systemBars() | displayCutout() | ime()` insets cleanly for Android 15/16 (`targetSdk 36`).
  - Registers AndroidX `OnBackPressedCallback` calling `window.__studyquizHandleAndroidBack()` with 2-second double-back-to-exit toast on Home.
- **`FloatingOverlayPlugin.java` & `FloatingOverlayService.java` (UPDATED — `AUD-010`):**
  - `FloatingOverlayPlugin.java` routes runtime service commands (`captureNow`, `setAutoScan`, `nextQuiz`, `updateStatus`, `stop`) through `safeDispatchToRunningService()` catching `IllegalStateException`/`SecurityException` on Android 8–16 background transitions.
  - `FloatingOverlayService.java` moves `SweepGradient` & `LinearGradient` allocations from `onDraw()` into `onSizeChanged()` and reuses `Matrix` transforms inside `onDraw()`.

### 3.3 WebView Assets, Memory & Codemagic CI (`AUD-008`, `AUD-009`, `AUD-012`, `AUD-017`)
- **Removed `public/assets/aistudio/` (`AUD-008`):** Eliminated `2.6 MB` of private screenshots & internal prompt markdown from `dist/` and every APK.
- **Reduced Peak RAM & Idle GPU (`AUD-009`):** `quizPdfExport.ts` now stream-encodes and zeros each A4 canvas on page break; `ProfileAvatar.tsx` caps canvas pixels to `96–384px`, releases temp 1024px buffers, throttles rAF, and pauses when hidden or off-screen.
- **Code-Split Cold Boot (`AUD-017`):** Initial `index-*.js` dropped **59%** (`1,871.72 kB` → `768.08 kB`, gzip `212.12 kB`), deferring `jspdf`, `QuizRunner`, `StudyCaptureWorkspace`, `VideoLinkStudyView`, `AiStudyChatView`, `SettingsView`, `AnalyticsDashboard`, `FlashcardsView`, `WeakBankView`, and modals until opened.
- **Hardened Release Signing & Publishing (`AUD-012`):** `codemagic.yaml` now fails fast (`exit 1`) if the `studyquiz` signing keystore or `GITHUB_TOKEN` is missing (explicit opt-in flags `ALLOW_EPHEMERAL_SIGNING=true` / `SKIP_GITHUB_RELEASE=true` required for non-production test builds).

---

## 4. Mandatory Real-Device Verification Checklist (Before Public APK Release)

Once Codemagic builds the signed APK with your `studyquiz` keystore and `GITHUB_TOKEN`, verify these 9 items on an Android 11–16 phone:

1. **Gradle Compile Check:** Confirm `FileExporterPlugin.java`, `MainActivity.java`, `FloatingOverlayPlugin.java`, and `FloatingOverlayService.java` compile cleanly in Codemagic (`assembleRelease`).
2. **Camera Capture (`AUD-001`):** Tap Camera in *Start Studying* and *AI Chat* — confirm the Android Camera app opens directly (not the file picker).
3. **Native Exports (`AUD-002`):** Export a PDF Quiz, Markdown Study Sheet, and JSON Backup — confirm Android Share sheet opens AND file saves to `Downloads/StudyQuizAI`.
4. **Hardware Back Button (`AUD-006`):** Press Back with a modal open (closes modal), on sub-tabs (returns to Home), and twice on Home (shows toast, then exits).
5. **Edge-to-Edge & Keyboard (`AUD-007`):** Check status bar clearance on Home & Start Studying crimson header; open keyboard in AI Chat & Ask Specific Doubt and confirm input remains visible above keyboard.
6. **Floating Overlay (`AUD-010`):** Launch Floating Orb, switch to YouTube/PDF reader, tap orb to capture, toggle auto-scan, and stop orb with zero crashes.
7. **Flash Cards Sync (`AUD-004`):** Curate important flashcards, close and reopen app on another session/device, and confirm curated flags persist.
8. **Mid-Exam Stability (`AUD-013`):** Start a quiz, answer questions, and confirm no state reset occurs.
9. **In-App Auto-Update (`AUD-012`):** Verify GitHub Release publishes automatically in Codemagic and an older APK detects and installs the newer APK cleanly in-place (`same keystore signature`).
