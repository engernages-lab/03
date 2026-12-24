import { describe, expect, it } from 'vitest';
import {
  AUDIO_PROFILES,
  DEFAULT_AUDIO_SETTINGS,
  PROFILE_IDS,
  normalizeAudioSettings,
} from './audioProfiles';

describe('R6 audio profiles and settings', () => {
  it('exposes the 13 real Sky melodic instruments', () => {
    expect(PROFILE_IDS).toEqual([
      'piano',
      'harp',
      'guitar',
      'kalimba',
      'flute',
      'ocarina',
      'xylophone',
      'pipa',
      'ukulele',
      'winter-piano',
      'trumpet',
      'horn',
      'contrabass',
    ]);
    expect(PROFILE_IDS.map((id) => AUDIO_PROFILES[id].label)).toEqual([
      '光遇钢琴',
      '光遇竖琴',
      '光遇吉他',
      '光遇卡林巴',
      '光遇长笛',
      '光遇陶笛',
      '光遇木琴',
      '光遇琵琶',
      '光遇尤克里里',
      '光遇冬钢琴',
      '光遇小号',
      '光遇号角',
      '光遇低音提琴',
    ]);
    expect(new Set(PROFILE_IDS.map((id) => AUDIO_PROFILES[id].label)).size).toBe(13);
    for (const id of PROFILE_IDS) {
      expect(AUDIO_PROFILES[id].id).toBe(id);
      expect(AUDIO_PROFILES[id].label.length).toBeGreaterThan(0);
      expect(AUDIO_PROFILES[id].partials.length).toBeGreaterThan(1);
      expect(AUDIO_PROFILES[id].ringSeconds).toBeGreaterThan(0);
      expect(Number.isFinite(AUDIO_PROFILES[id].synthOctave)).toBe(true);
    }
    expect(DEFAULT_AUDIO_SETTINGS.profile).toBe('piano');
  });

  it('clamps unsafe persisted or UI values and migrates legacy profile ids', () => {
    const settings = normalizeAudioSettings({
      profile: 'harp',
      volume: 5,
      reverb: 99,
      speed: 99,
      sustain: true,
    });
    expect(settings.profile).toBe('harp');
    expect(settings.volume).toBe(1);
    expect(settings.reverb).toBe(0.4);
    expect(settings.speed).toBe(2);
    expect(settings.sustain).toBe(true);
    expect(normalizeAudioSettings(undefined)).toEqual(DEFAULT_AUDIO_SETTINGS);
    // Older saved settings used synthetic ids (sky/classic/bell/handpan);
    // fall back to the real piano sample until the user picks again.
    expect(normalizeAudioSettings({ profile: 'sky' as never }).profile).toBe('piano');
    expect(normalizeAudioSettings({ profile: 'bell' as never }).profile).toBe('piano');
  });
});
