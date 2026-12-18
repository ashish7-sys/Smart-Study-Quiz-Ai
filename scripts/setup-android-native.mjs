import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidAppMain = path.join(rootDir, 'android', 'app', 'src', 'main');
const javaPackageDir = path.join(androidAppMain, 'java', 'com', 'studyquiz', 'ai');
const manifestPath = path.join(androidAppMain, 'AndroidManifest.xml');
const nativeSourceDir = path.join(rootDir, 'android-native');

if (!fs.existsSync(manifestPath)) {
  console.error(`ERROR: AndroidManifest.xml not found at ${manifestPath}. Run "npx cap add android" first.`);
  process.exit(1);
}

fs.mkdirSync(javaPackageDir, { recursive: true });

const javaFiles = [
  'MainActivity.java',
  'FloatingOverlayPlugin.java',
  'FloatingOverlayService.java',
  'HinataAssistantPlugin.java',
  'HinataAssistantService.java',
  'HinataAssistActivity.java',
  'MyVoiceInteractionService.java',
  'MyVoiceInteractionSessionService.java',
  'MyRecognitionService.java',
  'AppUpdaterPlugin.java',
  'GoogleAuthPlugin.java',
  'FileExporterPlugin.java',
];

// Clean up any obsolete/conflicting assist service files from older syncs
for (const obsoleteJava of ['StudyAssistInteractionService.java', 'StudyAssistSessionService.java']) {
  const obsoletePath = path.join(javaPackageDir, obsoleteJava);
  if (fs.existsSync(obsoletePath)) {
    fs.unlinkSync(obsoletePath);
    console.log(`Removed obsolete native file: ${path.relative(rootDir, obsoletePath)}`);
  }
}

for (const fileName of javaFiles) {
  const src = path.join(nativeSourceDir, fileName);
  const dst = path.join(javaPackageDir, fileName);
  if (!fs.existsSync(src)) {
    console.error(`ERROR: Missing native Android source file: ${src}`);
    process.exit(1);
  }
  fs.copyFileSync(src, dst);
  console.log(`Copied ${fileName} -> ${path.relative(rootDir, dst)}`);
}

// Create HTTPS-only network_security_config.xml (AUD-016)
const xmlResDir = path.join(androidAppMain, 'res', 'xml');
fs.mkdirSync(xmlResDir, { recursive: true });
const networkSecurityConfigPath = path.join(xmlResDir, 'network_security_config.xml');
const networkSecurityXml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
`;
fs.writeFileSync(networkSecurityConfigPath, networkSecurityXml, 'utf8');
console.log('Generated res/xml/network_security_config.xml (HTTPS-only release transport).');

// Ensure FileProvider res/xml/file_paths.xml explicitly exposes cacheDir/updates/ for in-app APK updates
const filePathsXmlPath = path.join(xmlResDir, 'file_paths.xml');
const filePathsXml = `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="my_images" path="." />
    <cache-path name="my_cache_images" path="." />
    <cache-path name="updates" path="updates/" />
    <external-cache-path name="external_cache" path="." />
    <files-path name="my_files" path="." />
</paths>
`;
fs.writeFileSync(filePathsXmlPath, filePathsXml, 'utf8');
console.log('Generated res/xml/file_paths.xml (FileProvider paths including in-app APK updates cache).');

// Remove obsolete incomplete assist XML if present from older builds
const obsoleteAssistXmlPath = path.join(xmlResDir, 'assist_interaction_service.xml');
if (fs.existsSync(obsoleteAssistXmlPath)) {
  fs.unlinkSync(obsoleteAssistXmlPath);
  console.log('Removed obsolete res/xml/assist_interaction_service.xml.');
}

// Generate res/xml/assist_service.xml for Android / Samsung One UI Default Digital Assistant
const assistServiceConfigPath = path.join(xmlResDir, 'assist_service.xml');
const assistServiceXml = `<?xml version="1.0" encoding="utf-8"?>
<voice-interaction-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:sessionService="com.studyquiz.ai.MyVoiceInteractionSessionService"
    android:recognitionService="com.studyquiz.ai.MyRecognitionService"
    android:settingsActivity="com.studyquiz.ai.MainActivity"
    android:supportsAssist="true"
    android:supportsLaunchVoiceAssistFromKeyguard="false" />
