import {
  CircleCheck,
  Clock3,
  Download,
  Grid3X3,
  HeartPulse,
  ImageDown,
  Info,
  ListMusic,
  LoaderCircle,
  Music2,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  TriangleAlert,
} from 'lucide-react';
import { ScoreCanvas } from './ScoreCanvas';
import { formatDuration, formatPercent, formatTranspose } from '../lib/format';
import { mappingParts, type ScoreGroups } from '../lib/scoreLayout';
import type { ScorePlayer } from '../hooks/useScorePlayer';
import type { ScoreRecord, ScoreSettings, ViewMode } from '../lib/types';

const POLY_OPTIONS: Array<{ value: number; label: string; hint: string }> = [
  { value: 1, label: '单音', hint: '只保留主旋律，最适合新手' },
  { value: 2, label: '2 音', hint: '保留少量双音与和声' },
  { value: 3, label: '3 音', hint: '推荐：兼顾和声与可弹性' },
  { value: 4, label: '4 音', hint: '更多和声，需要双手配合' },
  { value: 0, label: '不限', hint: '保留所有识别到的复音，可能超出可弹范围' },
];

type ResultWorkspaceProps = {
  score: ScoreRecord;
  groups: ScoreGroups;
  mode: ViewMode;
  player: ScorePlayer;
  adapting: boolean;
  exporting: 'txt' | 'png' | null;
  onModeChange: (mode: ViewMode) => void;
  onTitleChange: (title: string) => void;
  onAuthorChange: (author: string) => void;
  onSettingsChange: (settings: ScoreSettings) => void;
  onReset: () => void;
  onExportTxt: () => void;
  onExportPng: () => void;
};

