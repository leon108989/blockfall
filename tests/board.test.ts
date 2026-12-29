import { describe, expect, it } from 'vitest';
import { COLS, ROWS, collides, createGrid, fullRows, merge, removeRows } from '../src/board';

const O = [[1, 1], [1, 1]];

describe('board', () => {
  it('detects walls and floor', () => {
    const g = createGrid();
    expect(collides(g, O, 0, 0)).toBe(false);
    expect(collides(g, O, -1, 0)).toBe(true);
    expect(collides(g, O, COLS - 1, 0)).toBe(true);
    expect(collides(g, O, 0, ROWS - 2)).toBe(false);
    expect(collides(g, O, 0, ROWS - 1)).toBe(true);
  });

  it('detects filled cells after merge', () => {
    const g = createGrid();
    merge(g, O, 4, ROWS - 2, 2);
    expect(g[ROWS - 1][4]).toBe(2);
    expect(collides(g, O, 4, ROWS - 3)).toBe(true);
    expect(collides(g, O, 6, ROWS - 2)).toBe(false);
  });

  it('removes full rows and shifts rows above down', () => {
    const g = createGrid();
    g[ROWS - 1].fill(1);
    g[ROWS - 3].fill(1);
    g[ROWS - 2][0] = 5;
    g[ROWS - 4][3] = 7;
    const rows = fullRows(g);
    expect(rows).toEqual([ROWS - 3, ROWS - 1]);
    removeRows(g, rows);
    expect(g[ROWS - 1][0]).toBe(5);
    expect(g[ROWS - 2][3]).toBe(7);
    expect(fullRows(g)).toEqual([]);
    expect(g).toHaveLength(ROWS);
  });
});
