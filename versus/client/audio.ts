export type Sound =
  | 'move' | 'rotate' | 'lock' | 'clear' | 'attack' | 'incoming' | 'garbage' | 'topout'
  | 'countdown' | 'go' | 'win' | 'lose';

/** Tiny synthesized sound effects; no audio files needed. */
export class Sfx {
  muted = localStorage.getItem('versus.muted') === '1';
  private ctx: AudioContext | null = null;

  setMuted(muted: boolean): void {
    this.muted = muted;
    localStorage.setItem('versus.muted', muted ? '1' : '0');
  }

  toggle(): void {
    this.muted = !this.muted;
    localStorage.setItem('versus.muted', this.muted ? '1' : '0');
  }

  play(s: Sound): void {
    if (this.muted) return;
    switch (s) {
      case 'move': return this.tone(220, 0.03, 'square', 0.015);
      case 'rotate': return this.tone(330, 0.04, 'square', 0.025);
      case 'lock': return this.tone(140, 0.06, 'triangle', 0.05);
      case 'clear': return this.tone(523, 0.15, 'square', 0.04, 784);
      case 'attack':
        [523, 784, 1047].forEach((f, i) => this.tone(f, 0.1, 'square', 0.045, undefined, i * 0.05));
        return;
      case 'incoming': return this.tone(196, 0.25, 'sawtooth', 0.05, 98);
      case 'garbage': return this.tone(110, 0.15, 'triangle', 0.08, 70);
      case 'topout': return this.tone(330, 0.7, 'sawtooth', 0.05, 80);
      case 'countdown': return this.tone(440, 0.12, 'sine', 0.06);
      case 'go': return this.tone(880, 0.25, 'sine', 0.07);
      case 'win':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.18, 'square', 0.05, undefined, i * 0.12));
        return;
      case 'lose':
        [392, 330, 262].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.06, undefined, i * 0.18));
        return;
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
