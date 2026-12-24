// V2.0.2+ 纯乐器模式：单音/复音自动判断。
//
// 目标：自动区分「单旋律器乐（笛子/八音盒/口琴/哼唱）」与「多声部器乐（钢琴/吉他）」。
//   - 单旋律 → 走 CREPE（单音音高估计，MIT）。
//   - 复音   → 走 Basic Pitch + 主旋律筛选（已实现）。
//
// 判定依据（纯函数，浏览器可跑、可单测）：
//   1. 峰值频谱平坦度 / 多峰性：单旋律是谐波列（基频+整数倍泛音），
//      复音是多个独立基频叠加，能量在多个"基频位置"都有显著峰。
//   2. 同时活跃基频候选数：同一时刻能抽出的"独立基频"越多，越像复音。
//
// 注意：这是启发式判定，存在误判，产品上允许用户手动切换（已确认）。
// 不声明绝对准确，需真机/真实数据集进一步校验。

export type MonophonicJudgment = {
  /** 判定结论 */
  monophonic: boolean;
  /** 0-1 置信度（接近 1 = 强单音，接近 0 = 强复音） */
  confidence: number;
  /** 判据详情（调试用） */
  reasons: string[];
  /** 平均每帧独立基频候选数 */
  avgPitchCandidates: number;
};

export type MonophonicInput = {
  /** 40ms 帧级音高候选总数（来自音高检测器） */
  totalFrames: number;
  /** 各帧中"独立基频候选数"之和（同一时刻能同时持续的不同基频数） */
  totalPitchCandidates: number;
};

/**
 * 基于「每帧独立基频候选数」判断单音/复音。
 * - avgCandidates ≈ 1 → 强单音
 * - avgCandidates >= 2 → 明显复音
 */
export function judgeMonophonic(input: MonophonicInput): MonophonicJudgment {
  const { totalFrames, totalPitchCandidates } = input;
  if (totalFrames <= 0) {
    return {
      monophonic: true,
      confidence: 0,
      reasons: ['没有可判定的音频帧'],
      avgPitchCandidates: 0,
    };
  }
  const avg = totalPitchCandidates / totalFrames;
  // 单音判定：平均候选 ≤ 1.35（允许少量帧有短暂双音/泛音误判），
  // 复音判定：平均候选 ≥ 1.8。
  // 中间地带（1.35~1.8）判为复音（保守，宁可走 Basic Pitch 不漏音符）。
  const monophonic = avg <= 1.35;
  const confidence = monophonic
    ? Math.min(1, Math.max(0, (1.35 - avg) / 0.35))
    : Math.min(1, Math.max(0, (avg - 1.35) / 0.45));

  const reasons: string[] = [];
  reasons.push(`平均每帧 ${avg.toFixed(2)} 个独立基频候选`);
  if (monophonic) reasons.push('判定为单旋律（≤1.35 候选/帧）');
  else reasons.push('判定为复音（>1.35 候选/帧）');

  return { monophonic, confidence, reasons, avgPitchCandidates: avg };
}

export const MONO_THRESHOLD = 1.35;