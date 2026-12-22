import { useEffect, useMemo, useRef } from 'react';
import {
  CANVAS_HEADER_HEIGHT,
  drawScore,
  getScoreCanvasLayout,
  getRowForColumn,
} from '../lib/canvas';
import type { ScoreGroups } from '../lib/scoreLayout';
import type { ScoreRecord, ViewMode } from '../lib/types';

type ScoreCanvasProps = {
  score: ScoreRecord;
  groups: ScoreGroups;
  mode: ViewMode;
  activeColumn: number | null;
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
  activeColumn,
  following = false,
}: ScoreCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const layout = useMemo(() => getScoreCanvasLayout(groups, mode), [groups, mode]);

  // Resize only when the layout changes; playback only repaints the highlight.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const scale = displayScale(layout.width, layout.height);
    canvas.width = Math.max(1, Math.round(layout.width * scale));
    canvas.height = Math.max(1, Math.round(layout.height * scale));
  }, [layout]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const scale = displayScale(layout.width, layout.height);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    drawScore(context, score, groups, layout, activeColumn);
  }, [score, groups, layout, activeColumn]);

  // Keep the highlighted column in view during playback.
  useEffect(() => {
    if (!following || activeColumn === null) return;
    const canvas = canvasRef.current;
    const viewport = viewportRef.current;
    if (!canvas || !viewport) return;
    const row = getRowForColumn(activeColumn, mode);
    const logicalTop = CANVAS_HEADER_HEIGHT + row * layout.style.rowHeight;
    const displayTop = canvas.offsetTop + (logicalTop / layout.height) * canvas.clientHeight;
    const rowHeight = (layout.style.rowHeight / layout.height) * canvas.clientHeight;
    const top = viewport.scrollTop;
    const bottom = top + viewport.clientHeight;
    if (displayTop < top + 30 || displayTop + rowHeight > bottom - 30) {
      viewport.scrollTo({
        top: Math.max(0, displayTop - viewport.clientHeight * 0.32),
        behavior: 'smooth',
      });
    }
  }, [activeColumn, following, layout, mode]);

  return (
    <div
      className="score-viewport"
      ref={viewportRef}
      data-mode={mode}
      data-active-column={activeColumn ?? ''}
    >
      <canvas
        ref={canvasRef}
        className="score-canvas"
        role="img"
        aria-label={`${score.title || '未命名乐谱'}的光遇 15 键${mode === 'grid' ? '键位谱' : '数字谱'}`}
      />
    </div>
  );
}
