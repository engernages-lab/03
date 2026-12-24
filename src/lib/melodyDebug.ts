// 临时诊断：主旋律识别链路调试日志（只读，不落盘、不改用户数据）。
// 在浏览器 dev 控制台输出识别与主旋律筛选的中间结果，供定位「漏旋律/混伴奏/音高错」。
// 用法：打开浏览器 F12 Console，上传音频后按 MA_INFO / MA_RAW / MA_MELODY / MA_SEL 前缀过滤。

import type { RawNote } from './types';

export const MELODY_DEBUG = { enabled: true, maxNotesLogged: 24 };

function fmtPitch(pitch: number): string {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const mid = Math.round(pitch);
  return `${names[((mid % 12) + 12) % 12]}${Math.floor(mid / 12) - 1}`;
}

function log(tag: string, ...args: unknown[]): void {
  if (typeof console !== 'undefined') console.log(`[${tag}]`, ...args);
}

/** 识别结果：输出 rawNote 总数、音域、幅度分布、前 N 个音符。 */
export function debugTranscription(rawNotes: RawNote[]): void {
  if (!MELODY_DEBUG.enabled) return;
  log('MA_INFO', `识别到 ${rawNotes.length} 个音符（rawNote）`);
  if (!rawNotes.length) return;
  const pitches = rawNotes.map((n) => Math.round(n.pitchMidi));
  const amps = rawNotes.map((n) => n.amplitude || 0);
  const minP = Math.min(...pitches);
  const maxP = Math.max(...pitches);
  const minA = Math.min(...amps);
  const maxA = Math.max(...amps);
  const avgA = amps.reduce((s, v) => s + v, 0) / amps.length;
  log('MA_INFO', `音域 ${minP}(${fmtPitch(minP)}) ~ ${maxP}(${fmtPitch(maxP)})，幅度 ${minA.toFixed(2)}~${maxA.toFixed(2)} 均值 ${avgA.toFixed(2)}`);
  log('MA_INFO', '前若干音符（时间ms | 音高 | 时值 | 幅度）:');
  rawNotes
    .slice()
    .sort((a, b) => a.startTimeSeconds - b.startTimeSeconds)
    .slice(0, MELODY_DEBUG.maxNotesLogged)
    .forEach((n) => {
      log('MA_RAW', `${Math.round(n.startTimeSeconds * 1000)}ms`, fmtPitch(n.pitchMidi), n.durationSeconds.toFixed(2), (n.amplitude || 0).toFixed(2));
    });
}

/** 主旋律筛选结果：输出筛选前/后音符数、选中音符列表。 */
export function debugMelodySelection(rawNotes: RawNote[], selectedIndices: number[]): void {
  if (!MELODY_DEBUG.enabled) return;
  const selected = selectedIndices.map((i) => rawNotes[i]);
  log('MA_MELODY', `主旋律筛选：${rawNotes.length} → ${selected.length} 个音符`);
  log('MA_MELODY', '选中的主旋律音符（时间ms | 音高 | 时值 | 幅度）:');
  selected
    .slice()
    .sort((a, b) => a.startTimeSeconds - b.startTimeSeconds)
    .forEach((n) => {
      log('MA_SEL', `${Math.round(n.startTimeSeconds * 1000)}ms`, fmtPitch(n.pitchMidi), n.durationSeconds.toFixed(2), (n.amplitude || 0).toFixed(2));
    });
}