import { COLS, GARBAGE, HIDDEN_ROWS, ROWS, VISIBLE_ROWS, forEachCell } from '../shared/board';
import type { Engine } from '../shared/engine';
import { GARBAGE_DELAY } from '../shared/config';
import { PIECES } from '../shared/pieces';
import { drawAvatar } from './avatar';

/** One player's board as shown on screen. Your own board is drawn from the engine instead of `cells`. */
export interface BoardView {
  id: string;
  name: string;
  avatar: string;
  isMe: boolean;
  cells: string;
  pending: number;
  /** Upcoming pieces, drawn in a strip above the board. */
  next: number[];
  score: number;
  alive: boolean;
  /** ms left on the "just attacked" and "just got hit" highlights. */
  sentFx: number;
  hitFx: number;
}

/** Garbage rows on their way from one board to another. */
export interface FlyingAttack {
  from: string;
  to: string;
  lines: number;
  hole: number;
  /** 0 when sent, 1 when it lands. */
  t: number;
}

export interface MatchFrame {
  /** Your own game, or null when spectating. */
  engine: Engine | null;
  /** Text on the button under the centre column (default MENU). */
  menuLabel?: string;
  /** Spectators only: how many players are left on each side. */
  standing?: [number, number];
  left: BoardView[];
  right: BoardView[];
  title: string;
  elapsed: number;
  countdown: number;
  connected: boolean;
  attacks: FlyingAttack[];
}

export const FX_MS = 400;
/** How long sent rows take to fly to their target: the moment they land in the game. */
export const ATTACK_MS = GARBAGE_DELAY;

const CELL = 26;
const BW = COLS * CELL;
const BH = VISIBLE_ROWS * CELL;
const PAD = 32;
const GAP = 30;
const CENTER = 170;
const HEADER = 58;
const NAME_Y = HEADER + 40;
const STRIP_Y = HEADER + 54;
const STRIP_H = 42;
const BOARD_Y = STRIP_Y + STRIP_H + 14;
const SCORE_Y = BOARD_Y + BH + 30;
const HEIGHT = SCORE_Y + 24;

/** Team colours for blocks, names and board frames: your team (left) green, opponents (right) purple. */
export const TEAM_COLORS = ['#5fd0a0', '#b18cf2'] as const;

/** Matches the page theme in style.css. */
const C = {
  card: 'rgba(29, 31, 38, 0.82)',
  cardEdge: 'rgba(255, 255, 255, 0.08)',
  board: '#0b0d12',
  boardEdge: '#1a1d25',
  grid: 'rgba(255,255,255,0.05)',
  box: 'rgba(255, 255, 255, 0.045)',
  boxEdge: 'rgba(255, 255, 255, 0.09)',
  text: '#f3f4f7',
  dim: '#9da2ae',
  line: 'rgba(255, 255, 255, 0.08)',
  garbage: '#5b6170',
  hit: '#ff6b7a',
  sent: '#f3f4f7',
  online: '#5fd0a0',
  offline: '#ff6b7a',
};
const FONT = '"Outfit Variable", "Segoe UI", system-ui, sans-serif';

interface Rect { x: number; y: number; w: number; h: number }

/**
 * Layout, as in the reference design:
 *   header: title ............................ ● CONNECTED
 *   [your team boards]  [timer / next / hold / VS / combo / menu]  [opponent boards]
 * Each board has the player's name above it and their score below.
 */
export class MatchRenderer {
  readonly width: number;
  readonly height = HEIGHT;
  private ctx: CanvasRenderingContext2D;
  private scale = 1;
  private leftX: number[];
  private rightX: number[];
  private centerX: number;
  private menuRect: Rect;

  constructor(private canvas: HTMLCanvasElement, leftCount: number, rightCount: number) {
    this.leftX = Array.from({ length: leftCount }, (_, i) => PAD + i * (BW + GAP));
    const centerStart = PAD + leftCount * (BW + GAP);
    this.centerX = centerStart + CENTER / 2;
    const rightStart = centerStart + CENTER + GAP;
    this.rightX = Array.from({ length: rightCount }, (_, i) => rightStart + i * (BW + GAP));
    this.width = rightStart + rightCount * (BW + GAP) - GAP + PAD;
    this.menuRect = { x: this.centerX - 62, y: BOARD_Y + BH - 50, w: 124, h: 42 };

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D not supported');
    this.ctx = ctx;
    this.fit();
  }

