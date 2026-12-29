import type { GameEvent } from './game';

/** Tiny synthesized sound effects; no audio files needed. */
export class Sfx {
  muted = false;
  private ctx: AudioContext | null = null;

  play(e: GameEvent): void {
    if (this.muted) return;
    switch (e) {
      case 'move': return this.tone(220, 0.03, 'square', 0.02);
      case 'rotate': return this.tone(330, 0.04, 'square', 0.03);
      case 'lock': return this.tone(140, 0.06, 'triangle', 0.06);
      case 'harddrop': return this.tone(180, 0.1, 'triangle', 0.08, 60);
      case 'hold': return this.tone(440, 0.06, 'sine', 0.05, 660);
      case 'clear': return this.tone(523, 0.18, 'square', 0.05, 784);
      case 'quad':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.12, 'square', 0.05, undefined, i * 0.07));
        return;
      case 'levelup':
        [392, 523, 659].forEach((f, i) => this.tone(f, 0.12, 'sine', 0.06, undefined, i * 0.09));
        return;
      case 'gameover': return this.tone(330, 0.8, 'sawtooth', 0.05, 80);
    }
  }

  private tone(
    freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0,
  ): void {
    try {
      this.ctx ??= new AudioContext();
    } catch {
      return;
    }
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }
}
