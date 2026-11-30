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
  'AppUpdaterPlugin.java',
  'GoogleAuthPlugin.java',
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

let xml = fs.readFileSync(manifestPath, 'utf8');

const requiredPermissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.CAMERA',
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

const serviceDeclaration = `        <service
            android:name=".FloatingOverlayService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="mediaProjection" />`;

if (!xml.includes('FloatingOverlayService')) {
  xml = xml.replace('</application>', `${serviceDeclaration}\n    </application>`);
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
console.log('Patched AndroidManifest.xml with overlay, MediaProjection foreground service, Google Auth deep link, and in-app update install permissions.');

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


