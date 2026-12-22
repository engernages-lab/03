import { KEY_LABELS } from './constants';
import { formatDuration, formatTranspose } from './format';
import type { ScoreGroups } from './scoreLayout';
import type { ScoreRecord, ViewMode } from './types';

export const CANVAS_WIDTH = 1100;
export const CANVAS_PAD_X = 48;
export const CANVAS_HEADER_HEIGHT = 132;
export const CANVAS_FOOTER_HEIGHT = 54;
export const GRID_COLUMNS_PER_ROW = 8;
export const NUMBER_COLUMNS_PER_ROW = 12;

const FONT_STACK =
  '"MiSans", "HarmonyOS Sans SC", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';

const MODE_STYLE = {
  grid: {
    columnsPerRow: GRID_COLUMNS_PER_ROW,
    rowHeight: 100,
    boxWidth: 103,
    boxHeight: 61,
    cellSize: 19,
    cellGap: 2,
  },
  numbers: {
    columnsPerRow: NUMBER_COLUMNS_PER_ROW,
    rowHeight: 80,
    boxWidth: 64,
    boxHeight: 54,
    cellSize: 0,
    cellGap: 0,
  },
} as const;

const ROW_COLORS = ['#f04d8e', '#7959f2', '#13a99e'];
const ROW_GRADIENTS = [
  ['#ff82b4', '#ff4f93'],
  ['#a58cff', '#7052ed'],
  ['#54dccf', '#0ba89d'],
];
const INK = '#2c1d40';
const MUTED = '#8f7b9f';
const PAPER = '#fffafc';
const CELL_EMPTY = '#f8f1fb';
const CELL_EMPTY_BORDER = '#ecdef3';
const NOTE_BOX_FILL = '#fff6fa';
const NOTE_BOX_BORDER = '#f2daea';
const REST_FILL = '#fbf6fd';

type ModeStyle = (typeof MODE_STYLE)[ViewMode];

export type ScoreCanvasLayout = {
  width: number;
  height: number;
  rows: number;
  style: ModeStyle;
  mode: ViewMode;
};

export function getScoreCanvasLayout(groups: ScoreGroups, mode: ViewMode): ScoreCanvasLayout {
  const style = MODE_STYLE[mode];
  const rows = Math.max(1, Math.ceil(groups.columns.length / style.columnsPerRow));
  return {
    width: CANVAS_WIDTH,
    height: CANVAS_HEADER_HEIGHT + rows * style.rowHeight + CANVAS_FOOTER_HEIGHT,
    rows,
    style,
    mode,
  };
}

export function getColumnRect(
  columnIndex: number,
  layout: ScoreCanvasLayout,
): { x: number; y: number; width: number; height: number } {
  const { style } = layout;
  const row = Math.floor(columnIndex / style.columnsPerRow);
  const column = columnIndex % style.columnsPerRow;
  const slotWidth = (CANVAS_WIDTH - CANVAS_PAD_X * 2) / style.columnsPerRow;
  const x = CANVAS_PAD_X + column * slotWidth + (slotWidth - style.boxWidth) / 2;
  const y = CANVAS_HEADER_HEIGHT + row * style.rowHeight + (style.rowHeight - style.boxHeight) / 2;
  return { x, y, width: style.boxWidth, height: style.boxHeight };
}

export function getRowForColumn(columnIndex: number, mode: ViewMode): number {
  return Math.floor(columnIndex / MODE_STYLE[mode].columnsPerRow);
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  minimumSize: number,
  weight = 700,
): { text: string; size: number } {
  let size = startSize;
  let candidate = text;
  while (size > minimumSize) {
    ctx.font = `${weight} ${Math.round(size)}px ${FONT_STACK}`;
    if (ctx.measureText(candidate).width <= maxWidth) return { text: candidate, size };
    size -= 2;
  }
  ctx.font = `${weight} ${Math.round(minimumSize)}px ${FONT_STACK}`;
  if (ctx.measureText(candidate).width <= maxWidth) return { text: candidate, size: minimumSize };
  while (candidate.length > 1 && ctx.measureText(`${candidate}…`).width > maxWidth) {
    candidate = candidate.slice(0, -1);
  }
  return { text: `${candidate}…`, size: minimumSize };
}

