import { describe, expect, it } from 'vitest';
import {
  GRID_PAGE_WIDTH,
  NUMBER_COLUMNS_PER_MEASURE,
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

  it('uses the 5-measure x 14-line jianpu preset for the numbered view', () => {
    const config = DEFAULT_LAYOUTS.numbers;
    // Five measures per line, four time columns a measure, fourteen lines.
    expect(config.columns * NUMBER_COLUMNS_PER_MEASURE * config.rows).toBe(280);
    expect(getScorePageCount(groups, 'numbers', config)).toBe(1);
    const layout = buildScorePageLayout(groups, 'numbers', config, 0);
    expect(layout.columns).toHaveLength(150);
    expect(layout.width).toBe(NUMBER_PAGE_WIDTH);
    expect(layout.style.measuresPerRow).toBe(5);
    expect(layout.style.columnsPerRow).toBe(20);
    expect(layout.style.chordRows).toBe(3);
    expect(layout.style.rowHeight).toBe(124);
    expect(layout.style.numberFontSize).toBe(26);
    expect(layout.height).toBe(
      PAGE_HEADER_HEIGHT + 14 * 124 + PAGE_FOOTER_HEIGHT,
    );

    // Measure one contains four columns; columns wrap by measure and line.
    const first = getPageColumnRect(0, layout);
    const secondMeasure = getPageColumnRect(4, layout);
    const secondLine = getPageColumnRect(20, layout);
    expect(secondMeasure.y).toBeCloseTo(first.y);
    expect(secondMeasure.x).toBeGreaterThan(first.x);
    expect(secondLine.x).toBeCloseTo(first.x);
    expect(secondLine.y).toBeGreaterThan(first.y);
    expect(first.y + first.height).toBeLessThan(layout.height);
  });

  it('paginates the numbered view by measures and lines', () => {
    const narrow = { columns: 2, rows: 2 };
    expect(getScorePageCount(groups, 'numbers', narrow)).toBe(10);
    const page = buildScorePageLayout(groups, 'numbers', narrow, 0);
    expect(page.columns).toHaveLength(
      2 * NUMBER_COLUMNS_PER_MEASURE * 2,
    );
    const last = buildScorePageLayout(groups, 'numbers', narrow, 99);
    expect(last.pageIndex).toBe(9);
    expect(last.columns).toHaveLength(150 - 9 * 16);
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
