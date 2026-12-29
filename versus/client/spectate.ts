import { COLS, VISIBLE_ROWS } from '../shared/board';
import { COUNTDOWN_MS } from '../shared/config';
import type { PlayerInfo, WatchBegin } from '../shared/protocol';
import { on, socket } from './net';
import { ATTACK_MS, type BoardView, FX_MS, type FlyingAttack, MatchRenderer } from './render';

const EMPTY = '0'.repeat(VISIBLE_ROWS * COLS);

/** Shows someone else's match: every board comes from the server, nothing is played here. */
export class SpectatorView {
  private renderer: MatchRenderer;
  private views = new Map<string, BoardView>();
  private left: BoardView[];
  private right: BoardView[];
  private countdown: number;
  private elapsed: number;
  private finished = false;
  private offs: Array<() => void> = [];
  private attacks: Array<Omit<FlyingAttack, 't'> & { age: number }> = [];

  get isOver(): boolean {
    return this.finished;
  }

  constructor(
    private canvas: HTMLCanvasElement,
    readonly begin: WatchBegin,
    private onLeave: () => void,
  ) {
    const toView = (p: PlayerInfo): BoardView => {
      const b = begin.boards[p.id];
      const v: BoardView = {
        id: p.id, name: p.name, avatar: p.avatar, isMe: false,
        cells: b?.cells ?? EMPTY, pending: b?.pending ?? 0, next: b?.next ?? [], score: b?.score ?? 0,
        alive: !begin.eliminated.includes(p.id), sentFx: 0, hitFx: 0,
      };
      this.views.set(p.id, v);
      return v;
    };
    this.left = begin.teams[0].map(toView);
    this.right = begin.teams.slice(1).flat().map(toView);
    this.renderer = new MatchRenderer(canvas, this.left.length, this.right.length);
    this.countdown = Math.max(0, COUNTDOWN_MS - begin.elapsed);
    this.elapsed = Math.max(0, begin.elapsed - COUNTDOWN_MS);

    this.offs.push(
      on('game:board', ({ id, board }) => {
        const v = this.views.get(id);
        if (!v) return;
        v.cells = board.cells;
        v.pending = board.pending;
        v.next = board.next;
        v.score = board.score;
      }),
      on('game:attack', ({ from, to, lines, hole }) => {
        const a = this.views.get(from);
        if (a) a.sentFx = FX_MS;
        this.attacks.push({ from, to, lines, hole, age: 0 });
      }),
      on('game:eliminated', ({ id }) => {
        const v = this.views.get(id);
        if (v) v.alive = false;
      }),
    );

    window.addEventListener('resize', this.onResize);
    canvas.addEventListener('click', this.onClick);
    canvas.addEventListener('mousemove', this.onMouseMove);
  }

  private readonly onResize = () => this.renderer.fit();
  private readonly onClick = (e: MouseEvent) => {
    if (this.renderer.hitsMenu(e.clientX, e.clientY)) this.onLeave();
  };
  private readonly onMouseMove = (e: MouseEvent) => {
    this.canvas.style.cursor = this.renderer.hitsMenu(e.clientX, e.clientY) ? 'pointer' : 'default';
  };

  finish(): void {
    this.finished = true;
  }

  /** Display name of each team, e.g. "Ana + Ben". */
  teamNames(): [string, string] {
    const names = (vs: BoardView[]) => vs.map((v) => v.name).join(' + ');
    return [names(this.left), names(this.right)];
  }

  dispose(): void {
    this.offs.forEach((off) => off());
    window.removeEventListener('resize', this.onResize);
    this.canvas.removeEventListener('click', this.onClick);
    this.canvas.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.style.cursor = 'default';
  }

  frame(dt: number): void {
    dt = Math.min(dt, 250);
    for (const v of this.views.values()) {
      v.sentFx = Math.max(0, v.sentFx - dt);
      v.hitFx = Math.max(0, v.hitFx - dt);
    }
    for (const a of this.attacks) {
      a.age += dt;
      if (a.age >= ATTACK_MS) {
        const target = this.views.get(a.to);
        if (target) target.hitFx = FX_MS;
      }
    }
    this.attacks = this.attacks.filter((a) => a.age < ATTACK_MS);
    if (!this.finished) {
      if (this.countdown > 0) this.countdown = Math.max(0, this.countdown - dt);
      else this.elapsed += dt;
    }
    const alive = (vs: BoardView[]) => vs.filter((v) => v.alive).length;
    this.renderer.draw({
      engine: null,
      menuLabel: 'LEAVE',
      standing: [alive(this.left), alive(this.right)],
      left: this.left,
      right: this.right,
      title: `${this.begin.mode.toUpperCase()} MATCH`,
      elapsed: this.elapsed,
      countdown: this.countdown,
      connected: socket.connected,
      attacks: this.attacks.map(({ age, ...a }) => ({ ...a, t: age / ATTACK_MS })),
    });
  }
}
