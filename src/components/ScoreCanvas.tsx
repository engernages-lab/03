import { useEffect, useMemo, useRef } from 'react';
import {
  PAGE_HEADER_HEIGHT,
  buildScorePageLayout,
  drawScorePage,
} from '../lib/canvas';
import type { ScoreGroups } from '../lib/scoreLayout';
import type {
  ModePageLayout,
  ScorePaletteName,
  ScoreRecord,
  ViewMode,
} from '../lib/types';

type ScoreCanvasProps = {
  score: ScoreRecord;
  groups: ScoreGroups;
  mode: ViewMode;
  config: ModePageLayout;
  page: number;
  activeColumn: number | null;
  palette: ScorePaletteName;
  following?: boolean;
};

const MAX_CANVAS_DIMENSION = 30000;

function displayScale(width: number, height: number): number {
  const device = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  return Math.max(
    0.25,
    Math.min(device, 2, MAX_CANVAS_DIMENSION / width, MAX_CANVAS_DIMENSION / height),
  );
}

export function ScoreCanvas({
  score,
  groups,
  mode,
  config,
  page,
  activeColumn,
  palette,
  following = false,
}: ScoreCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const layout = useMemo(
    () => buildScorePageLayout(groups, mode, config, page),
    [groups, mode, config, page],
  );

  // Resize only when the page geometry changes; changing pages or highlighting
  // a note only repaints the existing bitmap.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const scale = displayScale(layout.width, layout.height);
    canvas.width = Math.max(1, Math.round(layout.width * scale));
    canvas.height = Math.max(1, Math.round(layout.height * scale));
  }, [layout.width, layout.height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const scale = displayScale(layout.width, layout.height);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    drawScorePage(context, score, layout, activeColumn, palette);
  }, [score, layout, activeColumn, palette]);

  // Start a newly selected page from its top-left corner.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport) viewport.scrollTop = 0;
  }, [layout.pageIndex, mode, config.columns, config.rows]);

  // Keep the highlighted row in view while the sheet plays.
  useEffect(() => {
    if (!following || activeColumn === null) return;
    const localIndex = activeColumn - layout.pageStart;
    if (localIndex < 0 || localIndex >= layout.columns.length) return;
    const canvas = canvasRef.current;
    const viewport = viewportRef.current;
    if (!canvas || !viewport) return;
    const row = Math.floor(localIndex / layout.style.columnsPerRow);
    const logicalTop = PAGE_HEADER_HEIGHT + row * layout.style.rowHeight;
    const displayTop = (logicalTop / layout.height) * canvas.clientHeight;
    const rowHeight = (layout.style.rowHeight / layout.height) * canvas.clientHeight;
    const top = viewport.scrollTop;
    const bottom = top + viewport.clientHeight;
    if (displayTop < top + 20 || displayTop + rowHeight > bottom - 20) {
      viewport.scrollTo({
        top: Math.max(0, displayTop - viewport.clientHeight * 0.28),
        behavior: 'smooth',
      });
    }
  }, [activeColumn, following, layout]);

  return (
    <div
      className="score-viewport"
      ref={viewportRef}
      data-mode={mode}
      data-page={layout.pageIndex + 1}
      data-page-count={layout.pageCount}
      data-active-column={activeColumn ?? ''}
    >
      <canvas
        ref={canvasRef}
        className="score-canvas"
        role="img"
        aria-label={`${score.title || '未命名乐谱'}的光遇 15 键${mode === 'grid' ? '键位谱' : '数字谱'}，第 ${layout.pageIndex + 1} 页，共 ${layout.pageCount} 页`}
      />
    </div>
  );
}
