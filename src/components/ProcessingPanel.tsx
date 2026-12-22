import { Check, Cpu, LoaderCircle, Lock, Sparkles } from 'lucide-react';
import { formatFileSize } from '../lib/format';
import type { ProcessingState } from '../lib/types';

const STAGES = [
  { title: '解码音频', detail: '读取文件并转成 22.05 kHz 单声道' },
  { title: 'AI 听音辨谱', detail: 'Basic Pitch 逐帧识别音高与起音' },
  { title: '适配光遇 15 键', detail: '自动移调、折叠八度、吸附半音' },
  { title: '生成双谱面', detail: '整理键位谱、数字谱与导出数据' },
];

export function ProcessingPanel({ state }: { state: ProcessingState }) {
  const percent = Math.max(0, Math.min(100, state.percent));

  return (
    <div className="card processing-card" aria-live="polite">
      <div className="processing-hero">
        <div className="processing-orb" aria-hidden="true">
          <span className="processing-ring" />
          <Sparkles size={26} />
        </div>
        <div>
          <span className="step-kicker">02 · AI 正在工作</span>
          <h2>正在听这段旋律，马上成谱</h2>
          <p className="processing-file">
            <span>{state.title}</span>
            <i />
            {formatFileSize(state.fileSize)}
          </p>
        </div>
        <span className="processing-percent">{percent}%</span>
      </div>

      <div
        className="progress-track"
        role="progressbar"
        aria-label="扒谱进度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div className="progress-fill" style={{ width: `${percent}%` }} />
      </div>

      <ol className="stage-list">
        {STAGES.map((stage, index) => {
          const done = index < state.stage || percent >= 100;
          const active = index === state.stage && !done;
          return (
            <li key={stage.title} className={`stage-item ${done ? 'is-done' : ''} ${active ? 'is-active' : ''}`}>
              <span className="stage-marker">
                {done ? (
                  <Check size={16} aria-hidden="true" />
                ) : active ? (
                  <LoaderCircle size={16} className="spin" aria-hidden="true" />
                ) : (
                  String(index + 1).padStart(2, '0')
                )}
              </span>
              <div>
                <strong>{stage.title}</strong>
                <span>{stage.detail}</span>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="processing-tips">
        <span>
          <Lock size={14} aria-hidden="true" />
          音频不离开浏览器，识别由本机 TensorFlow.js 模型完成
        </span>
        <span>
          <Cpu size={14} aria-hidden="true" />
          首次运行会加载约 2 MB 模型，长音频需要多等一会儿
        </span>
      </div>
    </div>
  );
}
