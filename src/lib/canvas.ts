import { KEY_LABELS } from './constants';
import { formatDuration, formatTranspose } from './format';
import type { ScoreColumn, ScoreGroups } from './scoreLayout';
import type { ModePageLayout, ScorePaletteName, ScoreRecord, ViewMode } from './types';

export const PAGE_PAD_X = 48;
export const PAGE_HEADER_HEIGHT = 132;
export const PAGE_FOOTER_HEIGHT = 46;
export const GRID_PAGE_WIDTH = 1320;
export const NUMBER_PAGE_WIDTH = 1280;
export const NUMBER_COLUMNS_PER_MEASURE = 4;

const NUMBER_FONT_SIZE = 26;
const NUMBER_LINE_HEIGHT = 32;
const NUMBER_DOT_SPACE = 12;
const NUMBER_ROW_PAD = 8;
const NUMBER_INNER_PAD = 10;

const FONT_STACK =
  '"MiSans", "HarmonyOS Sans SC", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';

const INK = '#2c1d40';

export type PaletteColors = {
  brand: string;
  meta: string;
  litFrom: string;
  litTo: string;
  badgeFill: string;
  badgeBorder: string;
  badgeText: string;
  paper: string;
  glowStart: string;
  glowMid: string;
  unlitFill: string;
  unlitBorder: string;
  unlitText: string;
  restFill: string;
  restBorder: string;
  restText: string;
  highlight: string;
  rowTime: string;
  footerText: string;
  divider: string;
  numericInk: string;
  numericMuted: string;
};

/**
 * Both score palettes are deliberately mono-accent: neutral cells/boxes plus
 * one note color. The grid view uses `litFrom/litTo`; the numbered (jianpu)
 * view uses `numericInk` on white. Empty cells and bars are never recolored by
 * octave, so a sheet never turns into a rainbow of rows.
 */
export const SCORE_PALETTES: Record<ScorePaletteName, PaletteColors> = {
  pink: {
    brand: '#e84888',
    meta: '#8f7b9f',
    litFrom: '#ff8fbd',
    litTo: '#ef4d91',
    badgeFill: '#ffe5f0',
    badgeBorder: '#ffc4dc',
    badgeText: '#c93471',
    paper: '#fffbfd',
    glowStart: 'rgba(255, 214, 232, 0.5)',
    glowMid: 'rgba(255, 233, 244, 0.18)',
    unlitFill: '#f7f3fa',
    unlitBorder: '#e9e1f0',
    unlitText: '#b0a3bd',
    restFill: '#fbf8fd',
    restBorder: '#d8cde2',
    restText: '#b0a3bd',
    highlight: '#ff3f8d',
    rowTime: '#ab9cb9',
    footerText: '#a28eb3',
    divider: 'rgba(120, 80, 150, 0.14)',
    numericInk: '#9f2555',
    numericMuted: '#7b606d',
  },
  blue: {
    brand: '#3f7ff0',
    meta: '#8794ac',
    litFrom: '#86bdff',
    litTo: '#3d7ef0',
    badgeFill: '#e8f1ff',
    badgeBorder: '#c6daff',
    badgeText: '#2e65cc',
    paper: '#fbfcff',
    glowStart: 'rgba(213, 231, 255, 0.62)',
    glowMid: 'rgba(226, 235, 255, 0.22)',
    unlitFill: '#f4f6fb',
    unlitBorder: '#e3e8f1',
    unlitText: '#a5afc2',
    restFill: '#f8fafe',
    restBorder: '#cfd9ec',
    restText: '#a1adc2',
    highlight: '#2f6fe6',
    rowTime: '#9eacc3',
    footerText: '#93a3bd',
    divider: 'rgba(75, 105, 160, 0.14)',
    numericInk: '#245ab8',
    numericMuted: '#60708d',
  },
};

function paletteFor(name: ScorePaletteName | undefined): PaletteColors {
  return SCORE_PALETTES[name ?? 'pink'] ?? SCORE_PALETTES.pink;
}

export type PageStyle = {
  width: number;
  columnsPerRow: number;
  rowsPerPage: number;
  rowHeight: number;
  boxWidth: number;
  boxHeight: number;
  cellSize: number;
  cellGap: number;
  gridFontSize: number;
  measuresPerRow: number;
  chordRows: number;
  numberFontSize: number;
  numberLineHeight: number;
  numberDotSpace: number;
};

