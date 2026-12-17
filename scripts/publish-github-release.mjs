import fs from 'node:fs';
import path from 'node:path';

const modeArg = process.argv.find((a) => a.startsWith('--mode='));
const mode = modeArg ? modeArg.split('=')[1].trim() : 'full'; // 'full' | 'ota'
const token = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GH_PAT || '').trim();

if (!token) {
  if (process.env.SKIP_GITHUB_RELEASE === 'true') {
    console.log('SKIP_GITHUB_RELEASE=true — skipping GitHub Release publication.');
    process.exit(0);
  }
  console.error('ERROR: GITHUB_TOKEN is not set in Codemagic Environment Variables!');
  process.exit(1);
}

const repo = (process.env.GITHUB_REPO || 'ashish7-sys/Smart-Study-Quiz-Ai').trim();
const apkPath = path.resolve(
  process.env.APK_PATH || 'android/app/build/outputs/apk/release/StudyQuiz-AI-signed.apk'
);
const webBundleZipPath = path.resolve('web-bundle.zip');
const webManifestPath = path.resolve('web-manifest.json');
const versionJsonPath = path.resolve('public/version.json');

const versionManifest = fs.existsSync(versionJsonPath)
  ? JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'))
  : {};
const otaManifest = fs.existsSync(webManifestPath)
  ? JSON.parse(fs.readFileSync(webManifestPath, 'utf8'))
  : {};

if (mode === 'full' && !fs.existsSync(apkPath)) {
  console.error(`ERROR: Signed APK not found at ${apkPath}`);
  process.exit(1);
}
if (!fs.existsSync(webBundleZipPath) || !fs.existsSync(webManifestPath)) {
  console.error('ERROR: web-bundle.zip or web-manifest.json missing. Run scripts/package-ota-bundle.mjs first.');
  process.exit(1);
}

const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'StudyQuizAI-Codemagic-Publisher',
  'X-GitHub-Api-Version': '2022-11-28',
};

const tag = `v${String(versionManifest.versionName || '1.3.2').replace(/^v/i, '').trim()}`;
const nativeVersionCode = Number(
  otaManifest.nativeVersionCode || versionManifest.nativeVersionCode || versionManifest.versionCode || 6
);
const minNativeVersionCode = Number(otaManifest.minNativeVersionCode || nativeVersionCode);
const webBundleVersion = String(
  otaManifest.webBundleVersion || versionManifest.webBundleVersion || `${tag.slice(1)}-1`
);
const notesLines = Array.isArray(versionManifest.releaseNotes) ? versionManifest.releaseNotes : [];
const body = [
  ...notesLines.map((l) => `- ${l}`),
  '',
  `versionCode: ${nativeVersionCode}`,
  `nativeVersionCode: ${nativeVersionCode}`,
  `minNativeVersionCode: ${minNativeVersionCode}`,
  `webBundleVersion: ${webBundleVersion}`,
].join('\n');

async function findOrCreateRelease() {
  if (mode === 'ota') {
    const latestRes = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers });
    if (latestRes.ok) {
      const latestRelease = await latestRes.json();
      console.log(`Found latest release "${latestRelease.tag_name}"; updating OTA web-bundle assets in-place.`);
      if (latestRelease?.id) {
        const patchRes = await fetch(`https://api.github.com/repos/${repo}/releases/${latestRelease.id}`, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            body,
            draft: false,
            prerelease: false,
            make_latest: 'true',
          }),
        });
        if (patchRes.ok) {
          return patchRes.json();
        }
      }
      return latestRelease;
    }
  }

  const existingRes = await fetch(
    `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,
    { headers }
  );
  if (existingRes.ok) {
    const existing = await existingRes.json();
    console.log(`Found existing release for ${tag}; updating release metadata & assets.`);
    if (existing?.id) {
      const patchRes = await fetch(`https://api.github.com/repos/${repo}/releases/${existing.id}`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `StudyQuiz AI ${tag}`,
          body,
          draft: false,
          prerelease: false,
          make_latest: 'true',
        }),
      });
      if (patchRes.ok) {
        return patchRes.json();
      }
    }
    return existing;
  }

  if (existingRes.status !== 404) {
    const errTxt = await existingRes.text();
    throw new Error(`GitHub Release lookup failed (${existingRes.status}): ${errTxt}`);
  }

  const createRes = await fetch(`https://api.github.com/repos/${repo}/releases`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tag_name: tag,
      target_commitish: 'main',
      name: `StudyQuiz AI ${tag}`,
      body,
      draft: false,
      prerelease: false,
      make_latest: 'true',
    }),
  });
  if (!createRes.ok) {
    const errTxt = await createRes.text();
    throw new Error(`GitHub Release create failed (${createRes.status}): ${errTxt}`);
  }
  const created = await createRes.json();
  console.log(`Created new GitHub Release for ${tag} on branch "main".`);
  return created;
}

async function uploadReleaseAsset(release, assetName, filePath, contentType) {
  const existingAssets = Array.isArray(release.assets) ? release.assets : [];
  for (const asset of existingAssets) {
    if (asset.name === assetName && asset.id) {
      const delRes = await fetch(`https://api.github.com/repos/${repo}/releases/assets/${asset.id}`, {
        method: 'DELETE',
        headers,
      });
      if (!delRes.ok && delRes.status !== 404) {
        const errTxt = await delRes.text();
        throw new Error(`Failed to delete previous ${assetName} (${delRes.status}): ${errTxt}`);
      }
    }
  }

  const uploadBase = String(release.upload_url || '').replace(/\{.*\}/, '');
  if (!uploadBase) {
    throw new Error('GitHub Release response did not include an upload_url.');
  }

  const buffer = fs.readFileSync(filePath);
  const uploadRes = await fetch(`${uploadBase}?name=${encodeURIComponent(assetName)}`, {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': contentType,
      'Content-Length': String(buffer.length),
    },
    body: buffer,
  });
  if (!uploadRes.ok) {
    const errTxt = await uploadRes.text();
    throw new Error(`Upload failed for ${assetName} (${uploadRes.status}): ${errTxt}`);
  }
  const uploaded = await uploadRes.json();
  console.log(`Uploaded ${assetName} (${(buffer.length / 1024).toFixed(1)} KB): ${uploaded.browser_download_url}`);
}

try {
  const release = await findOrCreateRelease();
  if (mode === 'full') {
    await uploadReleaseAsset(
      release,
      'StudyQuiz-AI-signed.apk',
      apkPath,
      'application/vnd.android.package-archive'
    );
  }
  await uploadReleaseAsset(release, 'web-bundle.zip', webBundleZipPath, 'application/zip');
  await uploadReleaseAsset(release, 'web-manifest.json', webManifestPath, 'application/json');
  console.log(`Published GitHub Release (${mode}): ${release.html_url}`);
} catch (err) {
  console.error('GitHub Release publishing failed:', err instanceof Error ? err.message : err);
  process.exit(1);
}