`;
fs.writeFileSync(assistServiceConfigPath, assistServiceXml, 'utf8');
console.log('Generated res/xml/assist_service.xml (complete Android / Samsung One UI Digital Assistant metadata).');

// Generate res/xml/recognition_service.xml paired with MyRecognitionService
const recognitionServiceConfigPath = path.join(xmlResDir, 'recognition_service.xml');
const recognitionServiceXml = `<?xml version="1.0" encoding="utf-8"?>
<recognition-service xmlns:android="http://schemas.android.com/apk/res/android" />
`;
fs.writeFileSync(recognitionServiceConfigPath, recognitionServiceXml, 'utf8');
console.log('Generated res/xml/recognition_service.xml (paired RecognitionService metadata).');

// Generate transparent translucent theme for HinataAssistActivity so it floats cleanly over any app
const valuesResDir = path.join(androidAppMain, 'res', 'values');
fs.mkdirSync(valuesResDir, { recursive: true });
const assistStylePath = path.join(valuesResDir, 'hinata_assist_styles.xml');
const assistStyleXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.StudyQuiz.TransparentAssist" parent="android:Theme.Translucent.NoTitleBar">
        <item name="android:windowIsTranslucent">true</item>
        <item name="android:windowBackground">@android:color/transparent</item>
        <item name="android:windowContentOverlay">@null</item>
        <item name="android:windowNoTitle">true</item>
        <item name="android:backgroundDimEnabled">false</item>
        <item name="android:windowAnimationStyle">@null</item>
    </style>
</resources>
`;
fs.writeFileSync(assistStylePath, assistStyleXml, 'utf8');
console.log('Generated res/values/hinata_assist_styles.xml (transparent Digital Assistant overlay theme).');

let xml = fs.readFileSync(manifestPath, 'utf8');

const requiredPermissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
  'android.permission.REQUEST_INSTALL_PACKAGES',
];

for (const perm of requiredPermissions) {
  if (!xml.includes(perm)) {
    xml = xml.replace(
      '<application',
      `    <uses-permission android:name="${perm}" />\n\n    <application`
    );
  }
}

// Android 11-16 (API 30-36) package visibility <queries> so BridgeWebChromeClient camera capture works (AUD-001)
const queriesBlock = `    <queries>
        <intent>
            <action android:name="android.media.action.IMAGE_CAPTURE" />
        </intent>
        <intent>
            <action android:name="android.media.action.VIDEO_CAPTURE" />
        </intent>
        <intent>
            <action android:name="android.intent.action.SEND" />
            <data android:mimeType="*/*" />
        </intent>
        <intent>
            <action android:name="android.speech.RecognitionService" />
        </intent>
    </queries>`;

if (!xml.includes('android.media.action.IMAGE_CAPTURE')) {
  xml = xml.replace('<application', `${queriesBlock}\n\n    <application`);
} else if (!xml.includes('android.speech.RecognitionService')) {
  xml = xml.replace(
    '</queries>',
    `        <intent>\n            <action android:name="android.speech.RecognitionService" />\n        </intent>\n    </queries>`
  );
}

// Security hardening on <application>: disable allowBackup & attach HTTPS-only networkSecurityConfig (AUD-016)
if (xml.includes('android:allowBackup="true"')) {
  xml = xml.replace('android:allowBackup="true"', 'android:allowBackup="false"');
} else if (!xml.includes('android:allowBackup=')) {
  xml = xml.replace('<application', '<application\n        android:allowBackup="false"');
}
if (!xml.includes('android:networkSecurityConfig=')) {
  xml = xml.replace(
    '<application',
    '<application\n        android:networkSecurityConfig="@xml/network_security_config"'
  );
}

