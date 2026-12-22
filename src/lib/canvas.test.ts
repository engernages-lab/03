import { describe, expect, it } from 'vitest';
import {
  GRID_PAGE_WIDTH,
  NUMBER_PAGE_WIDTH,
  PAGE_FOOTER_HEIGHT,
  PAGE_HEADER_HEIGHT,
  buildScorePageLayout,
  getPageColumnRect,
  getScorePageCount,
} from './canvas';
import { DEFAULT_LAYOUTS } from './constants';
import { buildScoreGroups } from './scoreLayout';
import { note, makeScore } from '../test/fixtures';

describe('paginated score layout', () => {
  const groups = buildScoreGroups(
    Array.from({ length: 150 }, (_, index) => note(index * 300, index % 15)),
  );

  it('splits a 6 x 12 key-grid page into 72 columns and the right page count', () => {
    const config = DEFAULT_LAYOUTS.grid;
    expect(config.columns * config.rows).toBe(72);
    expect(getScorePageCount(groups, 'grid', config)).toBe(3);

    const first = buildScorePageLayout(groups, 'grid', config, 0);
    expect(first.columns).toHaveLength(72);
    expect(first.pageStart).toBe(0);
    expect(first.width).toBe(GRID_PAGE_WIDTH);
    expect(first.style.columnsPerRow).toBe(6);
    expect(first.style.rowsPerPage).toBe(12);
    expect(first.height).toBe(
      PAGE_HEADER_HEIGHT + 12 * first.style.rowHeight + PAGE_FOOTER_HEIGHT,
    );
  });

  it('keeps page size stable on a partial last page and clamps page numbers', () => {
    const config = DEFAULT_LAYOUTS.grid;
    const first = buildScorePageLayout(groups, 'grid', config, 0);
    const last = buildScorePageLayout(groups, 'grid', config, 99);
    expect(last.pageIndex).toBe(2);
    expect(last.columns).toHaveLength(6);
    expect(last.pageStart).toBe(144);
    expect(last.height).toBe(first.height);

    const beforeFirst = buildScorePageLayout(groups, 'grid', config, -5);
    expect(beforeFirst.pageIndex).toBe(0);
  });

  it('uses the number-sheet preset for the numbered view', () => {
    const config = DEFAULT_LAYOUTS.numbers;
    expect(getScorePageCount(groups, 'numbers', config)).toBe(1);
    const layout = buildScorePageLayout(groups, 'numbers', config, 0);
    expect(layout.columns).toHaveLength(150);
    expect(layout.width).toBe(NUMBER_PAGE_WIDTH);
    expect(layout.style.rowHeight).toBe(84);
    expect(layout.height).toBe(
      PAGE_HEADER_HEIGHT + 16 * 84 + PAGE_FOOTER_HEIGHT,
    );
    expect(layout.style.boxWidth).toBeGreaterThan(50);
  });

  it('reflows a custom 4 x 6 layout into more pages', () => {
    const custom = { columns: 4, rows: 6 };
    expect(getScorePageCount(groups, 'grid', custom)).toBe(7);
    const page = buildScorePageLayout(groups, 'grid', custom, 0);
    expect(page.columns).toHaveLength(24);
    expect(page.style.columnsPerRow).toBe(4);
    expect(page.style.rowsPerPage).toBe(6);
  });

  it('places local columns in rows and keeps rectangles inside the page', () => {
    const layout = buildScorePageLayout(groups, 'grid', DEFAULT_LAYOUTS.grid, 0);
    const first = getPageColumnRect(0, layout);
    const sameRow = getPageColumnRect(5, layout);
    const secondRow = getPageColumnRect(6, layout);
    expect(sameRow.y).toBeCloseTo(first.y);
    expect(sameRow.x).toBeGreaterThan(first.x);
    expect(secondRow.x).toBeCloseTo(first.x);
    expect(secondRow.y).toBeGreaterThan(first.y);
    expect(first.x).toBeGreaterThan(0);
    expect(first.x + first.width).toBeLessThan(layout.width);
    expect(secondRow.y + secondRow.height).toBeLessThan(layout.height);
  });

  it('treats an empty score as one empty page without throwing', () => {
    const empty = buildScoreGroups([]);
    expect(getScorePageCount(empty, 'grid', DEFAULT_LAYOUTS.grid)).toBe(1);
    const layout = buildScorePageLayout(empty, 'numbers', DEFAULT_LAYOUTS.numbers, 0);
    expect(layout.columns).toEqual([]);
    expect(layout.pageCount).toBe(1);
  });

  it('accepts a score record without depending on DOM canvas APIs', () => {
    const score = makeScore();
    expect(score.notes).toHaveLength(3);
  });
});
