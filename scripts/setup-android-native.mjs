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
  'StudyAssistInteractionService.java',
  'StudyAssistSessionService.java',
  'AppUpdaterPlugin.java',
  'GoogleAuthPlugin.java',
  'FileExporterPlugin.java',
];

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

// Generate res/xml/assist_interaction_service.xml for Android Default Digital Assistant (Home button long-press)
const assistInteractionConfigPath = path.join(xmlResDir, 'assist_interaction_service.xml');
const assistInteractionXml = `<?xml version="1.0" encoding="utf-8"?>
<voice-interaction-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:sessionService="com.studyquiz.ai.StudyAssistSessionService"
    android:supportsAssist="true"
    android:supportsLaunchVoiceAssistFromKeyguard="false" />
`;
fs.writeFileSync(assistInteractionConfigPath, assistInteractionXml, 'utf8');
console.log('Generated res/xml/assist_interaction_service.xml (Android Default Digital Assistant).');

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
    </queries>`;

if (!xml.includes('android.media.action.IMAGE_CAPTURE')) {
  xml = xml.replace('<application', `${queriesBlock}\n\n    <application`);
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
if (!xml.includes('android:windowSoftInputMode=')) {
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

const assistServicesDeclaration = `        <service
            android:name=".StudyAssistInteractionService"
            android:label="StudyQuiz AI — Hinata Live"
            android:permission="android.permission.BIND_VOICE_INTERACTION"
            android:exported="true">
            <meta-data
                android:name="android.voice_interaction"
                android:resource="@xml/assist_interaction_service" />
            <intent-filter>
                <action android:name="android.service.voice.VoiceInteractionService" />
            </intent-filter>
        </service>

        <service
            android:name=".StudyAssistSessionService"
            android:permission="android.permission.BIND_VOICE_INTERACTION"
            android:exported="true" />`;

const hinataAssistActivityDeclaration = `        <activity
            android:name=".HinataAssistActivity"
            android:exported="true"
            android:theme="@style/Theme.StudyQuiz.TransparentAssist"
            android:launchMode="singleTask"
            android:taskAffinity="com.studyquiz.ai.assist"
            android:excludeFromRecents="true"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.ASSIST" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </activity>`;

if (!xml.includes('HinataAssistActivity')) {
  xml = xml.replace('</application>', `${hinataAssistActivityDeclaration}\n    </application>`);
}

if (!xml.includes('StudyAssistInteractionService')) {
  xml = xml.replace('</application>', `${assistServicesDeclaration}\n    </application>`);
}

const googleAuthIntentFilter = `            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="com.studyquiz.ai" android:host="google-auth" />
            </intent-filter>`;

if (!xml.includes('android:scheme="com.studyquiz.ai"')) {
  xml = xml.replace('</activity>', `${googleAuthIntentFilter}\n        </activity>`);
}

fs.writeFileSync(manifestPath, xml, 'utf8');
console.log('Patched AndroidManifest.xml with camera <queries>, adjustResize, allowBackup=false, networkSecurityConfig, Question Finder overlay service, Hinata Live Assistant overlay + Digital Assistant services, Google Auth deep link, and updater permissions.');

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


