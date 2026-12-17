import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_NEON_WAVE_SETTINGS,
  NEON_WAVE_STORAGE_KEY,
  clampNeonWaveSettings,
  loadNeonWaveSettings,
  saveNeonWaveSettings,
} from './neonWaveSettings';

test('DEFAULT_NEON_WAVE_SETTINGS matches required defaults', () => {
  assert.equal(DEFAULT_NEON_WAVE_SETTINGS.enabled, true);
  assert.equal(DEFAULT_NEON_WAVE_SETTINGS.speed, 560);
  assert.equal(DEFAULT_NEON_WAVE_SETTINGS.waveWidth, 76);
  assert.equal(DEFAULT_NEON_WAVE_SETTINGS.glowIntensity, 1.25);
  assert.equal(DEFAULT_NEON_WAVE_SETTINGS.dragTrail, true);
  assert.equal(DEFAULT_NEON_WAVE_SETTINGS.sound, false);
  assert.equal(DEFAULT_NEON_WAVE_SETTINGS.autoPulse, false);
});

test('clampNeonWaveSettings enforces safe slider bounds and type fallbacks', () => {
  const clamped = clampNeonWaveSettings({
    enabled: false,
    speed: 9999,
    waveWidth: 5,
    glowIntensity: 10,
    dragTrail: false,
    sound: true,
    autoPulse: true,
  });

  assert.deepEqual(clamped, {
    enabled: false,
    speed: 1000,
    waveWidth: 40,
    glowIntensity: 1.8,
    dragTrail: false,
    sound: true,
    autoPulse: true,
  });

  const lowerBound = clampNeonWaveSettings({
    speed: 10,
    waveWidth: 500,
    glowIntensity: 0.1,
  });
  assert.equal(lowerBound.speed, 260);
  assert.equal(lowerBound.waveWidth, 160);
  assert.equal(lowerBound.glowIntensity, 0.5);
});

test('saveNeonWaveSettings and loadNeonWaveSettings persist cleanly to localStorage', () => {
  const store = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    },
  };

  try {
    assert.deepEqual(loadNeonWaveSettings(), DEFAULT_NEON_WAVE_SETTINGS);

    const custom = {
      enabled: true,
      speed: 740,
      waveWidth: 110,
      glowIntensity: 1.5,
      dragTrail: false,
      sound: true,
      autoPulse: false,
    };
    saveNeonWaveSettings(custom);
    assert.ok(store.has(NEON_WAVE_STORAGE_KEY));
    assert.deepEqual(loadNeonWaveSettings(), custom);

    store.set(NEON_WAVE_STORAGE_KEY, '{corrupt-json');
    assert.deepEqual(loadNeonWaveSettings(), DEFAULT_NEON_WAVE_SETTINGS);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});

test('QuizRunner stays strictly free of .glow-target classes', () => {
  const quizRunnerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/QuizRunner.tsx'),
    'utf8'
  );
  assert.equal(quizRunnerSrc.includes('glow-target'), false);
});
