import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const versionJsonPath = path.join(rootDir, 'public', 'version.json');
const appVersionTsPath = path.join(rootDir, 'src', 'config', 'appVersion.ts');

// Codemagic exposes PROJECT_BUILD_NUMBER and BUILD_NUMBER (not CM_BUILD_NUMBER!).
const rawBuildNumber =
  process.env.PROJECT_BUILD_NUMBER ||
  process.env.BUILD_NUMBER ||
  process.env.CM_BUILD_NUMBER ||
  process.env.CI_BUILD_NUMBER ||
  process.env.GITHUB_RUN_NUMBER ||
  '';

let buildNumber = Number.parseInt(rawBuildNumber, 10);

// Failsafe for CI environments where numeric build counter env var is missing:
// derive a monotonically increasing build number from git commit count so every push produces a newer release.
const isCiEnvironment = Boolean(
  process.env.CI ||
    process.env.CM_BUILD_ID ||
    process.env.FCI_BUILD_ID ||
    process.env.GITHUB_ACTIONS
);
if ((!Number.isFinite(buildNumber) || buildNumber <= 0) && isCiEnvironment) {
  try {
    const commitCount = Number.parseInt(
      execSync('git rev-list --count HEAD', { encoding: 'utf8' }).trim(),
      10
    );
    if (Number.isFinite(commitCount) && commitCount > 0) {
      buildNumber = commitCount;
      console.log(`Derived CI build number from git commit count: ${buildNumber}`);
    }
  } catch {
    // Fallback below
  }
}

if (!Number.isFinite(buildNumber) || buildNumber <= 0) {
  console.log(
    'No CI build number detected (PROJECT_BUILD_NUMBER / BUILD_NUMBER) — keeping version from public/version.json.'
  );
  process.exit(0);
}

if (!fs.existsSync(versionJsonPath)) {
  console.error('ERROR: public/version.json not found.');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
const rawBase = String(manifest.versionName || '1.3.0').replace(/^v/i, '').trim();
const parts = rawBase.split('.').map((p) => Number.parseInt(p.replace(/[^0-9]/g, ''), 10) || 0);
const major = parts[0] ?? 1;
const minor = parts[1] ?? 3;
const basePatch = parts[2] ?? 0;

// Ensure patch version is always strictly greater than the static baseline in public/version.json
const nextPatch = Math.max(buildNumber, basePatch + 1);
const nextVersionName = `${major}.${minor}.${nextPatch}`;
const currentCode = Number(manifest.versionCode) || 4;
const nextVersionCode = Math.max(currentCode + 1, 100 + nextPatch);
const todayIso = new Date().toISOString().slice(0, 10);

let commitMsg = String(process.env.CM_COMMIT_MESSAGE || process.env.GIT_COMMIT_MESSAGE || '')
  .split(/\r?\n/)[0]
  .trim();
if (!commitMsg) {
  try {
    commitMsg = execSync('git log -1 --pretty=%s', { encoding: 'utf8' }).trim();
  } catch {
    commitMsg = '';
  }
}

const baseNotes = Array.isArray(manifest.releaseNotes)
  ? manifest.releaseNotes.map((n) => String(n).trim()).filter(Boolean)
  : [];

const nextNotes =
  commitMsg && !baseNotes.some((n) => n.toLowerCase() === commitMsg.toLowerCase())
    ? [commitMsg, ...baseNotes].slice(0, 5)
    : baseNotes.slice(0, 5);

const githubRepo = (process.env.GITHUB_REPO || 'ashish7-sys/Smart-Study-Quiz-Ai').trim();

const updatedManifest = {
  ...manifest,
  versionName: nextVersionName,
  versionCode: nextVersionCode,
  apkUrl: `https://github.com/${githubRepo}/releases/download/v${nextVersionName}/StudyQuiz-AI-signed.apk`,
  releasePageUrl: `https://github.com/${githubRepo}/releases/tag/v${nextVersionName}`,
  publishedAt: todayIso,
  releaseNotes:
    nextNotes.length > 0
      ? nextNotes
      : ['Latest StudyQuiz AI improvements, bug fixes, and faster AI extraction.'],
};

fs.writeFileSync(versionJsonPath, `${JSON.stringify(updatedManifest, null, 2)}\n`, 'utf8');

if (fs.existsSync(appVersionTsPath)) {
  let appVerTs = fs.readFileSync(appVersionTsPath, 'utf8');
  appVerTs = appVerTs
    .replace(
      /export const APP_VERSION_NAME = ['"][^'"]*['"];/,
      `export const APP_VERSION_NAME = '${nextVersionName}';`
    )
    .replace(
      /export const APP_VERSION_CODE = \d+;/,
      `export const APP_VERSION_CODE = ${nextVersionCode};`
    );
  fs.writeFileSync(appVersionTsPath, appVerTs, 'utf8');
}

console.log(
  `CI Version Bumped (raw=${rawBuildNumber || 'git-count'}) -> versionName: "${nextVersionName}", versionCode: ${nextVersionCode}`
);
