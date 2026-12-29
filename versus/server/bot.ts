import { findBestPlacement } from '../shared/ai';
import { BOT_AVATAR } from '../shared/avatars';
import { BOARD_SEND_INTERVAL } from '../shared/config';
import { Engine } from '../shared/engine';
import type { MatchStart, ServerEvent, ServerPayload } from '../shared/protocol';
import type { Match, Participant } from './match';

const TICK = 50;
const NAMES = ['Ada', 'Bolt', 'Cleo', 'Dash', 'Echo', 'Flux', 'Gizmo', 'Hex', 'Ion', 'Juno'];
let counter = 0;

/** A server-side opponent that plays with the same engine as humans. */
export class Bot implements Participant {
  readonly bot = true;
  readonly avatar = BOT_AVATAR;
  readonly id = `bot-${++counter}`;
  readonly name = `Bot ${NAMES[counter % NAMES.length]}`;
  private match: Match | null = null;
  private engine: Engine | null = null;
  private loop: ReturnType<typeof setInterval> | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private think = 0;
  private sendTimer = 0;

  /** thinkMs: average time per piece; lower is harder. */
  constructor(private thinkMs = 800) {}

  bind(match: Match): void {
    this.match = match;
  }

  deliver<E extends ServerEvent>(event: E, data: ServerPayload<E>): void {
    if (event === 'match:start') this.begin(data as MatchStart);
    else if (event === 'game:garbage') {
      const g = data as ServerPayload<'game:garbage'>;
      this.engine?.receiveGarbage(g.lines, g.hole);
    } else if (event === 'match:end') this.stop();
  }

  private begin(start: MatchStart): void {
    const engine = new Engine(start.seed);
    engine.events = {
      attack: (lines) => this.match?.onAttack(this.id, lines),
      topout: () => {
        this.sendBoard();
        this.match?.onTopout(this.id);
        this.stop();
      },
    };
    this.engine = engine;
    this.startTimer = setTimeout(() => {
      engine.start();
      this.loop = setInterval(() => this.tick(), TICK);
    }, start.countdown);
  }

  private tick(): void {
    const e = this.engine;
    if (!e || !e.alive) return;
    e.update(TICK);
    this.think += TICK;
    if (this.think >= this.thinkMs && e.active) {
      this.think = Math.random() * 300 - 150;
      const best = findBestPlacement(e.grid, e.active.matrix, e.active.y);
      if (best) {
        e.active.matrix = best.matrix;
        e.active.x = best.x;
      }
      e.hardDrop();
    }
    this.sendTimer += TICK;
    if (this.sendTimer >= BOARD_SEND_INTERVAL) {
      this.sendTimer = 0;
      this.sendBoard();
    }
  }

  private sendBoard(): void {
    if (this.engine) this.match?.onBoard(this.id, this.engine.snapshot());
  }

  private stop(): void {
    if (this.loop) clearInterval(this.loop);
    if (this.startTimer) clearTimeout(this.startTimer);
    this.loop = this.startTimer = null;
  }
}
