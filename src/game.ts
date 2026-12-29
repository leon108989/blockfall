import {
  COLS, HIDDEN_ROWS, type Grid, collides, createGrid, forEachCell, fullRows, merge, removeRows,
} from './board';
import { Bag, KICKS, PIECES, type Matrix, cloneMatrix, rotateCCW, rotateCW } from './pieces';

export type GameState = 'menu' | 'playing' | 'paused' | 'clearing' | 'gameover';
export type GameEvent =
  | 'move' | 'rotate' | 'lock' | 'harddrop' | 'hold' | 'clear' | 'quad' | 'levelup' | 'gameover';

export interface ActivePiece {
  type: number;
  matrix: Matrix;
  x: number;
  y: number;
}

export const LOCK_DELAY = 500;
export const MAX_LOCK_RESETS = 15;
export const CLEAR_DURATION = 250;
export const QUEUE_SIZE = 5;
export const LINES_PER_LEVEL = 10;
const LINE_SCORES = [0, 100, 300, 500, 800];

export function gravityInterval(level: number): number {
  return Math.max(50, 1000 - (level - 1) * 75);
}

export class Game {
  grid: Grid = createGrid();
  state: GameState = 'menu';
  active: ActivePiece | null = null;
  holdType: number | null = null;
  canHold = true;
  queue: number[] = [];
  score = 0;
  lines = 0;
  level = 1;
  clearingRows: number[] = [];
  clearTimer = 0;
  onEvent: (e: GameEvent) => void = () => {};

  private bag: Bag;
  private gravityTimer = 0;
  private lockTimer = 0;
  private lockResets = 0;

  constructor(private rng: () => number = Math.random) {
    this.bag = new Bag(rng);
  }

  start(): void {
    this.grid = createGrid();
    this.bag = new Bag(this.rng);
    this.queue = [];
    for (let i = 0; i < QUEUE_SIZE; i++) this.queue.push(this.bag.next());
    this.holdType = null;
    this.canHold = true;
    this.score = 0;
    this.lines = 0;
    this.level = 1;
    this.clearingRows = [];
    this.state = 'playing';
    this.spawn();
  }

  togglePause(): void {
    if (this.state === 'playing') this.state = 'paused';
    else if (this.state === 'paused') this.state = 'playing';
  }

  move(dx: number): boolean {
    const p = this.controllable();
    if (!p || collides(this.grid, p.matrix, p.x + dx, p.y)) return false;
    p.x += dx;
    this.afterManipulation();
    this.onEvent('move');
    return true;
  }

  rotate(dir: 1 | -1): boolean {
    const p = this.controllable();
    if (!p) return false;
    const rotated = dir === 1 ? rotateCW(p.matrix) : rotateCCW(p.matrix);
    for (const [kx, ky] of KICKS) {
      if (!collides(this.grid, rotated, p.x + kx, p.y + ky)) {
        p.matrix = rotated;
        p.x += kx;
        p.y += ky;
        this.afterManipulation();
        this.onEvent('rotate');
        return true;
      }
    }
    return false;
  }

  softDrop(): boolean {
    const p = this.controllable();
    if (!p || collides(this.grid, p.matrix, p.x, p.y + 1)) return false;
    p.y++;
    this.score += 1;
    this.gravityTimer = 0;
    return true;
  }

  hardDrop(): void {
    const p = this.controllable();
    if (!p) return;
    const target = this.ghostY();
    this.score += 2 * (target - p.y);
    p.y = target;
    this.onEvent('harddrop');
    this.lock();
  }

  hold(): void {
    const p = this.controllable();
    if (!p || !this.canHold) return;
    const previous = this.holdType;
    this.holdType = p.type;
    this.spawn(previous ?? undefined);
    this.canHold = false;
    this.onEvent('hold');
  }

  /** Row the active piece would land on if hard-dropped. */
  ghostY(): number {
    const p = this.active;
    if (!p) return 0;
    let y = p.y;
    while (!collides(this.grid, p.matrix, p.x, y + 1)) y++;
    return y;
  }

  update(dt: number): void {
    if (this.state === 'clearing') {
      this.clearTimer -= dt;
      if (this.clearTimer <= 0) {
        removeRows(this.grid, this.clearingRows);
        this.clearingRows = [];
        this.state = 'playing';
        this.spawn();
      }
      return;
    }

    const p = this.controllable();
    if (!p) return;

    if (this.isGrounded()) {
      this.gravityTimer = 0;
      this.lockTimer += dt;
      if (this.lockTimer >= LOCK_DELAY) this.lock();
      return;
    }

    this.lockTimer = 0;
    this.gravityTimer += dt;
    const interval = gravityInterval(this.level);
    while (this.gravityTimer >= interval) {
      this.gravityTimer -= interval;
      if (collides(this.grid, p.matrix, p.x, p.y + 1)) break;
      p.y++;
    }
  }

  private controllable(): ActivePiece | null {
    return this.state === 'playing' ? this.active : null;
  }

  private isGrounded(): boolean {
    const p = this.active;
    return !!p && collides(this.grid, p.matrix, p.x, p.y + 1);
  }

  /** Moving or rotating on the ground restarts the lock timer, a limited number of times. */
  private afterManipulation(): void {
    if (this.lockTimer > 0 && this.lockResets < MAX_LOCK_RESETS) {
      this.lockTimer = 0;
      this.lockResets++;
    }
  }

  private spawn(type?: number): void {
    let t = type;
    if (t === undefined) {
      t = this.queue.shift()!;
      this.queue.push(this.bag.next());
    }
    const matrix = cloneMatrix(PIECES[t].matrix);
    this.active = { type: t, matrix, x: Math.floor((COLS - matrix.length) / 2), y: HIDDEN_ROWS - 1 };
    this.gravityTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    if (collides(this.grid, matrix, this.active.x, this.active.y)) this.endGame();
  }

  private lock(): void {
    const p = this.active;
    if (!p) return;
    merge(this.grid, p.matrix, p.x, p.y, p.type + 1);

    let lockedOut = true;
    forEachCell(p.matrix, (r) => {
      if (p.y + r >= HIDDEN_ROWS) lockedOut = false;
    });

    this.active = null;
    this.canHold = true;
    this.onEvent('lock');
    if (lockedOut) {
      this.endGame();
      return;
    }

    const rows = fullRows(this.grid);
    if (rows.length === 0) {
      this.spawn();
      return;
    }
    this.addLines(rows.length);
    this.clearingRows = rows;
    this.clearTimer = CLEAR_DURATION;
    this.state = 'clearing';
    this.onEvent(rows.length === 4 ? 'quad' : 'clear');
  }

  private addLines(n: number): void {
    this.score += LINE_SCORES[n] * this.level;
    this.lines += n;
    const newLevel = Math.floor(this.lines / LINES_PER_LEVEL) + 1;
    if (newLevel > this.level) {
      this.level = newLevel;
      this.onEvent('levelup');
    }
  }

  private endGame(): void {
    this.active = null;
    this.state = 'gameover';
    this.onEvent('gameover');
  }
}
