import { describe, expect, it } from 'vitest';
import {
  CANVAS_HEADER_HEIGHT,
  CANVAS_WIDTH,
  CANVAS_FOOTER_HEIGHT,
  getColumnRect,
  getRowForColumn,
  getScoreCanvasLayout,
} from './canvas';
import { buildScoreGroups } from './scoreLayout';
import { note, makeScore } from '../test/fixtures';

describe('score canvas layout', () => {
  const groups = buildScoreGroups(
    Array.from({ length: 21 }, (_, index) => note(index * 500, index % 15)),
  );

  it('computes logical dimensions from the number of columns', () => {
    const grid = getScoreCanvasLayout(groups, 'grid');
    expect(grid.width).toBe(CANVAS_WIDTH);
    expect(grid.height).toBe(
      CANVAS_HEADER_HEIGHT + Math.ceil(21 / 8) * 100 + CANVAS_FOOTER_HEIGHT,
    );
    const numbers = getScoreCanvasLayout(groups, 'numbers');
    expect(numbers.height).toBe(
      CANVAS_HEADER_HEIGHT + Math.ceil(21 / 12) * 80 + CANVAS_FOOTER_HEIGHT,
    );
  });

  it('places columns inside the sheet and maps the row correctly', () => {
    const layout = getScoreCanvasLayout(groups, 'grid');
    const first = getColumnRect(0, layout);
    const ninth = getColumnRect(8, layout);
    expect(first.x).toBeGreaterThan(0);
    expect(first.x + first.width).toBeLessThan(CANVAS_WIDTH);
    expect(ninth.y).toBeGreaterThan(first.y);
    expect(getRowForColumn(8, 'grid')).toBe(1);
    expect(getRowForColumn(11, 'numbers')).toBe(0);
    expect(getRowForColumn(12, 'numbers')).toBe(1);
  });

  it('accepts a score record without depending on DOM canvas APIs', () => {
    const score = makeScore();
    expect(score.title).toBe('测试曲');
    expect(score.notes).toHaveLength(3);
  });
});
