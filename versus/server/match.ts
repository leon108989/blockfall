import { randomUUID } from 'node:crypto';
import { COLS } from '../shared/board';
import { ATTACK_TABLE, COUNTDOWN_MS, type Mode } from '../shared/config';
import type { BoardSnapshot, MatchEnd, ServerEvent, ServerPayload, WatchBegin } from '../shared/protocol';

/** Anyone who can receive match events: players and spectators. */
export type Deliver = <E extends ServerEvent>(event: E, data: ServerPayload<E>) => void;

export interface Participant {
  readonly id: string;
  readonly name: string;
  readonly avatar: string;
  readonly bot: boolean;
  /** Account id of a signed-in player; null or missing for guests and bots. */
  readonly userId?: number | null;
  deliver<E extends ServerEvent>(event: E, data: ServerPayload<E>): void;
  bind?(match: Match): void;
}

const MAX_ATTACK = Math.max(...ATTACK_TABLE);

/** One running game: routes attacks between teams and decides the winner. */
export class Match {
  readonly id = randomUUID();
  /** One random piece-order seed per player, so everyone gets different pieces. */
  readonly seeds = new Map<string, number>();
  ended = false;
  /** Winning team index once ended, or -1 for no winner. */
  winner = -1;

  private alive = new Set<string>();
  private connected = new Set<string>();
  private rotation = new Map<string, number>();
  private stats: MatchEnd['stats'] = {};
  private boards = new Map<string, BoardSnapshot>();
  private spectators = new Map<string, Deliver>();
  /** When the match started (the countdown included). */
  startedAt = Date.now();

  constructor(
    readonly mode: Mode,
    readonly teams: Participant[][],
    private onEnd: (m: Match) => void = () => {},
    private rng: () => number = Math.random,
  ) {
    for (const p of this.all()) {
      this.alive.add(p.id);
      if (!p.bot) this.connected.add(p.id);
      this.stats[p.id] = { lines: 0, sent: 0, score: 0 };
      let seed: number;
      do seed = Math.floor(Math.random() * 2 ** 31);
      while ([...this.seeds.values()].includes(seed));
      this.seeds.set(p.id, seed);
    }
  }

  start(): void {
    this.startedAt = Date.now();
    const teams = this.teams.map((t) => t.map(({ id, name, avatar, bot, userId }) => ({ id, name, avatar, bot, userId: userId ?? null })));
    this.teams.forEach((team, yourTeam) => {
      for (const p of team) {
        p.bind?.(this);
        p.deliver('match:start', {
          matchId: this.id, mode: this.mode, seed: this.seeds.get(p.id)!, teams, yourTeam, countdown: COUNTDOWN_MS,
        });
      }
    });
  }

  isAlive(id: string): boolean {
    return this.alive.has(id);
  }

  onBoard(id: string, board: BoardSnapshot): void {
    if (this.ended || !this.stats[id]) return;
    this.stats[id].lines = board.lines;
    this.stats[id].score = board.score;
    this.boards.set(id, board);
    for (const p of this.all()) if (p.id !== id) p.deliver('game:board', { id, board });
    for (const d of this.spectators.values()) d('game:board', { id, board });
  }

  /** Starts sending this match's events to a spectator; returns what they need to draw it now. */
  addSpectator(key: string, deliver: Deliver, title: string): WatchBegin | null {
    if (this.ended) return null;
    this.spectators.set(key, deliver);
    return {
      matchId: this.id,
      mode: this.mode,
      title,
      teams: this.teams.map((t) => t.map(({ id, name, avatar, bot, userId }) => ({ id, name, avatar, bot, userId: userId ?? null }))),
      boards: Object.fromEntries(this.boards),
      eliminated: this.all().filter((p) => !this.alive.has(p.id)).map((p) => p.id),
      elapsed: Date.now() - this.startedAt,
    };
  }

  removeSpectator(key: string): void {
    this.spectators.delete(key);
  }

  get spectatorCount(): number {
    return this.spectators.size;
  }

  onAttack(id: string, lines: number): void {
    if (this.ended || !this.alive.has(id)) return;
    if (!Number.isInteger(lines) || lines < 1 || lines > MAX_ATTACK) return;
    const myTeam = this.teamIndex(id);
    const targets = this.all().filter((p) => this.teamIndex(p.id) !== myTeam && this.alive.has(p.id));
    if (targets.length === 0) return;

    // Each attacker rotates through the opponents still alive.
    const turn = this.rotation.get(id) ?? 0;
    this.rotation.set(id, turn + 1);
    const target = targets[turn % targets.length];
    const hole = Math.floor(this.rng() * COLS);

    target.deliver('game:garbage', { from: id, lines, hole });
    this.broadcast('game:attack', { from: id, to: target.id, lines, hole });
    this.stats[id].sent += lines;
  }

  onTopout(id: string): void {
    if (this.ended || !this.alive.delete(id)) return;
    this.broadcast('game:eliminated', { id });
    this.checkEnd();
  }

  /** A human left or disconnected: counts as a top-out. */
  onLeave(id: string): void {
    this.connected.delete(id);
    this.onTopout(id);
    if (!this.ended && this.connected.size === 0) this.finish(-1);
  }

  private checkEnd(): void {
    const standing = this.teams
      .map((team, i) => (team.some((p) => this.alive.has(p.id)) ? i : -1))
      .filter((i) => i >= 0);
    if (standing.length <= 1) this.finish(standing[0] ?? -1);
  }

  /** Lines, rows sent and score per player id. */
  results(): MatchEnd['stats'] {
    return this.stats;
  }

  private finish(winner: number): void {
    this.ended = true;
    this.winner = winner;
    this.broadcast('match:end', { winner, stats: this.stats });
    this.spectators.clear();
    this.onEnd(this);
  }

  private all(): Participant[] {
    return this.teams.flat();
  }

  private teamIndex(id: string): number {
    return this.teams.findIndex((t) => t.some((p) => p.id === id));
  }

  private broadcast<E extends ServerEvent>(event: E, data: ServerPayload<E>): void {
    for (const p of this.all()) p.deliver(event, data);
    for (const d of this.spectators.values()) d(event, data);
  }
}