// Ensure soft keyboard resizes WebView instead of overlapping inputs (AUD-007)
if (!/<activity[^>]*MainActivity[^>]*android:windowSoftInputMode=/.test(xml)) {
  xml = xml.replace(
    /<activity([^>]*android:name="[^"]*MainActivity"[^>]*)>/,
    '<activity$1 android:windowSoftInputMode="adjustResize">'
  );
}

const serviceDeclaration = `        <service
            android:name=".FloatingOverlayService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="mediaProjection" />`;

if (!xml.includes('FloatingOverlayService')) {
  xml = xml.replace('</application>', `${serviceDeclaration}\n    </application>`);
}

const hinataServiceDeclaration = `        <service
            android:name=".HinataAssistantService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="mediaProjection" />`;

if (!xml.includes('HinataAssistantService')) {
  xml = xml.replace('</application>', `${hinataServiceDeclaration}\n    </application>`);
}

// Strip any stale/incomplete StudyAssist* service declarations from previous builds
xml = xml.replace(/\s*<service[^>]*android:name="[^"]*StudyAssistInteractionService"[\s\S]*?<\/service>/g, '');
xml = xml.replace(/\s*<service[^>]*android:name="[^"]*StudyAssistSessionService"[^>]*\/>/g, '');
xml = xml.replace(/\s*<service[^>]*android:name="[^"]*StudyAssistSessionService"[\s\S]*?<\/service>/g, '');

const assistServicesDeclaration = `        <service
            android:name=".MyVoiceInteractionService"
            android:label="StudyQuiz AI"
            android:permission="android.permission.BIND_VOICE_INTERACTION"
            android:exported="true">
            <meta-data
                android:name="android.voice_interaction"
                android:resource="@xml/assist_service" />
            <intent-filter>
                <action android:name="android.service.voice.VoiceInteractionService" />
            </intent-filter>
        </service>

        <service
            android:name=".MyVoiceInteractionSessionService"
            android:permission="android.permission.BIND_VOICE_INTERACTION"
            android:exported="true" />

        <service
            android:name=".MyRecognitionService"
            android:label="StudyQuiz AI Voice Recognition"
            android:permission="android.permission.BIND_SPEECH_RECOGNITION"
            android:exported="true">
            <meta-data
                android:name="android.speech"
                android:resource="@xml/recognition_service" />
            <intent-filter>
                <action android:name="android.speech.RecognitionService" />
            </intent-filter>
        </service>`;

const hinataAssistActivityDeclaration = `        <activity
            android:name=".HinataAssistActivity"
            android:exported="true"
            android:theme="@style/Theme.StudyQuiz.TransparentAssist"
            android:launchMode="singleTask"
            android:taskAffinity="com.studyquiz.ai.assist"
            android:excludeFromRecents="true"
            android:windowSoftInputMode="stateAlwaysHidden|adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.ASSIST" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </activity>`;

if (!xml.includes('HinataAssistActivity')) {
  xml = xml.replace('</application>', `${hinataAssistActivityDeclaration}\n    </application>`);
}

if (!xml.includes('MyVoiceInteractionService')) {
  xml = xml.replace('</application>', `${assistServicesDeclaration}\n    </application>`);
}

const googleAuthIntentFilter = `            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="com.studyquiz.ai" android:host="google-auth" />
            </intent-filter>`;

const injectIntoMainActivity = (manifestXml, block) => {
  const mainActivityEndRe = /(<activity[^>]*android:name="[^"]*MainActivity"[\s\S]*?)<\/activity>/;
  if (mainActivityEndRe.test(manifestXml)) {
    return manifestXml.replace(mainActivityEndRe, `$1${block}\n        </activity>`);
  }
  return manifestXml.replace('</activity>', `${block}\n        </activity>`);
};

if (!xml.includes('android:scheme="com.studyquiz.ai"')) {
  xml = injectIntoMainActivity(xml, googleAuthIntentFilter);
}

const challengeCustomSchemeIntentFilter = `            <!-- StudyQuiz AI Friend Challenge Custom Deep Link (studyquiz://challenge/<CODE>) -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="studyquiz" android:host="challenge" />
            </intent-filter>`;

