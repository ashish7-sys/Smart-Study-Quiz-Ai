import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');
const outZipPath = path.join(rootDir, 'web-bundle.zip');
const outManifestPath = path.join(rootDir, 'web-manifest.json');
const versionJsonPath = path.join(rootDir, 'public', 'version.json');
const packageJsonPath = path.join(rootDir, 'package.json');

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('ERROR: dist/index.html not found. Run "npm run build" before packaging web-bundle.zip.');
  process.exit(1);
}

const versionMeta = fs.existsSync(versionJsonPath)
  ? JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'))
  : {};
const pkgMeta = fs.existsSync(packageJsonPath)
  ? JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'))
  : {};

const rawBuildNumber =
  process.env.PROJECT_BUILD_NUMBER ||
  process.env.BUILD_NUMBER ||
  process.env.CM_BUILD_NUMBER ||
  process.env.CI_BUILD_NUMBER ||
  '';
const buildNum = Number.parseInt(rawBuildNumber, 10);

const baseVersion = String(versionMeta.versionName || pkgMeta.version || '1.3.2')
  .replace(/^v/i, '')
  .trim();
const webBundleVersion =
  String(
    versionMeta.webBundleVersion ||
      pkgMeta.webBundleVersion ||
      (Number.isFinite(buildNum) && buildNum > 0 ? `${baseVersion}-${buildNum}` : `${baseVersion}-1`)
  ).trim();

const minNativeVersionCode =
  Number(versionMeta.minNativeVersionCode || versionMeta.nativeVersionCode || versionMeta.versionCode) || 6;
const nativeVersionCode =
  Number(versionMeta.nativeVersionCode || versionMeta.versionCode) || minNativeVersionCode;

// Remove any previous web-bundle.zip so we create a fresh archive
if (fs.existsSync(outZipPath)) {
  fs.unlinkSync(outZipPath);
}

const isExcludedFromOta = (relPath) => {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (norm === 'subjects-seed.json' || norm === 'subjects-seed.json.gz') return true;
  if (norm.startsWith('assets/aistudio/')) return true;
  if (norm.startsWith('src/')) return true;
  if (norm.endsWith('.map')) return true;
  return false;
};

let zippedViaCli = false;
try {
  execSync(
    'zip -r -9 ../web-bundle.zip . -x "assets/aistudio/*" "src/*" "subjects-seed.json" "subjects-seed.json.gz" "*.map"',
    {
      cwd: distDir,
      stdio: 'pipe',
    }
  );
  zippedViaCli = fs.existsSync(outZipPath) && fs.statSync(outZipPath).size > 256;
} catch {
  zippedViaCli = false;
}

if (!zippedViaCli) {
  const zip = new JSZip();
  const addDirRecursive = (dirPath, relPrefix = '') => {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const fullPath = path.join(dirPath, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (isExcludedFromOta(relPath)) continue;
      if (entry.isDirectory()) {
        addDirRecursive(fullPath, relPath);
      } else if (entry.isFile()) {
        zip.file(relPath, fs.readFileSync(fullPath));
      }
    }
  };
  addDirRecursive(distDir);
  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
  fs.writeFileSync(outZipPath, buffer);
}

const zipStats = fs.statSync(outZipPath);
const manifest = {
  webBundleVersion,
  minNativeVersionCode,
  nativeVersionCode,
  builtAt: new Date().toISOString(),
  sizeBytes: zipStats.size,
  releaseNotes: Array.isArray(versionMeta.releaseNotes) ? versionMeta.releaseNotes.slice(0, 5) : [],
};

fs.writeFileSync(outManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

const sizeKb = (zipStats.size / 1024).toFixed(1);
console.log(
  `Packaged OTA web-bundle.zip (${sizeKb} KB, method=${zippedViaCli ? 'zip-cli' : 'jszip'}) & web-manifest.json (webBundleVersion=${webBundleVersion}, minNativeVersionCode=${minNativeVersionCode})`
);
