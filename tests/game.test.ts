import { describe, expect, it } from 'vitest';
import { COLS, ROWS } from '../src/board';
import { CLEAR_DURATION, Game, LOCK_DELAY, gravityInterval } from '../src/game';
import { PIECES, cloneMatrix } from '../src/pieces';

function seeded(seed = 1): () => number {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function newGame(): Game {
  const g = new Game(seeded());
  g.start();
  return g;
}

describe('Game', () => {
  it('starts with an active piece and a full queue', () => {
    const g = newGame();
    expect(g.state).toBe('playing');
    expect(g.active).not.toBeNull();
    expect(g.queue).toHaveLength(5);
  });

  it('hard drop lands the piece on the floor and spawns the next one', () => {
    const g = newGame();
    const next = g.queue[0];
    g.hardDrop();
    expect(g.grid[ROWS - 1].some((v) => v !== 0)).toBe(true);
    expect(g.active?.type).toBe(next);
    expect(g.score).toBeGreaterThan(0);
  });

  it('clears a line, scores it, and removes it after the animation', () => {
    const g = newGame();
    for (let c = 0; c < COLS; c++) if (c < 3 || c > 6) g.grid[ROWS - 1][c] = 1;
    g.active = { type: 0, matrix: cloneMatrix(PIECES[0].matrix), x: 3, y: 1 };
    g.hardDrop();
    expect(g.state).toBe('clearing');
    expect(g.lines).toBe(1);
    expect(g.score).toBe(100 + 2 * 19);
    g.update(CLEAR_DURATION + 1);
    expect(g.state).toBe('playing');
    expect(g.grid[ROWS - 1].every((v) => v === 0)).toBe(true);
  });

  it('locks a grounded piece after the lock delay', () => {
    const g = newGame();
    const p = g.active!;
    p.y = g.ghostY();
    g.update(LOCK_DELAY - 1);
    expect(g.active).toBe(p);
    g.update(2);
    expect(g.active).not.toBe(p);
  });

  it('applies gravity over time', () => {
    const g = newGame();
    const y = g.active!.y;
    g.update(gravityInterval(1) + 1);
    expect(g.active!.y).toBe(y + 1);
  });

  it('hold swaps pieces and only once per drop', () => {
    const g = newGame();
    const first = g.active!.type;
    g.hold();
    expect(g.holdType).toBe(first);
    const second = g.active!.type;
    expect(second).not.toBe(first);
    g.hold();
    expect(g.active!.type).toBe(second);
  });

  it('wall-kicks a rotation that would go through the wall', () => {
    const g = newGame();
    // Vertical I piece pressed against the left wall.
    g.active = { type: 0, matrix: [[0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0]], x: -1, y: 5 };
    expect(g.rotate(1)).toBe(true);
    expect(g.active.x).toBeGreaterThanOrEqual(0);
  });

  it('ends the game when the stack reaches the spawn area', () => {
    const g = newGame();
    for (let r = 3; r < ROWS; r++) for (let c = 1; c < COLS; c++) g.grid[r][c] = 1;
    g.hardDrop();
    expect(g.state).toBe('gameover');
  });

  it('pauses and ignores input while paused', () => {
    const g = newGame();
    g.togglePause();
    expect(g.state).toBe('paused');
    expect(g.move(1)).toBe(false);
    g.togglePause();
    expect(g.state).toBe('playing');
  });
});