  /** Scales the whole layout to fit the window (call on resize). */
  fit(): void {
    const s = Math.min(1.35, (window.innerWidth - 16) / this.width, (window.innerHeight - 16) / this.height);
    this.scale = Math.max(0.3, s);
    const dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = `${Math.round(this.width * this.scale)}px`;
    this.canvas.style.height = `${Math.round(this.height * this.scale)}px`;
    this.canvas.width = Math.round(this.width * this.scale * dpr);
    this.canvas.height = Math.round(this.height * this.scale * dpr);
    this.ctx.setTransform(this.scale * dpr, 0, 0, this.scale * dpr, 0, 0);
  }

  /** True if a mouse event position lands on the MENU button. */
  hitsMenu(clientX: number, clientY: number): boolean {
    const r = this.canvas.getBoundingClientRect();
    const x = (clientX - r.left) / this.scale;
    const y = (clientY - r.top) / this.scale;
    const m = this.menuRect;
    return x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h;
  }

  draw(f: MatchFrame): void {
    const c = this.ctx;
    // Transparent around a translucent card, so the page's glow shows through.
    c.clearRect(0, 0, this.width, this.height);
    c.fillStyle = C.card;
    c.strokeStyle = C.cardEdge;
    c.lineWidth = 1;
    c.beginPath();
    c.roundRect(4.5, 4.5, this.width - 9, this.height - 9, 22);
    c.fill();
    c.stroke();

    this.header(f);
    f.left.forEach((v, i) => this.board(v, this.leftX[i], TEAM_COLORS[0], f));
    f.right.forEach((v, i) => this.board(v, this.rightX[i], TEAM_COLORS[1], f));
    this.center(f);
    for (const a of f.attacks) this.flyingRows(a, f);
  }

  private boardX(id: string, f: MatchFrame): { x: number; team: string } | null {
    const l = f.left.findIndex((v) => v.id === id);
    if (l >= 0) return { x: this.leftX[l], team: TEAM_COLORS[0] };
    const r = f.right.findIndex((v) => v.id === id);
    if (r >= 0) return { x: this.rightX[r], team: TEAM_COLORS[1] };
    return null;
  }

  /**
   * Draws the sent garbage rows (with their gap) sliding along the bottom, from the
   * bottom of the attacker's board to the bottom of the target's board, with a short trail.
   */
  private flyingRows(a: FlyingAttack, f: MatchFrame): void {
    const from = this.boardX(a.from, f);
    const to = this.boardX(a.to, f);
    if (!from || !to) return;
    const size = 13;
    const w = COLS * size;
    const h = a.lines * size;
    const sx = from.x + BW / 2;
    const sy = BOARD_Y + BH - h / 2 - 4;
    const ex = to.x + BW / 2;
    const ey = BOARD_Y + BH - h / 2 - 4;
    const cx = (sx + ex) / 2;
    const cy = sy; // straight line: start, control and end all sit at the bottom
    const point = (t: number) => {
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; // ease in-out
      const u = 1 - e;
      return { x: u * u * sx + 2 * u * e * cx + e * e * ex, y: u * u * sy + 2 * u * e * cy + e * e * ey };
    };
    const c = this.ctx;
    const draw = (t: number, alpha: number) => {
      if (t < 0) return;
      const p = point(t);
      const scale = 1;
      const cw = size * scale;
      const x0 = p.x - (w * scale) / 2;
      const y0 = p.y - (h * scale) / 2;
      for (let r = 0; r < a.lines; r++) {
        for (let col = 0; col < COLS; col++) {
          if (col !== a.hole) this.cell(x0 + col * cw, y0 + r * cw, cw, '#a7acb8', alpha);
        }
      }
    };
    for (let k = 4; k >= 1; k--) draw(a.t - k * 0.035, 0.12 * (5 - k));
    c.save();
    c.shadowColor = from.team;
    c.shadowBlur = 18;
    draw(a.t, 1);
    c.restore();
    const p = point(a.t);
    this.text(`+${a.lines}`, p.x, p.y - h / 2 - 12, 20, from.team, 'center', 800);
  }

