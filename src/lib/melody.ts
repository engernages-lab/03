// V2.0.2 主旋律候选选择（纯函数，浏览器可跑，不改 Basic Pitch 与 15 键适配黑盒）。
//
// 目标：从多声部 RawNote 中选出「最可能属于主旋律」的音符，排除伴奏和弦/低音/泛音。
// 约束（任务 C1）：
//   - 不按音高高低判断主旋律（主旋律可能处于低音区，也可含跳进/休止/长音/弱音）；
//   - 不破坏原始 RawNote——只给出 selectedIndices，可在后续重新适配时恢复；
//   - 宁可漏检低频伴奏，也不要求删光一切非旋律音（Recall 由评估约束，见 kwargs）。
//
// 算法：显著性 DP（salience + 时间连续性 + 轻微跳进惩罚）。
//   - salience：amplitude * sqrt(duration)（与生产 MAX_RAW_NOTES 优先级同构，测试证明旋律音更长更响更显著）；
//   - 时间连续性：间隙越大继承分越低（允许休止，但长休止不会“奖励”跳段）；
//   - 跳进惩罚：按半音差计，轻微（旋律允许大跳）；
//   - 同一时刻窗口（minIntervalMs）只允许一个旋律音，避免同拍和弦音全部入选。
//
// 本模块不声明任何绝对准确性——有效性必须由真实标注集（D13–D16）评估后确认。

import type { RawNote } from './types';

export type MelodyAlgorithm = 'salience-dp-1';

export type MelodyParams = {
  /** 同一时间窗口（ms）内最多一个旋律音，用于排除同拍和弦/复音叠置 */
  minIntervalMs: number;
  /** 时间连续性衰减窗口（ms）：间隙越大，前驱音的影响力越低 */
  contTauMs: number;
  /** 每半音的跳进成本（绝对音高差） */
  jumpCostPerSemitone: number;
  /** 跳进成本上限（半音差再大也不超过此值） */
  maxJumpCost: number;
  /** 前向回看的最大时间间隙（ms），超过视为休止/新段起点 */
  maxGapMs: number;
  /**
   * 跨音区惩罚阈值（半音）：跳进超过此音程时额外惩罚，
   * 用于抑制跳到伴奏低音/高八度泛音（主旋律音区聚类）。
   * 0 = 禁用音区聚类（退回纯 salience DP）。
   */
  registerJumpSemitones: number;
  /** 跨音区时的额外成本（叠加在跳进成本之上） */
  registerJumpExtraCost: number;
};

export const MELODY_DEFAULTS: MelodyParams = {
  minIntervalMs: 90,
  contTauMs: 350,
  jumpCostPerSemitone: 0.08,
  maxJumpCost: 1.5,
  maxGapMs: 4000,
  registerJumpSemitones: 12,
  registerJumpExtraCost: 1.2,
};

export type MelodySelection = {
  algorithm: MelodyAlgorithm;
  params: MelodyParams;
  /** 命中 RawNote 的索引（相对入参原数组，按时间排序后回溯） */
  selectedIndices: number[];
  /** 终点分数（调试/评估用） */
  score: number;
};

/** 显著性：主旋律音通常更长、更响。与生产排序启发一致。 */
export function melodySalience(note: RawNote): number {
  const amplitude = Number.isFinite(note.amplitude) ? Math.max(0, note.amplitude) : 0;
  const duration = Number.isFinite(note.durationSeconds)
    ? Math.max(0.02, note.durationSeconds)
    : 0.1;
  return amplitude * Math.sqrt(duration);
}

/**
 * 显著性 + 连续性 DP 选主旋律候选。
 * 先按时间间隙（> maxGapMs 视为休止/段界）切分成多个连续段，逐段 DP，
 * 再合并各段的回溯路径——长休止后的后段旋律不会被丢弃。
 * 复杂度：每段 O(段长²)，对 MAX_RAW_NOTES=6000 上限友好。
 */
export function selectMelody(
  notes: RawNote[],
  params: MelodyParams = MELODY_DEFAULTS,
): MelodySelection {
  if (!notes.length) {
    return { algorithm: 'salience-dp-1', params, selectedIndices: [], score: 0 };
  }

  const order = notes
    .map((note, index) => ({ note, index }))
    .sort(
      (a, b) =>
        a.note.startTimeSeconds - b.note.startTimeSeconds || a.index - b.index,
    );

  // 1) 按间隙切段：相邻 onset 差 > maxGapMs 则新开一段
  const runs: Array<Array<{ note: RawNote; index: number }>> = [];
  let current: Array<{ note: RawNote; index: number }> = [];
  for (let i = 0; i < order.length; i += 1) {
    if (current.length > 0) {
      const gapMs = (order[i].note.startTimeSeconds - current[current.length - 1].note.startTimeSeconds) * 1000;
      if (gapMs > params.maxGapMs) {
        runs.push(current);
        current = [];
      }
    }
    current.push(order[i]);
  }
  if (current.length) runs.push(current);

  // 2) 每段内部 DP
  const selectedIndices: number[] = [];
  let totalScore = 0;
  for (const run of runs) {
    const n = run.length;
    const best = new Array<number>(n).fill(-Infinity);
    const prev = new Array<number>(n).fill(-1);

    for (let k = 0; k < n; k += 1) {
      const note = run[k].note;
      const sal = melodySalience(note);
      let score = sal; // 允许从这里开始一段新旋律（任意起点）
      let from = -1;
      for (let j = k - 1; j >= 0; j -= 1) {
        const prevNote = run[j].note;
        const gapMs = (note.startTimeSeconds - prevNote.startTimeSeconds) * 1000;
        if (gapMs < params.minIntervalMs) continue; // 同一击键窗口：不允许两个旋律音
        if (!Number.isFinite(best[j])) continue;

        // 加性评分：前驱总分 + 本音显著性 + 连续性奖励 - 跳进成本。
        // 连续性奖励随间隙线性衰减（gap≈0 时 +1，gap>=contTau 时 +0），
        // 保证连续旋律路径分数随长度累积，不会被「单音重启」压过。
        // 跳进成本有上限（maxJumpCost），旋律允许大跳进，不被过度惩罚。
        // 音区聚类：跨音区（>registerJumpSemitones）额外惩罚，抑制跳到伴奏/泛音。
        const continuityBonus = Math.max(0, 1 - gapMs / params.contTauMs);
        const pitchJump = Math.abs(note.pitchMidi - prevNote.pitchMidi);
        let jumpCost = Math.min(params.maxJumpCost, pitchJump * params.jumpCostPerSemitone);
        if (params.registerJumpSemitones > 0 && pitchJump > params.registerJumpSemitones) {
          jumpCost += params.registerJumpExtraCost;
        }
        const candidate = best[j] + sal + continuityBonus - jumpCost;
        if (candidate > score) {
          score = candidate;
          from = j;
        }
      }
      best[k] = score;
      prev[k] = from;
    }

    let end = 0;
    for (let k = 1; k < n; k += 1) {
      if (best[k] > best[end]) end = k;
    }
    totalScore += best[end];
    let cursor = end;
    while (cursor !== -1) {
      selectedIndices.push(run[cursor].index);
      cursor = prev[cursor];
    }
  }

  selectedIndices.sort((a, b) => a - b);
  return {
    algorithm: 'salience-dp-1',
    params,
    selectedIndices,
    score: totalScore,
  };
}