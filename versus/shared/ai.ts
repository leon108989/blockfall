import { COLS, ROWS, type Grid, collides, fullRows, merge, removeRows } from './board';
import { type Matrix, rotateCW } from './pieces';

export interface Placement {
  matrix: Matrix;
  x: number;
  score: number;
}

/**
 * Simple bot brain: tries every rotation and column, drops the piece,
 * and scores the resulting board (fewer holes, lower and flatter is better).
 */
export function findBestPlacement(grid: Grid, matrix: Matrix, y0: number): Placement | null {
  let best: Placement | null = null;
  let m = matrix;
  for (let rot = 0; rot < 4; rot++) {
    for (let x = -3; x < COLS; x++) {
      if (collides(grid, m, x, y0)) continue;
      let y = y0;
      while (!collides(grid, m, x, y + 1)) y++;
      const g = grid.map((row) => [...row]);
      merge(g, m, x, y, 1);
      const score = evaluate(g);
      if (!best || score > best.score) best = { matrix: m, x, score };
    }
    m = rotateCW(m);
  }
  return best;
}

function evaluate(g: Grid): number {
  const cleared = fullRows(g);
  removeRows(g, cleared);
  const heights: number[] = [];
  let holes = 0;
  for (let c = 0; c < COLS; c++) {
    let top = ROWS;
    for (let r = 0; r < ROWS; r++) {
      if (g[r][c]) {
        if (top === ROWS) top = r;
      } else if (top !== ROWS) {
        holes++;
      }
    }
    heights.push(ROWS - top);
  }
  const aggregate = heights.reduce((a, b) => a + b, 0);
  let bumpiness = 0;
  for (let c = 1; c < COLS; c++) bumpiness += Math.abs(heights[c] - heights[c - 1]);
  return -0.51 * aggregate + 0.76 * cleared.length - 0.36 * holes - 0.18 * bumpiness;
}
