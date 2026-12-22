import { ACCEPTED_AUDIO } from './constants';

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${rest.toString().padStart(2, '0')}`;
}

export function formatTranspose(semitones: number): string {
  if (!semitones) return '原调';
  return `${semitones > 0 ? '+' : ''}${semitones} 半音`;
}

export function formatPercent(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return '0%';
  return `${value.toFixed(digits)}%`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(date);
}

export function titleFromFileName(name: string): string {
  const withoutExtension = name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  return (withoutExtension || '未命名乐谱').slice(0, 60);
}

export function safeDownloadName(title: string): string {
  const forbidden = '\\/:*?"<>|';
  const cleaned = [...title]
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127 && !forbidden.includes(character);
    })
    .join('')
    .replace(/[. ]+$/g, '')
    .trim();
  return cleaned || '星弦乐谱';
}

export function fileNameExtension(name: string): string {
  const match = /\.([^.]+)$/.exec(name.trim().toLowerCase());
  return match ? match[1] : '';
}

/**
 * decodeAudioData is the ultimate authority on what a browser can decode.
 * This extension/MIME check only rejects files that are clearly not audio
 * before we spend memory reading them.
 */
export function isProbablySupportedAudio(file: File): boolean {
  const extension = fileNameExtension(file.name);
  const allowedExtensions = new Set(
    ACCEPTED_AUDIO.split(',')
      .filter((entry) => entry.startsWith('.'))
      .map((entry) => entry.slice(1)),
  );
  if (allowedExtensions.has(extension)) return true;
  if (file.type.startsWith('audio/')) return true;
  return ['video/mp4', 'video/webm', 'video/quicktime'].includes(file.type);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return '发生了未知错误，请重试。';
}
