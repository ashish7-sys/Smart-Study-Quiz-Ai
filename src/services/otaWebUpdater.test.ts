import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CURRENT_WEB_BUNDLE_VERSION,
  compareWebBundleVersions,
  isRemoteVersionNewer,
} from '../config/appVersion.ts';
import {
  evaluateOtaEligibility,
  isAllowedOtaAssetUrl,
  parseOtaManifestFromReleaseBody,
  parseOtaManifestPayload,
  sanitizeOtaVersionId,
  selectOtaReleaseAssets,
} from '../utils/otaUpdateLogic.ts';

test('compareWebBundleVersions accurately orders semver + build suffixes', () => {
  assert.ok(compareWebBundleVersions('1.3.2-2', '1.3.2-1') > 0);
  assert.ok(compareWebBundleVersions('1.3.2-10', '1.3.2-2') > 0);
  assert.ok(compareWebBundleVersions('1.3.3-1', '1.3.2-99') > 0);
  assert.equal(compareWebBundleVersions('1.3.2-1', '1.3.2-1'), 0);
  assert.ok(compareWebBundleVersions('1.3.2-1', '1.3.2-2') < 0);
});

test('isRemoteVersionNewer triggers full APK updates only when nativeVersionCode increases', () => {
  // Same nativeVersionCode (OTA web-only release) must NOT prompt for a 30MB APK download
  assert.equal(
    isRemoteVersionNewer(
      { versionName: '1.3.2', versionCode: 6 },
      { versionName: '1.3.2', versionCode: 6, nativeVersionCode: 6 }
    ),
    false
  );
  // Higher nativeVersionCode MUST prompt for full APK install
  assert.equal(
    isRemoteVersionNewer(
      { versionName: '1.3.2', versionCode: 6 },
      { versionName: '1.3.3', versionCode: 7, nativeVersionCode: 7 }
    ),
    true
  );
  // Older remote release never triggers update
  assert.equal(
    isRemoteVersionNewer(
      { versionName: '1.3.5', versionCode: 10 },
      { versionName: '1.3.2', versionCode: 6, nativeVersionCode: 6 }
    ),
    false
  );
});

test('isAllowedOtaAssetUrl & sanitizeOtaVersionId enforce strict URL allowlist and path safety', () => {
  assert.equal(
    isAllowedOtaAssetUrl(
      'https://github.com/ashish7-sys/Smart-Study-Quiz-Ai/releases/download/v1.3.2/web-bundle.zip'
    ),
    true
  );
  assert.equal(
    isAllowedOtaAssetUrl('https://objects.githubusercontent.com/github-production-release-asset/web-bundle.zip'),
    true
  );
  assert.equal(isAllowedOtaAssetUrl('http://github.com/ashish7-sys/web-bundle.zip'), false);
  assert.equal(isAllowedOtaAssetUrl('https://evil.example.com/web-bundle.zip'), false);
  assert.equal(isAllowedOtaAssetUrl('javascript:alert(1)'), false);

  assert.equal(sanitizeOtaVersionId('1.3.2-5'), '1.3.2-5');
  assert.equal(sanitizeOtaVersionId('v1.3.2-5'), '1.3.2-5');
  assert.equal(sanitizeOtaVersionId('../etc/passwd'), null);
  assert.equal(sanitizeOtaVersionId('1.3.2/../../bad'), null);
  assert.equal(sanitizeOtaVersionId(''), null);
});

test('selectOtaReleaseAssets & manifest parsers extract web-bundle.zip and web-manifest.json safely', () => {
  const assets = selectOtaReleaseAssets([
    {
      name: 'StudyQuiz-AI-signed.apk',
      browser_download_url: 'https://github.com/ashish7-sys/Smart-Study-Quiz-Ai/releases/download/v1.3.2/StudyQuiz-AI-signed.apk',
      size: 31_000_000,
    },
    {
      name: 'web-bundle.zip',
      browser_download_url: 'https://github.com/ashish7-sys/Smart-Study-Quiz-Ai/releases/download/v1.3.2/web-bundle.zip',
      size: 920_000,
    },
    {
      name: 'web-manifest.json',
      browser_download_url: 'https://github.com/ashish7-sys/Smart-Study-Quiz-Ai/releases/download/v1.3.2/web-manifest.json',
      size: 210,
    },
  ]);

  assert.ok(assets.bundleZipUrl?.endsWith('/web-bundle.zip'));
  assert.ok(assets.manifestUrl?.endsWith('/web-manifest.json'));
  assert.equal(assets.bundleSizeBytes, 920_000);

  const parsedPayload = parseOtaManifestPayload({
    webBundleVersion: '1.3.2-4',
    minNativeVersionCode: 6,
    nativeVersionCode: 6,
    builtAt: '2026-12-14T18:00:00.000Z',
  });
  assert.deepEqual(parsedPayload, {
    webBundleVersion: '1.3.2-4',
    minNativeVersionCode: 6,
    nativeVersionCode: 6,
    builtAt: '2026-12-14T18:00:00.000Z',
    releaseNotes: undefined,
  });

  const fromBody = parseOtaManifestFromReleaseBody(
    '- Fast Smartboard fixes\n\nversionCode: 6\nnativeVersionCode: 6\nminNativeVersionCode: 6\nwebBundleVersion: 1.3.2-8'
  );
  assert.equal(fromBody?.webBundleVersion, '1.3.2-8');
  assert.equal(fromBody?.minNativeVersionCode, 6);
  assert.equal(fromBody?.nativeVersionCode, 6);
});

