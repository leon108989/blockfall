import type { Matrix } from './pieces';

export const COLS = 10;
export const VISIBLE_ROWS = 20;
export const HIDDEN_ROWS = 2;
export const ROWS = VISIBLE_ROWS + HIDDEN_ROWS;
/** Cell value used for garbage rows (pieces use 1..7). */
export const GARBAGE = 8;

export type Grid = number[][];

export function createGrid(): Grid {
  return Array.from({ length: ROWS }, () => new Array<number>(COLS).fill(0));
}

export function forEachCell(m: Matrix, fn: (r: number, c: number) => void): void {
  for (let r = 0; r < m.length; r++) {
    for (let c = 0; c < m[r].length; c++) {
      if (m[r][c]) fn(r, c);
    }
  }
}

/** True if the matrix placed at (x, y) hits a wall, the floor, or a filled cell. */
export function collides(grid: Grid, m: Matrix, x: number, y: number): boolean {
  for (let r = 0; r < m.length; r++) {
    for (let c = 0; c < m[r].length; c++) {
      if (!m[r][c]) continue;
      const gx = x + c;
      const gy = y + r;
      if (gx < 0 || gx >= COLS || gy >= ROWS) return true;
      if (gy >= 0 && grid[gy][gx]) return true;
    }
  }
  return false;
}

export function merge(grid: Grid, m: Matrix, x: number, y: number, value: number): void {
  forEachCell(m, (r, c) => {
    const gy = y + r;
    if (gy >= 0) grid[gy][x + c] = value;
  });
}

export function fullRows(grid: Grid): number[] {
  const rows: number[] = [];
  grid.forEach((row, i) => {
    if (row.every((v) => v !== 0)) rows.push(i);
  });
  return rows;
}

/** Removes the given rows and shifts everything above down. */
export function removeRows(grid: Grid, rows: number[]): void {
  for (const r of [...rows].sort((a, b) => a - b)) {
    grid.splice(r, 1);
    grid.unshift(new Array<number>(COLS).fill(0));
  }
}

/**
 * Pushes `count` garbage rows (with a gap at `hole`) up from the bottom.
 * Returns true if filled cells were pushed off the top, which means a top-out.
 */
export function addGarbage(grid: Grid, count: number, hole: number): boolean {
  let overflow = false;
  for (let i = 0; i < count; i++) {
    const top = grid.shift()!;
    if (top.some((v) => v !== 0)) overflow = true;
    const row = new Array<number>(COLS).fill(GARBAGE);
    row[hole] = 0;
    grid.push(row);
  }
  return overflow;
}
