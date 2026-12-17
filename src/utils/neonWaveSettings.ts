export interface NeonWaveSettings {
  enabled: boolean;
  speed: number;         // 260..1000 px/s
  waveWidth: number;     // 40..160 px
  glowIntensity: number; // 0.5..1.8
  dragTrail: boolean;
  sound: boolean;
  autoPulse: boolean;    // OFF by default
}

export const DEFAULT_NEON_WAVE_SETTINGS: NeonWaveSettings = {
  enabled: true,
  speed: 560,
  waveWidth: 76,
  glowIntensity: 1.25,
  dragTrail: true,
  sound: false,
  autoPulse: false,
};

export const NEON_WAVE_STORAGE_KEY = 'studyquiz_neon_wave_settings_v1';

export function clampNeonWaveSettings(raw: Partial<NeonWaveSettings> | null | undefined): NeonWaveSettings {
  const parsed = raw ?? {};
  return {
    enabled:
      typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_NEON_WAVE_SETTINGS.enabled,
    speed:
      typeof parsed.speed === 'number' && Number.isFinite(parsed.speed)
        ? Math.max(260, Math.min(1000, parsed.speed))
        : DEFAULT_NEON_WAVE_SETTINGS.speed,
    waveWidth:
      typeof parsed.waveWidth === 'number' && Number.isFinite(parsed.waveWidth)
        ? Math.max(40, Math.min(160, parsed.waveWidth))
        : DEFAULT_NEON_WAVE_SETTINGS.waveWidth,
    glowIntensity:
      typeof parsed.glowIntensity === 'number' && Number.isFinite(parsed.glowIntensity)
        ? Math.max(0.5, Math.min(1.8, parsed.glowIntensity))
        : DEFAULT_NEON_WAVE_SETTINGS.glowIntensity,
    dragTrail:
      typeof parsed.dragTrail === 'boolean' ? parsed.dragTrail : DEFAULT_NEON_WAVE_SETTINGS.dragTrail,
    sound: typeof parsed.sound === 'boolean' ? parsed.sound : DEFAULT_NEON_WAVE_SETTINGS.sound,
    autoPulse:
      typeof parsed.autoPulse === 'boolean' ? parsed.autoPulse : DEFAULT_NEON_WAVE_SETTINGS.autoPulse,
  };
}

export function loadNeonWaveSettings(): NeonWaveSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_NEON_WAVE_SETTINGS };
    }
    const raw = window.localStorage.getItem(NEON_WAVE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_NEON_WAVE_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<NeonWaveSettings>;
    return clampNeonWaveSettings(parsed);
  } catch {
    return { ...DEFAULT_NEON_WAVE_SETTINGS };
  }
}

export function saveNeonWaveSettings(next: NeonWaveSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(NEON_WAVE_STORAGE_KEY, JSON.stringify(clampNeonWaveSettings(next)));
  } catch {
    // Ignore storage quota errors
  }
}
