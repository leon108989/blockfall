import {
  HIDDEN_ROWS, VISIBLE_ROWS, COLS, addGarbage, collides, createGrid, forEachCell, fullRows, merge,
  removeRows,
} from './board';
import { ATTACK_TABLE, GARBAGE_DELAY, LEVEL_UP_MS, MAX_LEVEL } from './config';
import { Bag, KICKS, PIECES, type Matrix, cloneMatrix, mulberry32, rotateCCW, rotateCW } from './pieces';
import type { BoardSnapshot } from './protocol';

export interface ActivePiece {
  type: number;
  matrix: Matrix;
  x: number;
  y: number;
}

export interface PendingGarbage {
  lines: number;
  hole: number;
  /** ms until it lands; it then rises at once and the falling piece is skipped. */
  timer: number;
}

export interface EngineEvents {
  move?(): void;
  rotate?(): void;
  hold?(): void;
  harddrop?(): void;
  lock?(): void;
  clear?(lines: number): void;
  attack?(lines: number): void;
  garbage?(lines: number): void;
  topout?(): void;
}

export const LOCK_DELAY = 500;
export const MAX_LOCK_RESETS = 15;
export const QUEUE_SIZE = 5;
/** How many upcoming pieces are shown above each board. */
export const NEXT_SHOWN = 1;
const LINE_SCORES = [0, 100, 300, 500, 800];

export function gravityInterval(level: number): number {
  return Math.max(50, 1000 - (level - 1) * 75);
}

export function attackFor(linesCleared: number): number {
  return ATTACK_TABLE[Math.min(linesCleared, ATTACK_TABLE.length - 1)];
}

/** One player's board. Runs identically in the browser and in server-side bots. */
export class Engine {
  grid = createGrid();
  active: ActivePiece | null = null;
  holdType: number | null = null;
  canHold = true;
  queue: number[] = [];
  pending: PendingGarbage[] = [];
  alive = false;
  lines = 0;
  sent = 0;
  score = 0;
  /** Consecutive piece locks that cleared at least one line. */
  combo = 0;
  level = 1;
  events: EngineEvents = {};

  private bag: Bag;
  private elapsed = 0;
  private gravityTimer = 0;
  private lockTimer = 0;
  private lockResets = 0;

  constructor(seed: number) {
    this.bag = new Bag(mulberry32(seed));
  }

  get pendingLines(): number {
    return this.pending.reduce((n, g) => n + g.lines, 0);
  }

  start(): void {
    for (let i = 0; i < QUEUE_SIZE; i++) this.queue.push(this.bag.next());
    this.alive = true;
    this.spawn();
  }

  move(dx: number): boolean {
    const p = this.controllable();
    if (!p || collides(this.grid, p.matrix, p.x + dx, p.y)) return false;
    p.x += dx;
    this.afterManipulation();
    this.events.move?.();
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
        this.events.rotate?.();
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
    this.events.harddrop?.();
    this.lock();
  }

  hold(): void {
    const p = this.controllable();
    if (!p || !this.canHold) return;
    const previous = this.holdType;
    this.holdType = p.type;
    this.spawn(previous ?? undefined);
    this.canHold = false;
    this.events.hold?.();
  }

  ghostY(): number {
    const p = this.active;
    if (!p) return 0;
    let y = p.y;
    while (!collides(this.grid, p.matrix, p.x, y + 1)) y++;
    return y;
  }

  receiveGarbage(lines: number, hole: number): void {
    if (!this.alive) return;
    this.pending.push({ lines, hole: Math.max(0, Math.min(COLS - 1, hole)), timer: GARBAGE_DELAY });
  }

  update(dt: number): void {
    if (!this.alive) return;
    this.elapsed += dt;
    this.level = Math.min(MAX_LEVEL, 1 + Math.floor(this.elapsed / LEVEL_UP_MS));
    for (const g of this.pending) g.timer -= dt;
    if (this.pending.length > 0 && this.pending[0].timer <= 0) {
      this.garbageArrives();
      if (!this.alive) return;
    }

    const p = this.active;
    if (!p) return;
    if (collides(this.grid, p.matrix, p.x, p.y + 1)) {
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

  /** Compact view of the visible board for other players. */
  snapshot(): BoardSnapshot {
    const rows: string[][] = this.grid.slice(HIDDEN_ROWS).map((r) => r.map(String));
    const p = this.active;
    if (p) {
      forEachCell(p.matrix, (r, c) => {
        const y = p.y + r - HIDDEN_ROWS;
        if (y >= 0 && y < VISIBLE_ROWS) rows[y][p.x + c] = String.fromCharCode(97 + p.type); // 'a'-'g'
      });
    }
    return {
      cells: rows.map((r) => r.join('')).join(''),
      pending: this.pendingLines,
      next: this.queue.slice(0, NEXT_SHOWN),
      lines: this.lines,
      sent: this.sent,
      score: this.score,
    };
  }

  private controllable(): ActivePiece | null {
    return this.alive ? this.active : null;
  }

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
    // Spawn with the whole piece visible: its top filled row sits on the board's top visible row.
    const topRow = matrix.findIndex((row) => row.some((v) => v));
    this.active = { type: t, matrix, x: Math.floor((COLS - matrix.length) / 2), y: HIDDEN_ROWS - topRow };
    this.gravityTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    if (collides(this.grid, matrix, this.active.x, this.active.y)) this.topOut();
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
    this.events.lock?.();
    if (lockedOut) return this.topOut();

    const rows = fullRows(this.grid);
    if (rows.length > 0) {
      removeRows(this.grid, rows);
      this.lines += rows.length;
      this.combo++;
      this.score += LINE_SCORES[Math.min(rows.length, 4)] * this.level;
      this.events.clear?.(rows.length);
      const attack = this.cancelPending(attackFor(rows.length));
      if (attack > 0) {
        this.sent += attack;
        this.events.attack?.(attack);
      }
    } else {
      this.combo = 0;
    }
    this.spawn();
  }

  /** Outgoing attack first cancels incoming garbage; returns what is left to send. */
  private cancelPending(attack: number): number {
    let left = attack;
    while (left > 0 && this.pending.length > 0) {
      const g = this.pending[0];
      const used = Math.min(left, g.lines);
      g.lines -= used;
      left -= used;
      if (g.lines === 0) this.pending.shift();
    }
    return left;
  }

  /** Raises every garbage batch whose delay has passed. Returns true on overflow. */
  /**
   * Garbage has landed: the falling piece is skipped (thrown away), every landed
   * batch rises from the bottom, and the next piece spawns.
   */
  private garbageArrives(): void {
    this.active = null;
    this.canHold = true;
    let overflow = false;
    while (this.pending.length > 0 && this.pending[0].timer <= 0) {
      const g = this.pending.shift()!;
      if (addGarbage(this.grid, g.lines, g.hole)) overflow = true;
      this.events.garbage?.(g.lines);
    }
    if (overflow) this.topOut();
    else this.spawn();
  }

  private topOut(): void {
    this.alive = false;
    this.active = null;
    this.events.topout?.();
  }
}
