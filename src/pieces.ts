export type Matrix = number[][];

export interface PieceDef {
  name: string;
  color: string;
  matrix: Matrix;
}

/** Grid cells store `pieceIndex + 1`, so 0 always means empty. */
export const PIECES: PieceDef[] = [
  { name: 'I', color: '#4fd1c5', matrix: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]] },
  { name: 'O', color: '#f6c453', matrix: [[1, 1], [1, 1]] },
  { name: 'T', color: '#b58cf5', matrix: [[0, 1, 0], [1, 1, 1], [0, 0, 0]] },
  { name: 'S', color: '#7bd88f', matrix: [[0, 1, 1], [1, 1, 0], [0, 0, 0]] },
  { name: 'Z', color: '#f2777a', matrix: [[1, 1, 0], [0, 1, 1], [0, 0, 0]] },
  { name: 'J', color: '#6c9ef8', matrix: [[1, 0, 0], [1, 1, 1], [0, 0, 0]] },
  { name: 'L', color: '#f99157', matrix: [[0, 0, 1], [1, 1, 1], [0, 0, 0]] },
];

/** Offsets tried in order when a rotation collides (y < 0 is up). */
export const KICKS: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [-1, 0], [1, 0], [0, -1], [-1, -1], [1, -1], [-2, 0], [2, 0],
];

export function cloneMatrix(m: Matrix): Matrix {
  return m.map((row) => [...row]);
}

export function rotateCW(m: Matrix): Matrix {
  const n = m.length;
  return m.map((_, r) => m.map((__, c) => m[n - 1 - c][r]));
}

export function rotateCCW(m: Matrix): Matrix {
  const n = m.length;
  return m.map((_, r) => m.map((__, c) => m[c][n - 1 - r]));
}

/** "7-bag" randomizer: every piece appears exactly once per 7 draws. */
export class Bag {
  private bag: number[] = [];

  constructor(private rng: () => number = Math.random) {}

  next(): number {
    if (this.bag.length === 0) this.refill();
    return this.bag.pop()!;
  }

  private refill(): void {
    const b = PIECES.map((_, i) => i);
    for (let i = b.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [b[i], b[j]] = [b[j], b[i]];
    }
    this.bag = b;
  }
}