function drawHeader(ctx: CanvasRenderingContext2D, score: ScoreRecord, mode: ViewMode): void {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // Brand and mode badge.
  ctx.fillStyle = '#f04d8e';
  ctx.font = `700 14px ${FONT_STACK}`;
  ctx.fillText('✦ 星弦 · 光遇 AI 扒谱', CANVAS_PAD_X, 34);

  const badge = mode === 'grid' ? '光遇 15 键 · 键位谱' : '光遇 15 键 · 数字谱';
  ctx.font = `600 12px ${FONT_STACK}`;
  const badgeWidth = Math.ceil(ctx.measureText(badge).width) + 24;
  const badgeX = CANVAS_WIDTH - CANVAS_PAD_X - badgeWidth;
  roundedRect(ctx, badgeX, 17, badgeWidth, 27, 13.5);
  ctx.fillStyle = '#ffe5f0';
  ctx.fill();
  ctx.strokeStyle = '#ffc4dc';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#c93471';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badge, badgeX + badgeWidth / 2, 31);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // Title.
  const title = score.title.trim() || '未命名乐谱';
  const fitted = fitText(ctx, title, CANVAS_WIDTH - CANVAS_PAD_X * 2, 32, 18, 700);
  ctx.fillStyle = INK;
  ctx.font = `700 ${fitted.size}px ${FONT_STACK}`;
  ctx.fillText(fitted.text, CANVAS_PAD_X, 79);

  // Metadata line.
  const author = score.author.trim() || '未署名';
  const parts = [
    `曲：${author}`,
    `时长 ${formatDuration(score.durationMs / 1000)}`,
    `${score.notes.length} 个音符`,
    `变调 ${formatTranspose(score.info.transpose)}`,
    `时间精度 ${score.info.unitMs} ms`,
  ];
  ctx.font = `500 13px ${FONT_STACK}`;
  ctx.fillStyle = MUTED;
  const meta = fitText(ctx, parts.join(' · '), CANVAS_WIDTH - CANVAS_PAD_X * 2, 13, 11, 500);
  ctx.font = `500 ${meta.size}px ${FONT_STACK}`;
  ctx.fillText(meta.text, CANVAS_PAD_X, 108);

  ctx.strokeStyle = 'rgba(120, 80, 150, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(CANVAS_PAD_X, 123);
  ctx.lineTo(CANVAS_WIDTH - CANVAS_PAD_X, 123);
  ctx.stroke();
}

function drawGridColumn(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; width: number; height: number },
  litKeys: Set<number> | null,
  style: ModeStyle,
): void {
  if (!litKeys) {
    roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 12);
    ctx.fillStyle = REST_FILL;
    ctx.fill();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = '#d9c6e6';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#b8a3c7';
    ctx.font = `600 13px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('休', rect.x + rect.width / 2, rect.y + rect.height / 2);
    return;
  }

  const { cellSize, cellGap } = style;
  for (let key = 0; key < 15; key += 1) {
    const row = Math.floor(key / 5);
    const column = key % 5;
    const x = rect.x + column * (cellSize + cellGap);
    const y = rect.y + row * (cellSize + cellGap);
    roundedRect(ctx, x, y, cellSize, cellSize, 4.5);
    if (litKeys.has(key)) {
      const gradient = ctx.createLinearGradient(x, y, x, y + cellSize);
      gradient.addColorStop(0, ROW_GRADIENTS[row][0]);
      gradient.addColorStop(1, ROW_GRADIENTS[row][1]);
      ctx.fillStyle = gradient;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
    } else {
      ctx.fillStyle = CELL_EMPTY;
      ctx.fill();
      ctx.strokeStyle = CELL_EMPTY_BORDER;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#c2afce';
    }
    ctx.font = `${litKeys.has(key) ? 700 : 500} 10px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(KEY_LABELS[key], x + cellSize / 2, y + cellSize / 2 + 0.5);
  }
}

function drawNumbersColumn(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; width: number; height: number },
  column: Extract<ScoreGroups['columns'][number], { kind: 'notes' }>,
): void {
  roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 12);
  ctx.fillStyle = NOTE_BOX_FILL;
  ctx.fill();
  ctx.strokeStyle = NOTE_BOX_BORDER;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const notes = column.notes;
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (notes.length === 1) {
    ctx.fillStyle = ROW_COLORS[notes[0].key < 7 ? 0 : notes[0].key < 14 ? 1 : 2];
    ctx.font = `700 26px ${FONT_STACK}`;
    ctx.fillText(KEY_LABELS[notes[0].key] ?? '?', centerX, centerY + 1);
    return;
  }

  if (notes.length <= 4) {
    const fontSize = notes.length === 2 ? 19 : notes.length === 3 ? 16 : 14;
    const lineHeight = fontSize + 2;
    const totalHeight = (notes.length - 1) * lineHeight;
    const startY = centerY - totalHeight / 2;
    ctx.font = `700 ${fontSize}px ${FONT_STACK}`;
    notes.forEach((note, index) => {
      ctx.fillStyle = ROW_COLORS[note.key < 7 ? 0 : note.key < 14 ? 1 : 2];
      ctx.fillText(KEY_LABELS[note.key] ?? '?', centerX, startY + index * lineHeight + 0.5);
    });
    return;
  }

  // Dense chords (only possible with "unlimited" polyphony): use two columns
  // and shrink until every label still fits inside the box.
  const rows = Math.ceil(notes.length / 2);
  const fontSize = Math.max(9, Math.min(11, Math.floor((rect.height - 8) / rows)));
  const lineHeight = fontSize + 1;
  const totalHeight = (rows - 1) * lineHeight;
  const startY = centerY - totalHeight / 2;
  ctx.font = `700 ${fontSize}px ${FONT_STACK}`;
  notes.forEach((note, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    ctx.fillStyle = ROW_COLORS[note.key < 7 ? 0 : note.key < 14 ? 1 : 2];
    ctx.fillText(
      KEY_LABELS[note.key] ?? '?',
      centerX + (col === 0 ? -15 : 15),
      startY + row * lineHeight + 0.5,
    );
  });
}

