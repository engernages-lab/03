import { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  Download,
  Grid3X3,
  HeartPulse,
  ImageDown,
  Info,
  LayoutTemplate,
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
import { getScorePageCount, NUMBER_COLUMNS_PER_MEASURE } from '../lib/canvas';
import {
  DEFAULT_LAYOUTS,
  GRID_COLUMN_OPTIONS,
  GRID_ROW_OPTIONS,
  NUMBER_COLUMN_OPTIONS,
  NUMBER_ROW_OPTIONS,
} from '../lib/constants';
import { formatDuration, formatPercent, formatTranspose } from '../lib/format';
import { AUDIO_PROFILES, PROFILE_IDS, type InstrumentProfileId } from '../lib/audioProfiles';
import { detectKey, effectivePitchLevel } from '../lib/pitch';
import { mappingParts, type ScoreGroups } from '../lib/scoreLayout';
import type { ScorePlayer } from '../hooks/useScorePlayer';
import type {
  ModePageLayout,
  PageLayouts,
  ScorePaletteName,
  ScoreRecord,
  ScoreSettings,
  ViewMode,
} from '../lib/types';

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
  layouts: PageLayouts;
  palette: ScorePaletteName;
  player: ScorePlayer;
  adapting: boolean;
  exporting: 'txt' | 'png' | null;
  onModeChange: (mode: ViewMode) => void;
  onLayoutsChange: (layouts: PageLayouts) => void;
  onPaletteChange: (palette: ScorePaletteName) => void;
  onTitleChange: (title: string) => void;
  onAuthorChange: (author: string) => void;
  onSettingsChange: (settings: ScoreSettings) => void;
  onReset: () => void;
  onExportTxt: () => void;
  onExportPng: () => void;
};

function PageLayoutControl({
  label,
  value,
  options,
  onChange,
  suffix,
}: {
  label: string;
  value: number;
  options: readonly number[];
  onChange: (value: number) => void;
  suffix: string;
}) {
  return (
    <label className="layout-select">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(event) => onChange(Number(event.target.value))} aria-label={label}>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      <span>{suffix}</span>
    </label>
  );
}

