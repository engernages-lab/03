import { describe, expect, it } from 'vitest';
import {
  encryptedMusicLabel,
  fileNameExtension,
  formatDuration,
  formatFileSize,
  formatPercent,
  formatTranspose,
  isProbablySupportedAudio,
  safeDownloadName,
  titleFromFileName,
} from './format';

describe('format helpers', () => {
  it('formats durations and transposition values', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65.4)).toBe('1:05');
    expect(formatDuration(600)).toBe('10:00');
    expect(formatTranspose(0)).toBe('原调');
    expect(formatTranspose(2)).toBe('+2 半音');
    expect(formatTranspose(-3)).toBe('-3 半音');
    expect(formatPercent(97.716)).toBe('98%');
  });

  it('formats file sizes and names', () => {
    expect(formatFileSize(1024)).toBe('1 KB');
    expect(formatFileSize(41 * 1024)).toBe('41 KB');
    expect(formatFileSize(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });

  it('derives a readable title from a filename', () => {
    expect(titleFromFileName('Flower_Dance.mp3')).toBe('Flower Dance');
    expect(titleFromFileName('晴天.m4a')).toBe('晴天');
    expect(titleFromFileName('.mp3')).toBe('未命名乐谱');
  });

  it('cleans characters that are invalid in download names', () => {
    expect(safeDownloadName('A/B:C*D?"E"<F>G|H')).toBe('ABCDEFGH');
    expect(safeDownloadName('   ')).toBe('星弦乐谱');
  });

  it('recognises common audio extensions and MIME types', () => {
    const wav = new File(['x'], 'song.WAV', { type: '' });
    const mp3 = new File(['x'], 'song', { type: 'audio/mpeg' });
    const mp4 = new File(['x'], 'clip.mp4', { type: 'video/mp4' });
    const text = new File(['x'], 'notes.txt', { type: 'text/plain' });
    expect(isProbablySupportedAudio(wav)).toBe(true);
    expect(isProbablySupportedAudio(mp3)).toBe(true);
    expect(isProbablySupportedAudio(mp4)).toBe(true);
    expect(isProbablySupportedAudio(text)).toBe(false);
    expect(fileNameExtension('Song.MP3')).toBe('mp3');
    expect(fileNameExtension('noext')).toBe('');
  });

  it('identifies encrypted music-app caches without pretending they are audio', () => {
    expect(encryptedMusicLabel('晚风.ncm')).toContain('网易云音乐');
    expect(encryptedMusicLabel('晴天.qmc0')).toContain('QQ音乐');
    expect(encryptedMusicLabel('晴天.QMCFLAC')).toContain('QQ音乐');
    expect(encryptedMusicLabel('晴天.mflac')).toContain('QQ音乐');
    expect(encryptedMusicLabel('晴天.mgg1')).toContain('QQ音乐');
    expect(encryptedMusicLabel('晴天.mp3')).toBeNull();
    expect(encryptedMusicLabel('晴天.flac')).toBeNull();
    expect(encryptedMusicLabel('ncm')).toBeNull();
  });
});
