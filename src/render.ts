import { COLS, HIDDEN_ROWS, ROWS, VISIBLE_ROWS, forEachCell } from './board';
import { CLEAR_DURATION, type Game } from './game';
import { PIECES } from './pieces';

const CELL = 30;
const PAD = 20;
const SIDE = 140;
const BOARD_X = PAD + SIDE + PAD;
const BOARD_Y = PAD;
const BOARD_W = COLS * CELL;
const BOARD_H = VISIBLE_ROWS * CELL;
const RIGHT_X = BOARD_X + BOARD_W + PAD;
export const WIDTH = RIGHT_X + SIDE + PAD;
export const HEIGHT = BOARD_Y + BOARD_H + PAD;

const C = {
  bg: '#0d0f1e',
  panel: '#151833',
  grid: 'rgba(255,255,255,0.045)',
  text: '#e6e8ff',
  dim: '#8a8fb8',
  accent: '#7aa2ff',
};
const FONT = '"Segoe UI", system-ui, sans-serif';

export class Renderer {
  private ctx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = WIDTH * dpr;
    canvas.height = HEIGHT * dpr;
    canvas.style.width = `${WIDTH}px`;
    canvas.style.height = `${HEIGHT}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D not supported');
    ctx.scale(dpr, dpr);
    this.ctx = ctx;
  }

  draw(game: Game, highScore: number, muted: boolean): void {
    const c = this.ctx;
    c.fillStyle = C.bg;
    c.fillRect(0, 0, WIDTH, HEIGHT);
    this.drawBoard(game);
    this.drawLeftPanel(game, highScore, muted);
    this.drawRightPanel(game);
    this.drawOverlay(game);
  }

  private drawBoard(game: Game): void {
    const c = this.ctx;
    this.panel(BOARD_X, BOARD_Y, BOARD_W, BOARD_H);

    c.strokeStyle = C.grid;
    c.lineWidth = 1;
    c.beginPath();
    for (let x = 1; x < COLS; x++) {
      c.moveTo(BOARD_X + x * CELL + 0.5, BOARD_Y);
      c.lineTo(BOARD_X + x * CELL + 0.5, BOARD_Y + BOARD_H);
    }
    for (let y = 1; y < VISIBLE_ROWS; y++) {
      c.moveTo(BOARD_X, BOARD_Y + y * CELL + 0.5);
      c.lineTo(BOARD_X + BOARD_W, BOARD_Y + y * CELL + 0.5);
    }
    c.stroke();

    const progress = game.state === 'clearing' ? 1 - game.clearTimer / CLEAR_DURATION : 0;
    for (let r = HIDDEN_ROWS; r < ROWS; r++) {
      const py = BOARD_Y + (r - HIDDEN_ROWS) * CELL;
      if (game.clearingRows.includes(r)) {
        const w = BOARD_W * (1 - progress);
        c.fillStyle = `rgba(255,255,255,${0.9 * (1 - progress)})`;
        c.fillRect(BOARD_X + (BOARD_W - w) / 2, py + 2, w, CELL - 4);
        continue;
      }
      for (let col = 0; col < COLS; col++) {
        const v = game.grid[r][col];
        if (v) this.cell(BOARD_X + col * CELL, py, CELL, PIECES[v - 1].color);
      }
    }

    const p = game.active;
    if (p && (game.state === 'playing' || game.state === 'paused')) {
      const color = PIECES[p.type].color;
      const gy = game.ghostY();
      forEachCell(p.matrix, (r, col) => {
        const row = gy + r - HIDDEN_ROWS;
        if (row >= 0) this.ghost(BOARD_X + (p.x + col) * CELL, BOARD_Y + row * CELL, color);
      });
      forEachCell(p.matrix, (r, col) => {
        const row = p.y + r - HIDDEN_ROWS;
        if (row >= 0) this.cell(BOARD_X + (p.x + col) * CELL, BOARD_Y + row * CELL, CELL, color);
      });
    }
  }

  private drawLeftPanel(game: Game, highScore: number, muted: boolean): void {
    const x = PAD;
    this.panel(x, BOARD_Y, SIDE, 110);
    this.text('HOLD', x + 14, BOARD_Y + 24, 13, C.dim);
    if (game.holdType !== null) {
      this.mini(game.holdType, x + SIDE / 2, BOARD_Y + 68, 22, game.canHold ? 1 : 0.35);
    }

    const stats: Array<[string, string]> = [
      ['SCORE', game.score.toLocaleString()],
      ['LEVEL', String(game.level)],
      ['LINES', String(game.lines)],
      ['BEST', Math.max(highScore, game.score).toLocaleString()],
    ];
    const top = BOARD_Y + 130;
    this.panel(x, top, SIDE, stats.length * 58 + 12);
    stats.forEach(([label, value], i) => {
      const y = top + 26 + i * 58;
      this.text(label, x + 14, y, 12, C.dim);
      this.text(value, x + 14, y + 26, 22, C.text, 'left', 700);
    });

    this.text(muted ? 'Sound off (M)' : 'Sound on (M)', x + 14, BOARD_Y + BOARD_H - 6, 12, C.dim);
  }

  private drawRightPanel(game: Game): void {
    const h = 400;
    this.panel(RIGHT_X, BOARD_Y, SIDE, h);
    this.text('NEXT', RIGHT_X + 14, BOARD_Y + 24, 13, C.dim);
    if (game.state === 'menu') return;
    game.queue.forEach((type, i) => {
      const size = i === 0 ? 24 : 18;
      const cy = i === 0 ? BOARD_Y + 78 : BOARD_Y + 150 + (i - 1) * 64;
      this.mini(type, RIGHT_X + SIDE / 2, cy, size, i === 0 ? 1 : 0.75);
    });
  }

  private drawOverlay(game: Game): void {
    if (game.state === 'playing' || game.state === 'clearing') return;
    const c = this.ctx;
    const cx = BOARD_X + BOARD_W / 2;
    c.fillStyle = 'rgba(8, 9, 20, 0.82)';
    c.fillRect(BOARD_X, BOARD_Y, BOARD_W, BOARD_H);

    if (game.state === 'menu') {
      this.text('BLOCKFALL', cx, 170, 40, C.accent, 'center', 800);
      this.text('Press Enter to start', cx, 215, 16, C.text, 'center');
      const controls: Array<[string, string]> = [
        ['← →', 'Move'],
        ['↓', 'Soft drop'],
        ['↑ / X', 'Rotate'],
        ['Z', 'Rotate back'],
        ['Space', 'Hard drop'],
        ['C / Shift', 'Hold'],
        ['P / Esc', 'Pause'],
        ['M', 'Mute'],
      ];
      controls.forEach(([key, action], i) => {
        const y = 290 + i * 30;
        this.text(key, cx - 12, y, 14, C.text, 'right', 700);
        this.text(action, cx + 12, y, 14, C.dim, 'left');
      });
    } else if (game.state === 'paused') {
      this.text('PAUSED', cx, 300, 36, C.text, 'center', 800);
      this.text('Press P to resume', cx, 340, 15, C.dim, 'center');
    } else if (game.state === 'gameover') {
      this.text('GAME OVER', cx, 270, 36, '#f2777a', 'center', 800);
      this.text(`Score ${game.score.toLocaleString()}`, cx, 315, 20, C.text, 'center', 600);
      this.text('Press Enter to play again', cx, 360, 15, C.dim, 'center');
    }
  }

  private panel(x: number, y: number, w: number, h: number): void {
    const c = this.ctx;
    c.fillStyle = C.panel;
    c.beginPath();
    c.roundRect(x, y, w, h, 8);
    c.fill();
  }

  private cell(x: number, y: number, size: number, color: string, alpha = 1): void {
    const c = this.ctx;
    c.globalAlpha = alpha;
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x + 1, y + 1, size - 2, size - 2, size * 0.15);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.28)';
    c.fillRect(x + 3, y + 3, size - 6, size * 0.16);
    c.fillStyle = 'rgba(0,0,0,0.18)';
    c.fillRect(x + 3, y + size - 3 - size * 0.12, size - 6, size * 0.12);
    c.globalAlpha = 1;
  }

  private ghost(x: number, y: number, color: string): void {
    const c = this.ctx;
    c.globalAlpha = 0.45;
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.beginPath();
    c.roundRect(x + 2, y + 2, CELL - 4, CELL - 4, 4);
    c.stroke();
    c.globalAlpha = 1;
  }

  /** Draws a piece centred on (cx, cy), used for hold and next previews. */
  private mini(type: number, cx: number, cy: number, size: number, alpha: number): void {
    const m = PIECES[type].matrix;
    let minR = Infinity, maxR = -Infinity, minC = Infinity, maxC = -Infinity;
    forEachCell(m, (r, c) => {
      minR = Math.min(minR, r); maxR = Math.max(maxR, r);
      minC = Math.min(minC, c); maxC = Math.max(maxC, c);
    });
    const x0 = cx - ((maxC - minC + 1) * size) / 2;
    const y0 = cy - ((maxR - minR + 1) * size) / 2;
    forEachCell(m, (r, c) => {
      this.cell(x0 + (c - minC) * size, y0 + (r - minR) * size, size, PIECES[type].color, alpha);
    });
  }

  private text(
    s: string, x: number, y: number, size: number, color: string,
    align: CanvasTextAlign = 'left', weight = 600,
  ): void {
    const c = this.ctx;
    c.font = `${weight} ${size}px ${FONT}`;
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = 'alphabetic';
    c.fillText(s, x, y);
  }
}