export function ResultWorkspace({
  score,
  groups,
  mode,
  player,
  adapting,
  exporting,
  onModeChange,
  onTitleChange,
  onAuthorChange,
  onSettingsChange,
  onReset,
  onExportTxt,
  onExportPng,
}: ResultWorkspaceProps) {
  const parts = mappingParts(score.info);
  const sourceTotal = Math.max(1, score.info.src || score.rawCount);
  const snappedRate = (score.info.stat.snapped ?? 0) / sourceTotal;
  const droppedRate = (score.info.stat.dropped ?? 0) / sourceTotal;
  const warningMessages: string[] = [];
  if (snappedRate > 0.15) {
    warningMessages.push(
      `半音吸附比例约 ${formatPercent(snappedRate * 100)}，原曲可能含较多黑键或复杂和声。建议试听后考虑打开「单音」模式。`,
    );
  }
  if (droppedRate > 0.12) {
    warningMessages.push(
      `有 ${formatPercent(droppedRate * 100)} 的音符因复音上限没有写入谱面。可以调高复音上限重新适配，或保留主旋律版本。`,
    );
  }

  const stats = [
    {
      icon: Music2,
      label: '成谱音符',
      value: String(score.notes.length),
      sub: `AI 原始识别 ${score.rawCount} 个`,
      tone: 'pink',
    },
    {
      icon: Clock3,
      label: '谱面时长',
      value: formatDuration(score.durationMs / 1000),
      sub: '按原始音频时长',
      tone: 'violet',
    },
    {
      icon: SlidersHorizontal,
      label: '自动适配',
      value: formatTranspose(score.info.transpose),
      sub: '光遇 15 键 · C 大调白键',
      tone: 'mint',
    },
    {
      icon: HeartPulse,
      label: '旋律可弹性',
      value: formatPercent(score.info.playability),
      sub: `主旋律保留 ${score.info.melody.kept}/${score.info.melody.total}`,
      tone: 'amber',
    },
  ];

  const disabledControls = adapting;

  return (
    <div className="card result-card">
      <div className="result-head">
        <div className="result-title-block">
          <span className="step-kicker">02 · 乐谱已生成</span>
          <label className="sr-only" htmlFor="score-title">
            曲名
          </label>
          <input
            id="score-title"
            className="title-input"
            value={score.title}
            maxLength={60}
            onChange={(event) => onTitleChange(event.target.value)}
            placeholder="给这份乐谱起个名字"
            spellCheck={false}
          />
          <div className="author-row">
            <label className="sr-only" htmlFor="score-author">
              作者或来源
            </label>
            <input
              id="score-author"
              className="author-input"
              value={score.author}
              maxLength={40}
              onChange={(event) => onAuthorChange(event.target.value)}
              placeholder="添加作者 / 来源（可选）"
              spellCheck={false}
            />
            <span className="saved-badge">
              <CircleCheck size={14} aria-hidden="true" />
              已存入我的乐谱
            </span>
          </div>
        </div>
        <button className="btn btn-ghost btn-small" type="button" onClick={onReset}>
          <RotateCcw size={15} aria-hidden="true" />
          换个音频
        </button>
      </div>

      <div className="stats-grid">
        {stats.map(({ icon: Icon, label, value, sub, tone }) => (
          <div className={`stat-tile stat-${tone}`} key={label}>
            <span className="stat-icon">
              <Icon size={18} aria-hidden="true" />
            </span>
            <div className="stat-copy">
              <span className="stat-label">{label}</span>
              <strong className="stat-value">{value}</strong>
              <span className="stat-sub">{sub}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="mapping-row">
        <span className="mapping-label">15 键适配明细</span>
        <div className="mapping-chips">
          {parts.map((part) => (
            <span className={`mapping-chip tone-${part.tone}`} key={part.key} title={part.description}>
              <i aria-hidden="true" />
              {part.label}
              <b>{part.count}</b>
            </span>
          ))}
        </div>
        <details className="mapping-help">
          <summary>这些数字是什么意思？</summary>
          <div className="mapping-help-body">
            {parts.map((part) => (
              <p key={part.key}>
                <strong>{part.label}</strong>
                {part.description}
              </p>
            ))}
            <p>
              <strong>旋律可弹性</strong>
              移调后，主旋律中不需要半音吸附的音符占比，越高越接近原曲。
            </p>
          </div>
        </details>
      </div>

      {warningMessages.length > 0 ? (
        <div className="alert alert-warning" role="status">
          <TriangleAlert size={18} aria-hidden="true" />
          <div className="alert-body">
            {warningMessages.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </div>
        </div>
      ) : (
        <p className="quality-hint">
          <Info size={14} aria-hidden="true" />
          AI 扒谱可能包含错音或泛音。建议先试听，再用下方的复音上限微调；导出的 .txt 保留精确毫秒时间。
        </p>
      )}

      <div className="score-toolbar">
        <div className="segmented view-toggle" role="group" aria-label="谱面视图">
          <button
            type="button"
            className={mode === 'grid' ? 'is-active' : ''}
            aria-pressed={mode === 'grid'}
            onClick={() => onModeChange('grid')}
          >
            <Grid3X3 size={16} aria-hidden="true" />
            键位谱
          </button>
          <button
            type="button"
            className={mode === 'numbers' ? 'is-active' : ''}
            aria-pressed={mode === 'numbers'}
            onClick={() => onModeChange('numbers')}
          >
            <ListMusic size={16} aria-hidden="true" />
            数字谱
          </button>
        </div>

        <div className="toolbar-actions">
          <button
            type="button"
            className={`btn btn-play ${player.playing ? 'is-playing' : ''}`}
            onClick={player.toggle}
            disabled={adapting || !score.notes.length}
          >
            {player.playing ? <Square size={15} fill="currentColor" aria-hidden="true" /> : <Play size={16} fill="currentColor" aria-hidden="true" />}
            {player.playing ? '停止试听' : '试听乐谱'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onExportTxt}
            disabled={!!exporting || adapting}
            title="下载兼容 SkyStudio 的光遇琴谱 .txt，可导入 SkyStudio 或自动弹琴工具"
          >
            {exporting === 'txt' ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
            {exporting === 'txt' ? '正在打包…' : 'SkyStudio .txt'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onExportPng}
            disabled={!!exporting || adapting}
            title="把当前视图导出为高清 PNG 长图"
          >
            {exporting === 'png' ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <ImageDown size={16} aria-hidden="true" />}
            {exporting === 'png' ? '正在绘制…' : '谱图 PNG'}
          </button>
        </div>
      </div>

      <div className="settings-bar">
        <div className="setting-group">
          <span className="setting-label">复音上限</span>
          <div className="segmented poly-select" role="group" aria-label="复音上限">
            {POLY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                title={option.hint}
                aria-pressed={score.settings.maxPoly === option.value}
                className={score.settings.maxPoly === option.value ? 'is-active' : ''}
                disabled={disabledControls}
                onClick={() => {
                  if (score.settings.maxPoly !== option.value) {
                    onSettingsChange({ ...score.settings, maxPoly: option.value });
                  }
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
          <span className="setting-hint">同时最多按下几个键</span>
        </div>

        <div className="setting-group setting-group-transpose">
          <span className="setting-label">自动移调</span>
          <button
            type="button"
            role="switch"
            aria-checked={score.settings.autoTranspose}
            aria-label="自动移调"
            className={`switch ${score.settings.autoTranspose ? 'is-on' : ''}`}
            disabled={disabledControls}
            onClick={() => onSettingsChange({ ...score.settings, autoTranspose: !score.settings.autoTranspose })}
          >
            <span className="switch-knob" />
          </button>
          <span className="setting-hint">
            {score.settings.autoTranspose ? '寻找最贴近 15 键的调' : '保留原音高，越界音折叠或吸附'}
          </span>
        </div>

        {adapting && (
          <span className="adapting-status" role="status">
            <LoaderCircle size={15} className="spin" aria-hidden="true" />
            正在重新适配 15 键…
          </span>
        )}
      </div>

      {player.playing && (
        <div
          className="playback-progress"
          role="progressbar"
          aria-label="试听进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(player.progress * 100)}
        >
          <span style={{ width: `${Math.round(player.progress * 100)}%` }} />
        </div>
      )}

      <div className="score-shell">
        <ScoreCanvas
          score={score}
          groups={groups}
          mode={mode}
          activeColumn={player.activeColumn}
          following={player.playing}
        />
        {adapting && (
          <div className="score-overlay" aria-hidden="true">
            <LoaderCircle size={26} className="spin" />
            <span>重新适配中</span>
          </div>
        )}
      </div>

      <p className="score-caption">
        {mode === 'grid'
          ? '键位谱：每个 5×3 小键盘代表一个时间点，亮起的格子同时按下。长段停顿用「休」列分隔，精确时间以导出的 SkyStudio 文件为准。'
          : '数字谱：1–7 对应 do–si，撇号表示高八度（如 1′），双撇号为最高音 1″；同一列多个数字表示和弦，0 表示休止。'}
      </p>
    </div>
  );
}
