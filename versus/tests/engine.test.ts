import { describe, expect, it } from 'vitest';
import { COLS, GARBAGE, HIDDEN_ROWS, ROWS, addGarbage, createGrid } from '../shared/board';
import { GARBAGE_DELAY } from '../shared/config';
import { Engine, attackFor } from '../shared/engine';
import { PIECES, cloneMatrix } from '../shared/pieces';

const I_FLAT = () => cloneMatrix(PIECES[0].matrix);

/** Fills the bottom `rows` rows except columns 3..6, so a flat I piece clears them one at a time. */
function prepareRows(e: Engine, rows: number): void {
  for (let r = ROWS - rows; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) e.grid[r][c] = c >= 3 && c <= 6 ? 0 : 1;
  }
}

/** Fills the bottom 4 rows except column 0, so a vertical I piece clears all 4 at once. */
function prepareQuad(e: Engine): void {
  for (let r = ROWS - 4; r < ROWS; r++) for (let c = 0; c < COLS; c++) e.grid[r][c] = c === 0 ? 0 : 1;
  e.active = { type: 0, matrix: [[0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0]], x: -1, y: 2 };
}

describe('attack table', () => {
  it('sends nothing for a single and 2/3/4 rows for doubles, triples and quads', () => {
    expect([1, 2, 3, 4].map(attackFor)).toEqual([0, 2, 3, 4]);
  });
});

describe('Engine', () => {
  it('gives the same piece order for the same seed', () => {
    const a = new Engine(42);
    const b = new Engine(42);
    a.start();
    b.start();
    expect(a.queue).toEqual(b.queue);
    expect(a.active?.type).toBe(b.active?.type);
  });

  it('emits an attack when clearing 4 lines at once', () => {
    const e = new Engine(1);
    e.start();
    const sent: number[] = [];
    e.events.attack = (n) => sent.push(n);
    prepareQuad(e);
    e.hardDrop();
    expect(e.lines).toBe(4);
    expect(sent).toEqual([4]);
    expect(e.sent).toBe(4);
  });

  it('does not attack for a single line', () => {
    const e = new Engine(1);
    e.start();
    const sent: number[] = [];
    e.events.attack = (n) => sent.push(n);
    prepareRows(e, 1);
    e.active = { type: 0, matrix: I_FLAT(), x: 3, y: 1 };
    e.hardDrop();
    expect(e.lines).toBe(1);
    expect(sent).toEqual([]);
  });

  it('cancels incoming garbage before sending', () => {
    const e = new Engine(1);
    e.start();
    const sent: number[] = [];
    e.events.attack = (n) => sent.push(n);
    e.receiveGarbage(3, 0);
    prepareQuad(e);
    e.hardDrop();
    expect(e.pendingLines).toBe(0);
    expect(sent).toEqual([1]);
  });

  it('when garbage lands it rises at once and the falling piece is skipped', () => {
    const e = new Engine(1);
    e.start();
    e.receiveGarbage(2, 5);
    e.update(GARBAGE_DELAY - 10);
    expect(e.pendingLines).toBe(2); // still in flight
    const falling = e.active;
    const next = e.queue[0];
    e.update(10);
    expect(e.pendingLines).toBe(0);
    expect(e.active).not.toBe(falling);
    expect(e.active?.type).toBe(next);
    expect(e.grid.slice(0, ROWS - 2).every((row) => row.every((v) => v === 0))).toBe(true);
    expect(e.grid[ROWS - 1][5]).toBe(0);
    expect(e.grid[ROWS - 1][0]).toBe(GARBAGE);
    expect(e.grid[ROWS - 2][4]).toBe(GARBAGE);
  });

  it('tops out when garbage pushes blocks off the top', () => {
    const e = new Engine(1);
    e.start();
    let toppedOut = false;
    e.events.topout = () => (toppedOut = true);
    e.grid[0][9] = 1; // a block already in the top hidden row
    e.receiveGarbage(1, 0);
    e.update(GARBAGE_DELAY);
    expect(toppedOut).toBe(true);
    expect(e.alive).toBe(false);
  });

  it('scores line clears and counts combos, resetting on a lock that clears nothing', () => {
    const e = new Engine(1);
    e.start();
    prepareRows(e, 2);
    e.active = { type: 0, matrix: I_FLAT(), x: 3, y: 1 };
    e.hardDrop();
    expect(e.combo).toBe(1);
    expect(e.score).toBe(100 + 2 * 19);
    e.active = { type: 0, matrix: I_FLAT(), x: 3, y: 1 };
    e.hardDrop();
    expect(e.combo).toBe(2);
    e.hardDrop();
    expect(e.combo).toBe(0);
    expect(e.snapshot().score).toBe(e.score);
  });

  it('spawns every piece fully visible at the top of the board', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const e = new Engine(seed);
      e.start();
      const p = e.active!;
      const rows = p.matrix.map((row, r) => (row.some((v) => v) ? p.y + r : -1)).filter((r) => r >= 0);
      expect(Math.min(...rows)).toBe(HIDDEN_ROWS);
    }
  });

  it('snapshot encodes the visible board including the falling piece', () => {
    const e = new Engine(3);
    e.start();
    const snap = e.snapshot();
    expect(snap.cells).toHaveLength(200);
    expect(snap.cells).toMatch(/^[0a-g]+$/); // empty board: only the falling piece, as letters
    expect(snap.cells).toMatch(/[a-g]/);
  });
});

describe('addGarbage', () => {
  it('shifts rows up and leaves one gap', () => {
    const g = createGrid();
    g[ROWS - 1][2] = 4;
    expect(addGarbage(g, 2, 7)).toBe(false);
    expect(g[ROWS - 3][2]).toBe(4);
    expect(g[ROWS - 1].filter((v) => v === 0)).toHaveLength(1);
    expect(g[ROWS - 1][7]).toBe(0);
    expect(g).toHaveLength(ROWS);
  });
});
