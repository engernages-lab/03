import { Check, Music2, Play, Sparkles, Upload } from 'lucide-react';
import { KEY_LABELS } from '../lib/constants';

type HeroProps = {
  onDemo: () => void;
  demoBusy: boolean;
  demoDisabled?: boolean;
};

const LIT_KEYS = new Set([0, 2, 4, 7, 8, 10, 12, 14]);
const WAVE_BARS = [32, 54, 40, 74, 58, 88, 46, 66, 92, 50, 72, 44, 60, 82, 38, 68, 52, 78, 48, 64];

export function Hero({ onDemo, demoBusy, demoDisabled = false }: HeroProps) {
  return (
    <section className="hero container">
      <div className="hero-copy">
        <span className="eyebrow">
          <Sparkles size={15} aria-hidden="true" />
          AI 听音辨谱 · 光遇 15 键
        </span>
        <h1>
          把喜欢的旋律，
          <br />
          变成指尖的<span className="gradient-text">星光</span>。
        </h1>
        <p className="hero-lede">
          上传一段音频，AI 自动听音、适配光遇 15 键，生成可试听、可调整、能直接导入
          SkyStudio 的键位谱与数字谱。
        </p>
        <div className="hero-actions">
          <a className="btn btn-primary btn-large" href="#studio">
            <Upload size={18} aria-hidden="true" />
            上传音频开始扒谱
          </a>
          <button className="btn btn-ghost btn-large" type="button" onClick={onDemo} disabled={demoBusy || demoDisabled}>
            {demoBusy ? <span className="spinner spinner-small" aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
            {demoBusy ? '示例曲加载中…' : '用示例曲试一下'}
          </button>
        </div>
        <ul className="hero-facts" aria-label="工具特点">
          <li>
            <Check size={14} aria-hidden="true" />
            MP3 / WAV / M4A 等格式
          </li>
          <li>
            <Check size={14} aria-hidden="true" />
            本地 AI，音频不上传
          </li>
          <li>
            <Check size={14} aria-hidden="true" />
            一键导出 SkyStudio .txt
          </li>
        </ul>
      </div>

      <div className="hero-art" aria-hidden="true">
        <div className="orb orb-one" />
        <div className="orb orb-two" />
        <div className="hero-keyboard">
          <div className="hero-kb-top">
            <span className="window-dots">
              <i />
              <i />
              <i />
            </span>
            <span className="hero-kb-title">
              <Music2 size={14} />
              AI 正在听这段旋律
            </span>
            <span className="live-pill">
              <span className="live-dot" />
              LIVE
            </span>
          </div>

          <div className="hero-keys">
            {KEY_LABELS.map((label, key) => (
              <span key={key} className={`hero-key hero-key-row-${Math.floor(key / 5)} ${LIT_KEYS.has(key) ? 'is-lit' : ''}`}>
                {label}
              </span>
            ))}
          </div>

          <div className="hero-wave">
            {WAVE_BARS.map((height, index) => (
              <span key={index} style={{ height: `${height}%`, animationDelay: `${index * 55}ms` }} />
            ))}
          </div>

          <div className="hero-kb-foot">
            <span>
              <span className="status-dot" />
              正在生成键位谱
            </span>
            <span>15 键已适配</span>
          </div>
        </div>

        <div className="float-card float-card-notes">
          <span className="float-icon float-icon-pink">
            <Music2 size={17} />
          </span>
          <span>
            <strong>128</strong>
            <small>个音符</small>
          </span>
        </div>
        <div className="float-card float-card-keys">
          <span className="float-icon float-icon-violet">
            <Sparkles size={17} />
          </span>
          <span>
            <strong>15 键</strong>
            <small>自动适配</small>
          </span>
        </div>

        <span className="spark spark-one">✦</span>
        <span className="spark spark-two">✦</span>
        <span className="spark spark-three">✧</span>
      </div>
    </section>
  );
}