  private header(f: MatchFrame): void {
    const c = this.ctx;
    // Wordmark as on the pages: BLOCKFALL, then VERSUS in a green-to-purple gradient.
    this.text('BLOCKFALL ', PAD - 6, 38, 20, C.text, 'left', 800);
    c.font = `800 20px ${FONT}`;
    const bw = c.measureText('BLOCKFALL ').width;
    const vw = c.measureText('VERSUS').width;
    const grad = c.createLinearGradient(PAD - 6 + bw, 0, PAD - 6 + bw + vw, 0);
    grad.addColorStop(0, TEAM_COLORS[0]);
    grad.addColorStop(1, TEAM_COLORS[1]);
    c.fillStyle = grad;
    c.fillText('VERSUS', PAD - 6 + bw, 38);
    const color = f.connected ? C.online : C.offline;
    const label = f.connected ? 'CONNECTED' : 'OFFLINE';
    this.text(label, this.width - PAD + 6, 37, 12, color, 'right', 600);
    c.font = `600 12px ${FONT}`;
    const w = c.measureText(label).width;
    c.fillStyle = color;
    c.beginPath();
    c.arc(this.width - PAD + 6 - w - 10, 33, 3.5, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = C.line;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(PAD - 6, HEADER);
    c.lineTo(this.width - PAD + 6, HEADER);
    c.stroke();
  }

  private board(v: BoardView, x: number, team: string, f: MatchFrame): void {
    const c = this.ctx;
    const cx = x + BW / 2;
    // Avatar + name, centred together above the board.
    const label = v.isMe ? `${v.name.toUpperCase()} (YOU)` : v.name.toUpperCase();
    c.font = `700 17px ${FONT}`;
    const AV = 28;
    const total = AV + 8 + c.measureText(label).width;
    const left = cx - total / 2;
    drawAvatar(c, v.name, v.avatar, left + AV / 2, NAME_Y - 6, AV);
    this.text(label, left + AV + 8, NAME_Y, 17, team, 'left', 700);
    this.nextStrip(v.next, x);

    // Frame in the team colour with a soft glow.
    c.save();
    c.shadowColor = team;
    c.shadowBlur = 16;
    c.globalAlpha = 0.9;
    c.fillStyle = C.boardEdge;
    c.strokeStyle = team;
    c.lineWidth = 2;
    c.beginPath();
    c.roundRect(x - 4, BOARD_Y - 4, BW + 8, BH + 8, 10);
    c.fill();
    c.stroke();
    c.restore();
    c.fillStyle = C.board;
    c.fillRect(x, BOARD_Y, BW, BH);
    c.strokeStyle = C.grid;
    c.lineWidth = 1;
    c.beginPath();
    for (let i = 1; i < COLS; i++) {
      c.moveTo(x + i * CELL + 0.5, BOARD_Y);
      c.lineTo(x + i * CELL + 0.5, BOARD_Y + BH);
    }
    for (let i = 1; i < VISIBLE_ROWS; i++) {
      c.moveTo(x, BOARD_Y + i * CELL + 0.5);
      c.lineTo(x + BW, BOARD_Y + i * CELL + 0.5);
    }
    c.stroke();

    // Landed blocks share the team colour; garbage rows are grey. The falling piece keeps its shape colour.
    const fill = (val: number) => (val === GARBAGE ? C.garbage : team);
    if (v.isMe && f.engine) {
      const e = f.engine;
      for (let r = HIDDEN_ROWS; r < ROWS; r++) {
        for (let col = 0; col < COLS; col++) {
          const val = e.grid[r][col];
          if (val) this.cell(x + col * CELL, BOARD_Y + (r - HIDDEN_ROWS) * CELL, CELL, fill(val));
        }
      }
      const p = e.active;
      if (p && e.alive) {
        const color = PIECES[p.type].color;
        forEachCell(p.matrix, (r, col) => {
          const row = p.y + r - HIDDEN_ROWS;
          if (row >= 0) this.cell(x + (p.x + col) * CELL, BOARD_Y + row * CELL, CELL, color);
        });
      }
      this.ownMeter(e, x);
    } else {
      for (let r = 0; r < VISIBLE_ROWS; r++) {
        for (let col = 0; col < COLS; col++) {
          const code = v.cells.charCodeAt(r * COLS + col);
          const px = x + col * CELL;
          const py = BOARD_Y + r * CELL;
          if (code >= 97) this.cell(px, py, CELL, PIECES[code - 97].color); // falling piece
          else if (code > 48) this.cell(px, py, CELL, fill(code - 48));
        }
      }
      if (v.pending > 0) {
        const h = Math.min(BH, v.pending * CELL);
        c.fillStyle = '#ff4d5e';
        c.fillRect(x - 12, BOARD_Y + BH - h, 5, h);
      }
    }

    if (v.hitFx > 0) this.border(x, BOARD_Y, BW, BH, C.hit, v.hitFx / FX_MS);
    if (v.sentFx > 0) this.border(x, BOARD_Y, BW, BH, C.sent, v.sentFx / FX_MS);

    if ((v.isMe || !f.engine) && f.countdown > 0) {
      this.shade(x, BOARD_Y, BW, BH, 0.55);
      this.text(String(Math.ceil(f.countdown / 1000)), cx, BOARD_Y + BH / 2 + 32, 96, C.text, 'center', 800);
    } else if (!v.alive) {
      // Blocks keep their colours; only a small label marks the player as out.
      const c2 = this.ctx;
      c2.fillStyle = 'rgba(10, 11, 14, 0.85)';
      c2.beginPath();
      c2.roundRect(cx - 62, BOARD_Y + BH / 2 - 28, 124, 52, 10);
      c2.fill();
      this.text('OUT', cx, BOARD_Y + BH / 2 + 10, 34, C.hit, 'center', 800);
    }

    this.text(`SCORE: ${v.score.toLocaleString()}`, cx, SCORE_Y, 16, C.dim, 'center', 600);
  }

  /** The player's next piece, in a strip just above their board. */
  private nextStrip(next: number[], x: number): void {
    this.box(x, STRIP_Y, BW, STRIP_H);
    this.text('NEXT', x + 12, STRIP_Y + STRIP_H / 2 + 5, 12, C.dim, 'left', 600);
    if (next.length > 0) this.mini(next[0], x + BW / 2, STRIP_Y + STRIP_H / 2, 15, 1, PIECES[next[0]].color);
  }

  /** Incoming garbage on your board: orange while it can be cancelled, red once ready to rise. */
  private ownMeter(e: Engine, x: number): void {
    const c = this.ctx;
    let y = BOARD_Y + BH;
    for (const g of e.pending) {
      const h = Math.min(g.lines * CELL, y - BOARD_Y);
      y -= h;
      c.fillStyle = g.timer <= 0 ? '#ff4d5e' : '#f9a957';
      c.fillRect(x - 12, y + 1, 5, h - 2);
      if (y <= BOARD_Y) break;
    }
  }

  private center(f: MatchFrame): void {
    const c = this.ctx;
    const cx = this.centerX;
    const e = f.engine;

    this.text(f.title, cx, BOARD_Y + 14, 13, C.dim, 'center', 500);
    const secs = Math.floor(f.elapsed / 1000);
    const clock = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
    this.text(clock, cx, BOARD_Y + 54, 32, C.text, 'center', 800);

    if (e) {
      this.box(cx - 62, BOARD_Y + 90, 124, 110);
      this.text('HOLD', cx, BOARD_Y + 114, 13, C.dim, 'center', 500);
      if (e.holdType !== null) {
        this.mini(e.holdType, cx, BOARD_Y + 155, 20, e.canHold ? 1 : 0.35, PIECES[e.holdType].color);
      }
    } else {
      this.box(cx - 62, BOARD_Y + 90, 124, 110);
      this.text('👁', cx, BOARD_Y + 140, 28, C.text, 'center', 500);
      this.text('SPECTATING', cx, BOARD_Y + 178, 13, C.dim, 'center', 700);
    }

    this.text('VS', cx, BOARD_Y + 334, 40, C.text, 'center', 800);

    if (e) {
      this.text('COMBO', cx, BOARD_Y + 384, 13, C.dim, 'center', 500);
      this.text(`×${e.combo}`, cx, BOARD_Y + 424, 34, e.combo > 0 ? TEAM_COLORS[0] : C.dim, 'center', 800);
      this.text(`LEVEL ${e.level}`, cx, BOARD_Y + 452, 12, C.dim, 'center', 500);
    } else if (f.standing) {
      this.text('PLAYERS LEFT', cx, BOARD_Y + 384, 13, C.dim, 'center', 500);
      this.text(`${f.standing[0]}`, cx - 30, BOARD_Y + 424, 34, TEAM_COLORS[0], 'center', 800);
      this.text(':', cx, BOARD_Y + 422, 30, C.dim, 'center', 800);
      this.text(`${f.standing[1]}`, cx + 30, BOARD_Y + 424, 34, TEAM_COLORS[1], 'center', 800);
    }

    const m = this.menuRect;
    c.fillStyle = C.box;
    c.strokeStyle = C.boxEdge;
    c.lineWidth = 1;
    c.beginPath();
    c.roundRect(m.x, m.y, m.w, m.h, 10);
    c.fill();
    c.stroke();
    this.text(f.menuLabel ?? 'MENU', cx, m.y + 27, 14, C.text, 'center', 600);
  }

  private box(x: number, y: number, w: number, h: number): void {
    const c = this.ctx;
    c.fillStyle = C.box;
    c.beginPath();
    c.roundRect(x, y, w, h, 12);
    c.fill();
  }

  private shade(x: number, y: number, w: number, h: number, alpha: number): void {
    this.ctx.fillStyle = `rgba(10, 11, 14, ${alpha})`;
    this.ctx.fillRect(x, y, w, h);
  }

  private border(x: number, y: number, w: number, h: number, color: string, alpha: number): void {
    const c = this.ctx;
    c.globalAlpha = Math.max(0, Math.min(1, alpha));
    c.strokeStyle = color;
    c.lineWidth = 3;
    c.strokeRect(x - 2.5, y - 2.5, w + 5, h + 5);
    c.globalAlpha = 1;
  }

  /** Block style from the reference: rounded tile with an inset square. */
  private cell(x: number, y: number, size: number, color: string, alpha = 1): void {
    const c = this.ctx;
    c.globalAlpha = alpha;
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x + 1.5, y + 1.5, size - 3, size - 3, 3);
    c.fill();
    const inset = size * 0.24;
    c.fillStyle = 'rgba(255,255,255,0.10)';
    c.fillRect(x + inset, y + inset, size - inset * 2, size - inset * 2);
    c.strokeStyle = 'rgba(0,0,0,0.30)';
    c.lineWidth = 1.5;
    c.strokeRect(x + inset, y + inset, size - inset * 2, size - inset * 2);
    c.globalAlpha = 1;
  }

  /** Draws a piece centred on (cx, cy). */
  private mini(type: number, cx: number, cy: number, size: number, alpha: number, color: string): void {
    const m = PIECES[type].matrix;
    let minR = Infinity, maxR = -Infinity, minC = Infinity, maxC = -Infinity;
    forEachCell(m, (r, c) => {
      minR = Math.min(minR, r); maxR = Math.max(maxR, r);
      minC = Math.min(minC, c); maxC = Math.max(maxC, c);
    });
    const x0 = cx - ((maxC - minC + 1) * size) / 2;
    const y0 = cy - ((maxR - minR + 1) * size) / 2;
    forEachCell(m, (r, c) => {
      this.cell(x0 + (c - minC) * size, y0 + (r - minR) * size, size, color, alpha);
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