if (!xml.includes('android:scheme="studyquiz"')) {
  xml = injectIntoMainActivity(xml, challengeCustomSchemeIntentFilter);
}

const challengeHttpsIntentFilter = `            <!-- StudyQuiz AI Friend Challenge HTTPS Deep Links (/challenge/<CODE>) -->
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data
                    android:scheme="https"
                    android:host="studyquiz-ai-api.onrender.com"
                    android:pathPrefix="/challenge" />
                <data
                    android:scheme="https"
                    android:host="ais-pre-t2ddydp2sfh2gcp5a6gs64-129876694118.asia-southeast1.run.app"
                    android:pathPrefix="/challenge" />
            </intent-filter>`;

if (!xml.includes('android:pathPrefix="/challenge"')) {
  xml = injectIntoMainActivity(xml, challengeHttpsIntentFilter);
}

fs.writeFileSync(manifestPath, xml, 'utf8');
console.log('Patched AndroidManifest.xml with camera <queries>, adjustResize, allowBackup=false, networkSecurityConfig, Question Finder overlay service, Hinata Live Assistant overlay + Digital Assistant services, Google Auth + Friend Challenge deep links, and updater permissions.');

// Sync Android app versionCode/versionName AND inject Native Google Sign-In (Credential Manager) dependencies
const versionJsonPath = path.join(rootDir, 'public', 'version.json');
const appBuildGradlePath = path.join(rootDir, 'android', 'app', 'build.gradle');
if (fs.existsSync(appBuildGradlePath)) {
  let gradle = fs.readFileSync(appBuildGradlePath, 'utf8');

  if (fs.existsSync(versionJsonPath)) {
    const versionMeta = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
    const targetVersionCode = Number(versionMeta.versionCode);
    const targetVersionName = String(versionMeta.versionName || '').trim();
    if (Number.isInteger(targetVersionCode) && targetVersionCode > 0) {
      gradle = gradle.replace(/\bversionCode\s+\d+/, `versionCode ${targetVersionCode}`);
    }
    if (targetVersionName) {
      gradle = gradle.replace(/\bversionName\s+"[^"]*"/, `versionName "${targetVersionName}"`);
    }
    console.log(`Synced android/app/build.gradle -> versionName "${targetVersionName}", versionCode ${targetVersionCode}`);
  }

  const nativeGoogleDeps = [
    'implementation "androidx.credentials:credentials:1.5.0"',
    'implementation "androidx.credentials:credentials-play-services-auth:1.5.0"',
    'implementation "com.google.android.libraries.identity.googleid:googleid:1.1.1"',
    'implementation "com.squareup.okhttp3:okhttp:4.12.0"',
  ];

  const missingDeps = nativeGoogleDeps.filter((dep) => !gradle.includes(dep));
  if (missingDeps.length > 0 && gradle.includes('dependencies {')) {
    gradle = gradle.replace(
      'dependencies {',
      `dependencies {\n    ${missingDeps.join('\n    ')}`
    );
    console.log('Injected Jetpack Credential Manager + Google ID dependencies into android/app/build.gradle.');
  }

  fs.writeFileSync(appBuildGradlePath, gradle, 'utf8');
}

const nativeResDir = path.join(nativeSourceDir, 'res');
const androidResDir = path.join(androidAppMain, 'res');
if (fs.existsSync(nativeResDir)) {
  fs.cpSync(nativeResDir, androidResDir, { recursive: true, force: true });
  const customSplash = path.join(nativeResDir, 'drawable', 'splash.png');
  if (fs.existsSync(customSplash) && fs.existsSync(androidResDir)) {
    for (const entry of fs.readdirSync(androidResDir)) {
      if (entry.startsWith('drawable')) {
        const splashTarget = path.join(androidResDir, entry, 'splash.png');
        if (fs.existsSync(splashTarget)) {
          fs.copyFileSync(customSplash, splashTarget);
        }
      }
    }
  }
  console.log('Installed custom StudyQuiz AI app launcher icons & splash screens (logo.png) into android/app/src/main/res/.');
}