export type ScorePageLayout = {
  mode: ViewMode;
  pageIndex: number;
  pageCount: number;
  pageStart: number;
  totalColumns: number;
  columns: ScoreColumn[];
  width: number;
  height: number;
  style: PageStyle;
  config: ModePageLayout;
};

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function maxChordIn(columns: ScoreColumn[]): number {
  let max = 0;
  for (const column of columns) {
    if (column.kind === 'notes' && column.notes.length > max) max = column.notes.length;
  }
  return max;
}

function eventsPerPage(mode: ViewMode, config: ModePageLayout): number {
  const columns = Math.max(1, config.columns);
  const rows = Math.max(1, config.rows);
  return mode === 'numbers'
    ? columns * NUMBER_COLUMNS_PER_MEASURE * rows
    : columns * rows;
}

function computePageStyle(
  mode: ViewMode,
  config: ModePageLayout,
  maxChord: number,
): PageStyle {
  const columns = Math.max(1, config.columns);
  const rows = Math.max(1, config.rows);

  if (mode === 'grid') {
    const width = GRID_PAGE_WIDTH;
    const slotWidth = (width - PAGE_PAD_X * 2) / columns;
    const cellGap = 3;
    const cellSize = Math.max(
      12,
      Math.min(36, Math.floor((slotWidth - 20 - cellGap * 4) / 5)),
    );
    const boxWidth = cellSize * 5 + cellGap * 4;
    const boxHeight = cellSize * 3 + cellGap * 2;
    return {
      width,
      columnsPerRow: columns,
      rowsPerPage: rows,
      rowHeight: boxHeight + 32,
      boxWidth,
      boxHeight,
      cellSize,
      cellGap,
      gridFontSize: clampNumber(Math.round(cellSize * 0.46), 9, 16),
      measuresPerRow: 0,
      chordRows: 0,
      numberFontSize: 0,
      numberLineHeight: 0,
      numberDotSpace: 0,
    };
  }

  // Numbered notation: one visual measure holds four time columns. Pages use
  // a fixed line height so every exported page has the same dimensions; the
  // minimum three chord rows keeps the page proportioned like a printed
  // music sheet even when a particular song is mostly single notes.
  const chordRows = Math.max(3, maxChord);
  const rowHeight =
    NUMBER_ROW_PAD * 2 + NUMBER_DOT_SPACE + chordRows * NUMBER_LINE_HEIGHT;
  return {
    width: NUMBER_PAGE_WIDTH,
    columnsPerRow: columns * NUMBER_COLUMNS_PER_MEASURE,
    rowsPerPage: rows,
    rowHeight,
    boxWidth: 0,
    boxHeight: chordRows * NUMBER_LINE_HEIGHT + NUMBER_DOT_SPACE,
    cellSize: 0,
    cellGap: 0,
    gridFontSize: 0,
    measuresPerRow: columns,
    chordRows,
    numberFontSize: NUMBER_FONT_SIZE,
    numberLineHeight: NUMBER_LINE_HEIGHT,
    numberDotSpace: NUMBER_DOT_SPACE,
  };
}

export function getScorePageCount(
  groups: ScoreGroups,
  mode: ViewMode,
  config: ModePageLayout,
): number {
  const capacity = Math.max(1, eventsPerPage(mode, config));
  return Math.max(1, Math.ceil(groups.columns.length / capacity));
}

export function buildScorePageLayout(
  groups: ScoreGroups,
  mode: ViewMode,
  config: ModePageLayout,
  pageIndex = 0,
): ScorePageLayout {
  const capacity = Math.max(1, eventsPerPage(mode, config));
  const pageCount = getScorePageCount(groups, mode, config);
  const safePage = clampNumber(
    Math.floor(Number.isFinite(pageIndex) ? pageIndex : 0),
    0,
    pageCount - 1,
  );
  const pageStart = safePage * capacity;
  const style = computePageStyle(mode, config, maxChordIn(groups.columns));
  return {
    mode,
    pageIndex: safePage,
    pageCount,
    pageStart,
    totalColumns: groups.columns.length,
    columns: groups.columns.slice(pageStart, pageStart + capacity),
    width: style.width,
    height: PAGE_HEADER_HEIGHT + style.rowsPerPage * style.rowHeight + PAGE_FOOTER_HEIGHT,
    style,
    config,
  };
}

