import { MODES, type Mode } from '../shared/config';

export interface FormedMatch {
  mode: Mode;
  teams: [string[], string[]];
}

/** First-come, first-served queues, one per mode. Skill rating comes later. */
export class Matchmaker {
  private queues: Record<Mode, string[]> = { '1v1': [], '2v2': [], '3v3': [] };

  join(id: string, mode: Mode): void {
    this.leave(id);
    this.queues[mode].push(id);
  }

  leave(id: string): boolean {
    for (const q of Object.values(this.queues)) {
      const i = q.indexOf(id);
      if (i >= 0) {
        q.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  modeOf(id: string): Mode | null {
    for (const mode of Object.keys(this.queues) as Mode[]) {
      if (this.queues[mode].includes(id)) return mode;
    }
    return null;
  }

  waiting(mode: Mode): readonly string[] {
    return this.queues[mode];
  }

  sizes(): Record<Mode, number> {
    return {
      '1v1': this.queues['1v1'].length,
      '2v2': this.queues['2v2'].length,
      '3v3': this.queues['3v3'].length,
    };
  }

  /** Removes and returns every match that can be filled right now. */
  takeMatches(): FormedMatch[] {
    const formed: FormedMatch[] = [];
    for (const mode of Object.keys(this.queues) as Mode[]) {
      const size = MODES[mode];
      const q = this.queues[mode];
      while (q.length >= size * 2) {
        const group = q.splice(0, size * 2);
        formed.push({
          mode,
          teams: [group.filter((_, i) => i % 2 === 0), group.filter((_, i) => i % 2 === 1)],
        });
      }
    }
    return formed;
  }
}