export function ResultWorkspace({
  score,
  groups,
  mode,
  layouts,
  palette,
  player,
  adapting,
  exporting,
  onModeChange,
  onLayoutsChange,
  onPaletteChange,
  onTitleChange,
  onAuthorChange,
  onSettingsChange,
  onReset,
  onExportTxt,
  onExportPng,
}: ResultWorkspaceProps) {
  const parts = mappingParts(score.info);
  const sourceKey = useMemo(() => detectKey(score.rawNotes), [score.rawNotes]);
  const preserveKey = score.settings.preserveKey !== false;
  const melodyMode = score.settings.melodyMode ?? 'full';
  const currentPitchLevel = effectivePitchLevel(score.info.transpose, preserveKey);
  const activeProfileLabel = AUDIO_PROFILES[player.settings.profile].label;
  const engineLabel =
    player.engineLabel && player.engineLabel.startsWith(activeProfileLabel)
      ? player.engineLabel
      : `${activeProfileLabel} · 待试听`;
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

  const config = layouts[mode];
  // In the numbered sheet a column selector chooses measures per line (each
  // measure holds four time columns), while the grid view counts event columns
  // directly. `capacity` is always the number of time columns on one page, so
  // cursor-follow pagination works for both modes.
  const capacity = Math.max(
    1,
    mode === 'numbers'
      ? config.columns * NUMBER_COLUMNS_PER_MEASURE * config.rows
      : config.columns * config.rows,
  );
  const pageCount = useMemo(
    () => getScorePageCount(groups, mode, config),
    [config, groups, mode],
  );
  const [pageMemory, setPageMemory] = useState<{ scope: string; page: number }>(() => ({
    scope: `${score.id}:${mode}:${capacity}`,
    page: 0,
  }));
  // A new score / mode / page size starts at page 1 without an effect: the
  // remembered page only applies to the scope it was chosen in.
  const pageScope = `${score.id}:${mode}:${capacity}`;
  const manualPage = pageMemory.scope === pageScope ? pageMemory.page : 0;
  // While a cursor exists (playing, or stopped on the last note) the preview
  // follows it across pages. Manual page buttons clear the cursor first.
  const cursorPage =
    player.activeColumn !== null ? Math.floor(player.activeColumn / capacity) : null;
  const currentPage = Math.min(Math.max(cursorPage ?? manualPage, 0), pageCount - 1);

  const goToPage = (target: number) => {
    player.clearCursor();
    setPageMemory({
      scope: pageScope,
      page: Math.min(Math.max(target, 0), pageCount - 1),
    });
  };

  const updateConfig = (target: ViewMode, patch: Partial<ModePageLayout>) => {
    if (!player.playing) player.clearCursor();
    onLayoutsChange({
      ...layouts,
      [target]: { ...layouts[target], ...patch },
    });
  };

  const resetLayouts = () => {
    if (!player.playing) player.clearCursor();
    onLayoutsChange({
      grid: { ...DEFAULT_LAYOUTS.grid },
      numbers: { ...DEFAULT_LAYOUTS.numbers },
    });
  };

  const layoutsAreDefault =
    layouts.grid.columns === DEFAULT_LAYOUTS.grid.columns &&
    layouts.grid.rows === DEFAULT_LAYOUTS.grid.rows &&
    layouts.numbers.columns === DEFAULT_LAYOUTS.numbers.columns &&
    layouts.numbers.rows === DEFAULT_LAYOUTS.numbers.rows;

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
      sub: sourceKey
        ? `原调 ${sourceKey.label} · 定调 +${currentPitchLevel} 半音`
        : '光遇 15 键 · C 大调白键',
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
            title={
              pageCount > 1
                ? `按当前排版导出全部 ${pageCount} 页 PNG，自动打包为 ZIP`
                : '把当前谱面按排版导出为高清 PNG'
            }
          >
            {exporting === 'png' ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <ImageDown size={16} aria-hidden="true" />}
            {exporting === 'png'
              ? '正在导出…'
              : pageCount > 1
                ? '导出谱图 ZIP'
                : '导出谱图 PNG'}
          </button>
        </div>
      </div>

      <div className="audio-panel" aria-label="试听音色与效果">
        <div className="audio-panel-head">
          <span className="audio-panel-title">试听音色</span>
          <span className="audio-engine-label">
            {engineLabel}
          </span>
        </div>
        <div className="audio-controls">
          <label className="audio-field">
            <span>音色</span>
            <select
              value={player.settings.profile}
              aria-label="试听音色"
              onChange={(event) => {
                const profile = event.target.value as InstrumentProfileId;
                player.setSettings({ profile, reverb: AUDIO_PROFILES[profile].reverbDefault });
              }}
            >
              {PROFILE_IDS.map((id) => (
                <option key={id} value={id}>
                  {AUDIO_PROFILES[id].label}
                </option>
              ))}
            </select>
          </label>
          <label className="audio-field">
            <span>速度</span>
            <select
              value={player.settings.speed}
              aria-label="试听速度"
              onChange={(event) => player.setSettings({ speed: Number(event.target.value) })}
            >
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((speed) => (
                <option key={speed} value={speed}>
                  {speed}×
                </option>
              ))}
            </select>
          </label>
          <label className="audio-field audio-range">
            <span>音量 {Math.round(player.settings.volume * 100)}%</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={player.settings.volume}
              aria-label="试听音量"
              onChange={(event) => player.setSettings({ volume: Number(event.target.value) })}
            />
          </label>
          <label className="audio-field audio-range">
            <span>混响 {Math.round(player.settings.reverb * 100)}%</span>
            <input
              type="range"
              min={0}
              max={0.4}
              step={0.02}
              value={player.settings.reverb}
              aria-label="试听混响"
              onChange={(event) => player.setSettings({ reverb: Number(event.target.value) })}
            />
          </label>
          <label className="audio-check">
            <input
              type="checkbox"
              checked={player.settings.sustain}
              onChange={(event) => player.setSettings({ sustain: event.target.checked })}
            />
            延音
          </label>
        </div>
        <p className="audio-hint">音色与效果只作用于试听，不会改动谱面与导出的 .txt / PNG。</p>
      </div>

      <div className="layout-bar">
        <div className="layout-title">
          <LayoutTemplate size={15} aria-hidden="true" />
          页面排版
        </div>
        <div className="layout-group">
          <span className="layout-mode layout-mode-grid">键位谱</span>
          <PageLayoutControl
            label="键位谱每页列数"
            value={layouts.grid.columns}
            options={GRID_COLUMN_OPTIONS}
            onChange={(columns) => updateConfig('grid', { columns })}
            suffix="列"
          />
          <span className="layout-times">×</span>
          <PageLayoutControl
            label="键位谱每页行数"
            value={layouts.grid.rows}
            options={GRID_ROW_OPTIONS}
            onChange={(rows) => updateConfig('grid', { rows })}
            suffix="行"
          />
        </div>
        <div className="layout-group">
          <span className="layout-mode layout-mode-numbers">数字谱</span>
          <PageLayoutControl
            label="数字谱每行小节数"
            value={layouts.numbers.columns}
            options={NUMBER_COLUMN_OPTIONS}
            onChange={(columns) => updateConfig('numbers', { columns })}
            suffix="小节"
          />
          <span className="layout-times">×</span>
          <PageLayoutControl
            label="数字谱每页行数"
            value={layouts.numbers.rows}
            options={NUMBER_ROW_OPTIONS}
            onChange={(rows) => updateConfig('numbers', { rows })}
            suffix="行"
          />
        </div>
        <div className="palette-picker" role="group" aria-label="谱面配色">
          <span className="palette-label">配色</span>
          <button
            type="button"
            className={`palette-option ${palette === 'pink' ? 'is-active' : ''}`}
            aria-pressed={palette === 'pink'}
            onClick={() => onPaletteChange('pink')}
          >
            <i className="palette-dot palette-dot-pink" aria-hidden="true" />
            粉色
          </button>
          <button
            type="button"
            className={`palette-option ${palette === 'blue' ? 'is-active' : ''}`}
            aria-pressed={palette === 'blue'}
            onClick={() => onPaletteChange('blue')}
          >
            <i className="palette-dot palette-dot-blue" aria-hidden="true" />
            蓝色
          </button>
        </div>

        <button
          type="button"
          className="layout-reset"
          onClick={resetLayouts}
          disabled={layoutsAreDefault}
          title="恢复推荐的 6×12 键位谱与 5×14 数字谱"
        >
          <RotateCcw size={13} aria-hidden="true" />
          恢复推荐
        </button>
        <span className="layout-hint">只影响预览与图片导出，不会重新识别</span>
      </div>

      <div className="settings-bar">
        <div className="setting-group">
          <span className="setting-label">识别模式</span>
          <div className="segmented melody-mode-select" role="group" aria-label="识别模式">
            <button
              type="button"
              title="只保留最可能属于主旋律的音符，尽量排除伴奏和弦与低音"
              aria-pressed={melodyMode === 'melody'}
              className={melodyMode === 'melody' ? 'is-active' : ''}
              disabled={disabledControls}
              onClick={() => {
                if (melodyMode !== 'melody') {
                  onSettingsChange({ ...score.settings, melodyMode: 'melody' });
                }
              }}
            >
              主旋律优先
            </button>
            <button
              type="button"
              title="保留模型检测到的全部音符（含伴奏），可手动编辑"
              aria-pressed={melodyMode !== 'melody'}
              className={melodyMode !== 'melody' ? 'is-active' : ''}
              disabled={disabledControls}
              onClick={() => {
                if (melodyMode !== 'full') {
                  onSettingsChange({ ...score.settings, melodyMode: 'full' });
                }
              }}
            >
              完整识别
            </button>
          </div>
          <span className="setting-hint">主旋律优先会排除伴奏，更贴近你想演奏的旋律</span>
        </div>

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

        <div className="setting-group setting-group-transpose">
          <span className="setting-label">还原原调音高</span>
          <button
            type="button"
            role="switch"
            aria-checked={preserveKey}
            aria-label="还原原调音高"
            className={`switch ${preserveKey ? 'is-on' : ''}`}
            disabled={disabledControls}
            onClick={() =>
              onSettingsChange({
                ...score.settings,
                preserveKey: !preserveKey,
              })
            }
          >
            <span className="switch-knob" />
          </button>
          <span className="setting-hint">
            {preserveKey
              ? `试听与导出按原调 +${currentPitchLevel} 半音声明`
              : '固定 C 调声明（pitchLevel 0）'}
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

      <div className="page-bar">
        <span className="page-summary">
          {mode === 'numbers'
            ? `每行 ${config.columns} 小节 × 每页 ${config.rows} 行 · 共 ${pageCount} 页`
            : `每页 ${config.columns} 列 × ${config.rows} 行 · 共 ${pageCount} 页`}
          {pageCount > 1 ? (
            <em>导出为多页 ZIP · 末页不足会自动留白</em>
          ) : (
            <em>不足一页会按版式留白</em>
          )}
        </span>
        <div className="page-nav" role="group" aria-label="谱面翻页">
          <button
            type="button"
            className="page-step"
            onClick={() => goToPage(currentPage - 1)}
            disabled={player.playing || currentPage === 0}
            aria-label="上一页"
            title={player.playing ? '试听时自动翻页，停止后可手动翻页' : '上一页'}
          >
            <ChevronLeft size={17} aria-hidden="true" />
          </button>
          <span className="page-indicator" aria-live="polite">
            第 <strong>{currentPage + 1}</strong> / {pageCount} 页
          </span>
          <button
            type="button"
            className="page-step"
            onClick={() => goToPage(currentPage + 1)}
            disabled={player.playing || currentPage >= pageCount - 1}
            aria-label="下一页"
            title={player.playing ? '试听时自动翻页，停止后可手动翻页' : '下一页'}
          >
            <ChevronRight size={17} aria-hidden="true" />
          </button>
        </div>
      </div>

      <p className="score-mobile-hint" aria-hidden="true">
        ← 左右滑动查看完整谱面，双指可缩放 →
      </p>

      <div className="score-shell">
        <ScoreCanvas
          score={score}
          groups={groups}
          mode={mode}
          config={config}
          page={currentPage}
          activeColumn={player.activeColumn}
          palette={palette}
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
          ? '键位谱：每个 5×3 小键盘代表一个时间点，亮起的格子同时按下；长段停顿用「休」列分隔。'
          : '数字谱：1–7 对应 do–si，数字上方圆点表示高八度（1 点 = 1′，2 点 = 1″）；同列上下排列为同时弹奏，0 表示休止。每 4 个时间列组成一个视觉小节（未做真实节拍检测）。'}
        {mode === 'numbers'
          ? `当前每行 ${config.columns} 小节 × 每页 ${config.rows} 行；调整只影响预览与图片导出，SkyStudio .txt 保留完整时间。`
          : `当前按每页 ${config.columns} 列 × ${config.rows} 行排版；调整只影响预览与图片导出，SkyStudio .txt 保留完整时间。`}
      </p>
    </div>
  );
}