/**
 * Rectangle used for the playback highlight (and grid-cell placement). In the
 * numbered view one column is a single digit slot inside its visual measure;
 * its exact rectangle depends on how many columns share that measure.
 */
export function getPageColumnRect(
  localIndex: number,
  layout: ScorePageLayout,
): { x: number; y: number; width: number; height: number } {
  const { style } = layout;
  if (layout.mode === 'numbers') {
    const measureIndex = Math.floor(localIndex / NUMBER_COLUMNS_PER_MEASURE);
    const withinMeasure = localIndex % NUMBER_COLUMNS_PER_MEASURE;
    const row = Math.floor(measureIndex / style.measuresPerRow);
    const measureInRow = measureIndex % style.measuresPerRow;
    const measureWidth = (layout.width - PAGE_PAD_X * 2) / style.measuresPerRow;
    const measureColumns = layout.columns.slice(
      measureIndex * NUMBER_COLUMNS_PER_MEASURE,
      measureIndex * NUMBER_COLUMNS_PER_MEASURE + NUMBER_COLUMNS_PER_MEASURE,
    );
    const slots = Math.max(1, measureColumns.length);
    const slotWidth = (measureWidth - NUMBER_INNER_PAD * 2) / slots;
    const centerX =
      PAGE_PAD_X +
      measureInRow * measureWidth +
      NUMBER_INNER_PAD +
      (withinMeasure + 0.5) * slotWidth;
    const rowTop = PAGE_HEADER_HEIGHT + row * style.rowHeight;
    const width = Math.min(46, Math.max(22, slotWidth * 0.68));
    return {
      x: centerX - width / 2,
      y: rowTop + 5,
      width,
      height: style.rowHeight - 10,
    };
  }

  const row = Math.floor(localIndex / style.columnsPerRow);
  const column = localIndex % style.columnsPerRow;
  const slotWidth = (layout.width - PAGE_PAD_X * 2) / style.columnsPerRow;
  const x = PAGE_PAD_X + column * slotWidth + (slotWidth - style.boxWidth) / 2;
  const y =
    PAGE_HEADER_HEIGHT + row * style.rowHeight + (style.rowHeight - style.boxHeight) / 2;
  return { x, y, width: style.boxWidth, height: style.boxHeight };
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

function drawGridHeader(
  ctx: CanvasRenderingContext2D,
  score: ScoreRecord,
  layout: ScorePageLayout,
  palette: PaletteColors,
): void {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = palette.brand;
  ctx.font = `700 14px ${FONT_STACK}`;
  ctx.fillText('✦ 星弦 · 光遇 AI 扒谱', PAGE_PAD_X, 34);

  const badge = `光遇 15 键 · 键位谱 · 第 ${layout.pageIndex + 1} / ${layout.pageCount} 页`;
  ctx.font = `600 12px ${FONT_STACK}`;
  const badgeWidth = Math.ceil(ctx.measureText(badge).width) + 24;
  const badgeX = layout.width - PAGE_PAD_X - badgeWidth;
  roundedRect(ctx, badgeX, 17, badgeWidth, 27, 13.5);
  ctx.fillStyle = palette.badgeFill;
  ctx.fill();
  ctx.strokeStyle = palette.badgeBorder;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = palette.badgeText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badge, badgeX + badgeWidth / 2, 31);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const title = score.title.trim() || '未命名乐谱';
  const fitted = fitText(ctx, title, layout.width - PAGE_PAD_X * 2, 32, 18, 700);
  ctx.fillStyle = INK;
  ctx.font = `700 ${fitted.size}px ${FONT_STACK}`;
  ctx.fillText(fitted.text, PAGE_PAD_X, 79);

  const author = score.author.trim() || '未署名';
  const parts = [
    `曲：${author}`,
    `时长 ${formatDuration(score.durationMs / 1000)}`,
    `${score.notes.length} 个音符`,
    `变调 ${formatTranspose(score.info.transpose)}`,
    `每页 ${layout.config.columns}×${layout.config.rows}`,
    `时间精度 ${score.info.unitMs} ms`,
  ];
  ctx.font = `500 13px ${FONT_STACK}`;
  ctx.fillStyle = palette.meta;
  const meta = fitText(ctx, parts.join(' · '), layout.width - PAGE_PAD_X * 2, 13, 10, 500);
  ctx.font = `500 ${meta.size}px ${FONT_STACK}`;
  ctx.fillText(meta.text, PAGE_PAD_X, 108);

  ctx.strokeStyle = palette.divider;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PAGE_PAD_X, 123);
  ctx.lineTo(layout.width - PAGE_PAD_X, 123);
  ctx.stroke();
}