function drawRestNumberBox(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; width: number; height: number },
): void {
  roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 12);
  ctx.fillStyle = REST_FILL;
  ctx.fill();
  ctx.setLineDash([5, 5]);
  ctx.strokeStyle = '#d9c6e6';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#b8a3c7';
  ctx.font = `600 22px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('0', rect.x + rect.width / 2, rect.y + rect.height / 2 + 1);
}

function drawContent(
  ctx: CanvasRenderingContext2D,
  groups: ScoreGroups,
  layout: ScoreCanvasLayout,
): void {
  const { style } = layout;

  // Row start timestamps in the left margin.
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.font = `500 11px ${FONT_STACK}`;
  ctx.fillStyle = '#b09bbf';
  for (let row = 0; row < layout.rows; row += 1) {
    const column = groups.columns[row * style.columnsPerRow];
    if (!column) continue;
    const y = CANVAS_HEADER_HEIGHT + row * style.rowHeight + style.boxHeight / 2 + 8;
    ctx.fillText(formatDuration(column.time / 1000), CANVAS_PAD_X - 10, y);
  }

  for (const column of groups.columns) {
    const rect = getColumnRect(column.columnIndex, layout);
    if (layout.mode === 'grid') {
      drawGridColumn(
        ctx,
        rect,
        column.kind === 'notes' ? new Set(column.notes.map((note) => note.key)) : null,
        style,
      );
    } else if (column.kind === 'notes') {
      drawNumbersColumn(ctx, rect, column);
    } else {
      drawRestNumberBox(ctx, rect);
    }
  }
}

function drawActiveColumn(
  ctx: CanvasRenderingContext2D,
  groups: ScoreGroups,
  layout: ScoreCanvasLayout,
  activeColumn: number,
): void {
  if (activeColumn < 0 || activeColumn >= groups.columns.length) return;
  const rect = getColumnRect(activeColumn, layout);
  ctx.save();
  ctx.shadowColor = 'rgba(240, 77, 142, 0.45)';
  ctx.shadowBlur = 16;
  roundedRect(ctx, rect.x - 4, rect.y - 4, rect.width + 8, rect.height + 8, 15);
  ctx.strokeStyle = '#ff3f8d';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

function drawFooter(ctx: CanvasRenderingContext2D, layout: ScoreCanvasLayout): void {
  const lineY = layout.height - CANVAS_FOOTER_HEIGHT;
  ctx.strokeStyle = 'rgba(120, 80, 150, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(CANVAS_PAD_X, lineY);
  ctx.lineTo(CANVAS_WIDTH - CANVAS_PAD_X, lineY);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#a58fb7';
  ctx.font = `500 12px ${FONT_STACK}`;
  ctx.fillText(
    '星弦 AI 扒谱 · 音频在本机识别 · 建议试听确认后再分享',
    CANVAS_WIDTH / 2,
    lineY + CANVAS_FOOTER_HEIGHT / 2,
  );
}

export function drawScore(
  ctx: CanvasRenderingContext2D,
  score: ScoreRecord,
  groups: ScoreGroups,
  layout: ScoreCanvasLayout,
  activeColumn: number | null = null,
): void {
  ctx.save();
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, layout.width, layout.height);

  // A very soft glow makes the sheet feel like paper under stage light without
  // interfering with the notation.
  const glow = ctx.createRadialGradient(
    layout.width * 0.85,
    0,
    0,
    layout.width * 0.85,
    0,
    layout.width * 0.7,
  );
  glow.addColorStop(0, 'rgba(255, 214, 232, 0.55)');
  glow.addColorStop(0.55, 'rgba(233, 226, 255, 0.18)');
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, layout.width, CANVAS_HEADER_HEIGHT + 180);

  drawHeader(ctx, score, layout.mode);
  drawContent(ctx, groups, layout);
  if (activeColumn !== null) drawActiveColumn(ctx, groups, layout, activeColumn);
  drawFooter(ctx, layout);
  ctx.restore();
}

/**
 * Render a standalone PNG canvas. The scale is capped so very long scores keep
 * within the maximum canvas dimensions supported by browsers.
 */
export function createScoreCanvas(
  score: ScoreRecord,
  groups: ScoreGroups,
  mode: ViewMode,
  options: { activeColumn?: number | null; scale?: number } = {},
): { canvas: HTMLCanvasElement; width: number; height: number; scale: number } {
  const layout = getScoreCanvasLayout(groups, mode);
  const MAX_DIMENSION = 30000;
  let scale = options.scale ?? 2;
  scale = Math.min(scale, MAX_DIMENSION / layout.width, MAX_DIMENSION / layout.height);
  scale = Math.max(0.25, scale);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(layout.width * scale));
  canvas.height = Math.max(1, Math.round(layout.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前浏览器无法创建画布，无法导出图片。');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  drawScore(ctx, score, groups, layout, options.activeColumn ?? null);
  return { canvas, width: layout.width, height: layout.height, scale };
}