test('evaluateOtaEligibility routes cleanly between OTA bundle, native APK upgrade, and up-to-date', () => {
  // 1. Newer webBundleVersion & compatible nativeVersionCode -> silent OTA!
  const ota = evaluateOtaEligibility({
    manifest: { webBundleVersion: '1.3.2-3', minNativeVersionCode: 6, nativeVersionCode: 6 },
    currentWebBundleVersion: '1.3.2-1',
    currentNativeVersionCode: 6,
  });
  assert.deepEqual(ota, { action: 'ota', targetVersion: '1.3.2-3' });

  // 2. Requires higher minNativeVersionCode -> defer to full APK update
  const needApkMin = evaluateOtaEligibility({
    manifest: { webBundleVersion: '1.4.0-1', minNativeVersionCode: 7, nativeVersionCode: 7 },
    currentWebBundleVersion: '1.3.2-3',
    currentNativeVersionCode: 6,
  });
  assert.deepEqual(needApkMin, { action: 'native_apk_required', requiredNativeVersionCode: 7 });

  // 3. Same webBundleVersion -> up_to_date
  const same = evaluateOtaEligibility({
    manifest: { webBundleVersion: CURRENT_WEB_BUNDLE_VERSION, minNativeVersionCode: 6, nativeVersionCode: 6 },
    currentWebBundleVersion: CURRENT_WEB_BUNDLE_VERSION,
    currentNativeVersionCode: 6,
  });
  assert.deepEqual(same, { action: 'up_to_date' });
});

test('Native Android OTA updater (AppUpdaterPlugin.java & MainActivity.java) and Codemagic pipeline include all required safeguards', () => {
  const root = process.cwd();
  const pluginSrc = fs.readFileSync(path.join(root, 'android-native', 'AppUpdaterPlugin.java'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(root, 'android-native', 'MainActivity.java'), 'utf8');
  const cmYaml = fs.readFileSync(path.join(root, 'codemagic.yaml'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

  assert.equal(pkg.webBundleVersion, CURRENT_WEB_BUNDLE_VERSION);

  // AppUpdaterPlugin.java checks
  assert.ok(pluginSrc.includes('public void downloadAndApplyWebBundle(PluginCall call)'));
  assert.ok(pluginSrc.includes('ZipInputStream'));
  assert.ok(pluginSrc.includes('getCanonicalPath()'), 'Must include Zip-Slip canonical path validation');
  assert.ok(pluginSrc.includes('new File(stagingDir, "index.html")'), 'Must verify index.html before activating');
  assert.ok(pluginSrc.includes('"StudyQuizOTA"'), 'Must use StudyQuizOTA SharedPreferences');
  assert.ok(pluginSrc.includes('"active_bundle_path"'), 'Must store active_bundle_path');
  assert.ok(pluginSrc.includes('ota_bundles'), 'Must extract under filesDir/ota_bundles/');

  // MainActivity.java checks
  assert.ok(mainSrc.includes('applySavedOtaWebBundleIfValid()'));
  assert.ok(mainSrc.includes('bridge.setServerBasePath('));
  assert.ok(mainSrc.includes('clearOtaBundlePrefs('), 'Must include automatic fallback rollback on load failure');
  assert.ok(
    mainSrc.includes('currentNativeCode != savedNativeCode'),
    'Must reset OTA bundle automatically when a newer APK versionCode is installed'
  );

  // Codemagic CI automation checks
  assert.ok(cmYaml.includes('studyquiz-ota-web-bundle'), 'Must include fast web-only OTA workflow');
  assert.ok(cmYaml.includes('package-ota-bundle.mjs'));
  assert.ok(cmYaml.includes('web-bundle.zip'));
  assert.ok(cmYaml.includes('web-manifest.json'));
});