/**
 * Header for the numbered sheet, modelled on a printed jianpu page:
 * centered title, page count at left, author + avatar at right, hairline rule.
 */
function drawNumberHeader(
  ctx: CanvasRenderingContext2D,
  score: ScoreRecord,
  layout: ScorePageLayout,
  palette: PaletteColors,
): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  const title = score.title.trim() || '未命名乐谱';
  const fitted = fitText(ctx, title, layout.width - PAGE_PAD_X * 2, 38, 20, 800);
  ctx.fillStyle = palette.numericInk;
  ctx.font = `800 ${fitted.size}px ${FONT_STACK}`;
  ctx.fillText(fitted.text, layout.width / 2, 58);

  ctx.textAlign = 'left';
  ctx.font = `500 15px ${FONT_STACK}`;
  ctx.fillStyle = palette.numericMuted;
  ctx.fillText(`第 ${layout.pageIndex + 1} 页 / 共 ${layout.pageCount} 页`, PAGE_PAD_X, 101);

  const author = score.author.trim() || '星弦';
  ctx.font = `600 15px ${FONT_STACK}`;
  const nameWidth = ctx.measureText(author).width;
  const nameX = layout.width - PAGE_PAD_X - nameWidth;
  ctx.fillStyle = palette.numericMuted;
  ctx.fillText(author, nameX, 101);

  const avatarRadius = 12;
  const avatarCenterX = nameX - avatarRadius - 8;
  ctx.beginPath();
  ctx.arc(avatarCenterX, 95, avatarRadius, 0, Math.PI * 2);
  ctx.fillStyle = palette.badgeFill;
  ctx.fill();
  ctx.fillStyle = palette.numericInk;
  ctx.font = `700 13px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(Array.from(author)[0] || '星', avatarCenterX, 96);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  ctx.strokeStyle = palette.divider;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PAGE_PAD_X, 116);
  ctx.lineTo(layout.width - PAGE_PAD_X, 116);
  ctx.stroke();
}

function drawGridColumn(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; width: number; height: number },
  litKeys: Set<number> | null,
  style: PageStyle,
  palette: PaletteColors,
): void {
  if (!litKeys) {
    roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 12);
    ctx.fillStyle = palette.restFill;
    ctx.fill();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = palette.restBorder;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = palette.restText;
    ctx.font = `600 13px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('休', rect.x + rect.width / 2, rect.y + rect.height / 2);
    return;
  }

  const { cellSize, cellGap, gridFontSize } = style;
  for (let key = 0; key < 15; key += 1) {
    const row = Math.floor(key / 5);
    const column = key % 5;
    const x = rect.x + column * (cellSize + cellGap);
    const y = rect.y + row * (cellSize + cellGap);
    roundedRect(ctx, x, y, cellSize, cellSize, Math.max(4, cellSize * 0.22));
    if (litKeys.has(key)) {
      const gradient = ctx.createLinearGradient(x, y, x, y + cellSize);
      gradient.addColorStop(0, palette.litFrom);
      gradient.addColorStop(1, palette.litTo);
      ctx.fillStyle = gradient;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
    } else {
      ctx.fillStyle = palette.unlitFill;
      ctx.fill();
      ctx.strokeStyle = palette.unlitBorder;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = palette.unlitText;
    }
    ctx.font = `${litKeys.has(key) ? 700 : 500} ${gridFontSize}px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(KEY_LABELS[key], x + cellSize / 2, y + cellSize / 2 + 0.5);
  }
}

/**
 * One numbered-notation column: digit plus octave dots, chords stacked
 * top-to-bottom (highest note on the main line, lower notes beneath).
 */
function drawJianpuColumn(
  ctx: CanvasRenderingContext2D,
  column: ScoreColumn,
  centerX: number,
  topCenterY: number,
  palette: PaletteColors,
  style: PageStyle,
): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (column.kind === 'rest') {
    ctx.fillStyle = palette.numericMuted;
    ctx.font = `500 ${style.numberFontSize}px ${FONT_STACK}`;
    ctx.fillText('0', centerX, topCenterY + 1);
    return;
  }

  const ordered = [...column.notes].sort((a, b) => b.key - a.key);
  ctx.fillStyle = palette.numericInk;
  ctx.font = `700 ${style.numberFontSize}px ${FONT_STACK}`;

  ordered.forEach((note, index) => {
    const digit = (note.key % 7) + 1;
    // C6 (key 14) is the only note two octaves above the base range.
    const octaveDots = note.key >= 14 ? 2 : note.key >= 7 ? 1 : 0;
    const centerY = topCenterY + index * style.numberLineHeight;
    ctx.fillStyle = palette.numericInk;
    ctx.fillText(String(digit), centerX, centerY + 1);

    // Jianpu octave marks: small dots above the digit (one for 1', two for 1'').
    for (let dot = 0; dot < octaveDots; dot += 1) {
      ctx.beginPath();
      ctx.arc(centerX, centerY - 19 - dot * 5.2, 2.1, 0, Math.PI * 2);
      ctx.fillStyle = palette.numericInk;
      ctx.fill();
    }
  });
}

function drawGridContent(
  ctx: CanvasRenderingContext2D,
  layout: ScorePageLayout,
  palette: PaletteColors,
): void {
  const { style } = layout;

  // Row start timestamps in the left margin.
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.font = `500 11px ${FONT_STACK}`;
  ctx.fillStyle = palette.rowTime;
  for (let row = 0; row < style.rowsPerPage; row += 1) {
    const column = layout.columns[row * style.columnsPerRow];
    if (!column) continue;
    const y = PAGE_HEADER_HEIGHT + row * style.rowHeight + style.boxHeight / 2 + 8;
    ctx.fillText(formatDuration(column.time / 1000), PAGE_PAD_X - 10, y);
  }

  layout.columns.forEach((column, localIndex) => {
    const rect = getPageColumnRect(localIndex, layout);
    drawGridColumn(
      ctx,
      rect,
      column.kind === 'notes' ? new Set(column.notes.map((note) => note.key)) : null,
      style,
      palette,
    );
  });
}

function drawNumberContent(
  ctx: CanvasRenderingContext2D,
  layout: ScorePageLayout,
  palette: PaletteColors,
): void {
  const { style } = layout;
  const measureWidth = (layout.width - PAGE_PAD_X * 2) / style.measuresPerRow;
  const measuresOnPage = Math.ceil(layout.columns.length / NUMBER_COLUMNS_PER_MEASURE);

  // Numbers, with bar lines drawn afterwards so they frame each measure.
  for (let measure = 0; measure < measuresOnPage; measure += 1) {
    const row = Math.floor(measure / style.measuresPerRow);
    const measureInRow = measure % style.measuresPerRow;
    const measureStartX = PAGE_PAD_X + measureInRow * measureWidth;
    const rowTop = PAGE_HEADER_HEIGHT + row * style.rowHeight;
    const topCenterY =
      rowTop + NUMBER_ROW_PAD + style.numberDotSpace + style.numberFontSize / 2;
    const columns = layout.columns.slice(
      measure * NUMBER_COLUMNS_PER_MEASURE,
      measure * NUMBER_COLUMNS_PER_MEASURE + NUMBER_COLUMNS_PER_MEASURE,
    );
    if (!columns.length) continue;

    // Full measures have four slots; a short final measure centers its notes
    // inside the same bar width instead of leaving an empty gap on one side.
    const slotWidth = (measureWidth - NUMBER_INNER_PAD * 2) / columns.length;
    columns.forEach((column, index) => {
      const centerX =
        measureStartX + NUMBER_INNER_PAD + (index + 0.5) * slotWidth;
      drawJianpuColumn(ctx, column, centerX, topCenterY, palette, style);
    });
  }

  // Vertical measure bars, as on a printed jianpu sheet.
  ctx.save();
  ctx.strokeStyle = palette.numericInk;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  const rowsOnPage = Math.ceil(measuresOnPage / style.measuresPerRow);
  for (let row = 0; row < rowsOnPage; row += 1) {
    const measuresInRow = Math.min(
      style.measuresPerRow,
      measuresOnPage - row * style.measuresPerRow,
    );
    const rowTop = PAGE_HEADER_HEIGHT + row * style.rowHeight;
    const y1 = rowTop + 6;
    const y2 = rowTop + style.rowHeight - 6;
    for (let measure = 0; measure <= measuresInRow; measure += 1) {
      const x = PAGE_PAD_X + measure * measureWidth;
      ctx.beginPath();
      ctx.moveTo(x, y1);
      ctx.lineTo(x, y2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawActiveColumn(
  ctx: CanvasRenderingContext2D,
  layout: ScorePageLayout,
  activeColumn: number,
  palette: PaletteColors,
): void {
  const localIndex = activeColumn - layout.pageStart;
  if (localIndex < 0 || localIndex >= layout.columns.length) return;
  const rect = getPageColumnRect(localIndex, layout);
  ctx.save();
  ctx.shadowColor = palette.highlight;
  ctx.shadowBlur = 12;
  roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 13);
  ctx.strokeStyle = palette.highlight;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.restore();
}

function drawGridFooter(
  ctx: CanvasRenderingContext2D,
  layout: ScorePageLayout,
  palette: PaletteColors,
): void {
  const lineY = layout.height - PAGE_FOOTER_HEIGHT;
  ctx.strokeStyle = palette.divider;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PAGE_PAD_X, lineY);
  ctx.lineTo(layout.width - PAGE_PAD_X, lineY);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.footerText;
  ctx.font = `500 12px ${FONT_STACK}`;
  ctx.fillText(
    '星弦 AI 扒谱 · 音频仅在本机处理 · 建议试听确认后再分享',
    layout.width / 2,
    lineY + PAGE_FOOTER_HEIGHT / 2,
  );
}

function drawNumberFooter(
  ctx: CanvasRenderingContext2D,
  layout: ScorePageLayout,
  palette: PaletteColors,
): void {
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.font = `600 14px ${FONT_STACK}`;
  ctx.fillStyle = palette.numericInk;
  ctx.fillText(
    '✦ 星弦 AI 扒谱生成',
    layout.width - PAGE_PAD_X,
    layout.height - PAGE_FOOTER_HEIGHT / 2,
  );
}

/**
 * Draw one page of the score. `activeColumn` uses the score-wide column index
 * (the same index the audio player tracks); the renderer only highlights it
 * when it belongs to this page.
 */
export function drawScorePage(
  ctx: CanvasRenderingContext2D,
  score: ScoreRecord,
  layout: ScorePageLayout,
  activeColumn: number | null = null,
  paletteName: ScorePaletteName = 'pink',
): void {
  const palette = paletteFor(paletteName);
  ctx.save();

  if (layout.mode === 'numbers') {
    // White, print-like numbered sheet. No paper glow so the maroon/blue
    // digits and bar lines stay crisp when printed or screenshotted.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, layout.width, layout.height);
    drawNumberHeader(ctx, score, layout, palette);
    drawNumberContent(ctx, layout, palette);
    if (activeColumn !== null) drawActiveColumn(ctx, layout, activeColumn, palette);
    drawNumberFooter(ctx, layout, palette);
    ctx.restore();
    return;
  }

  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, layout.width, layout.height);

  const glow = ctx.createRadialGradient(
    layout.width * 0.85,
    0,
    0,
    layout.width * 0.85,
    0,
    layout.width * 0.7,
  );
  glow.addColorStop(0, palette.glowStart);
  glow.addColorStop(0.55, palette.glowMid);
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, layout.width, PAGE_HEADER_HEIGHT + 180);

  drawGridHeader(ctx, score, layout, palette);
  drawGridContent(ctx, layout, palette);
  if (activeColumn !== null) drawActiveColumn(ctx, layout, activeColumn, palette);
  drawGridFooter(ctx, layout, palette);
  ctx.restore();
}

/**
 * Render one page as a standalone PNG canvas. The scale is capped so a page
 * always fits within the maximum canvas dimensions supported by browsers.
 */
export function createScorePageCanvas(
  score: ScoreRecord,
  groups: ScoreGroups,
  mode: ViewMode,
  config: ModePageLayout,
  pageIndex = 0,
  options: { activeColumn?: number | null; scale?: number; palette?: ScorePaletteName } = {},
): {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  scale: number;
  pageIndex: number;
  pageCount: number;
} {
  const layout = buildScorePageLayout(groups, mode, config, pageIndex);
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
  drawScorePage(ctx, score, layout, options.activeColumn ?? null, options.palette ?? 'pink');
  return {
    canvas,
    width: layout.width,
    height: layout.height,
    scale,
    pageIndex: layout.pageIndex,
    pageCount: layout.pageCount,
  };
}
