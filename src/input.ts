import type { Game } from './game';

const DAS = 170; // delay before auto-repeat starts (ms)
const ARR = 50; // auto-repeat interval (ms)
const SOFT_DROP_INTERVAL = 30;

const GAME_KEYS = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Space', 'KeyX', 'KeyZ', 'KeyC',
  'ShiftLeft', 'ShiftRight', 'ControlLeft', 'KeyP', 'Escape', 'Enter',
]);

export class Input {
  private leftDown = false;
  private rightDown = false;
  private hDir: -1 | 0 | 1 = 0;
  private hTimer = 0;
  private hCharged = false;
  private softDown = false;
  private softTimer = 0;

  constructor(private game: Game, private onStartRequest: () => void) {
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => this.keyUp(e));
    window.addEventListener('blur', () => this.releaseAll());
  }

  update(dt: number): void {
    if (this.hDir !== 0) {
      this.hTimer += dt;
      if (!this.hCharged && this.hTimer >= DAS) {
        this.hCharged = true;
        this.hTimer -= DAS;
        this.game.move(this.hDir);
      }
      if (this.hCharged) {
        while (this.hTimer >= ARR) {
          this.hTimer -= ARR;
          this.game.move(this.hDir);
        }
      }
    }
    if (this.softDown) {
      this.softTimer += dt;
      while (this.softTimer >= SOFT_DROP_INTERVAL) {
        this.softTimer -= SOFT_DROP_INTERVAL;
        this.game.softDrop();
      }
    }
  }

  private keyDown(e: KeyboardEvent): void {
    if (GAME_KEYS.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    const g = this.game;
    switch (e.code) {
      case 'Enter':
        if (g.state === 'menu' || g.state === 'gameover') this.onStartRequest();
        break;
      case 'KeyP':
      case 'Escape':
        g.togglePause();
        break;
      case 'ArrowLeft':
        this.leftDown = true;
        this.setHorizontal(-1);
        break;
      case 'ArrowRight':
        this.rightDown = true;
        this.setHorizontal(1);
        break;
      case 'ArrowDown':
        this.softDown = true;
        this.softTimer = 0;
        g.softDrop();
        break;
      case 'ArrowUp':
      case 'KeyX':
        g.rotate(1);
        break;
      case 'KeyZ':
      case 'ControlLeft':
        g.rotate(-1);
        break;
      case 'Space':
        g.hardDrop();
        break;
      case 'KeyC':
      case 'ShiftLeft':
      case 'ShiftRight':
        g.hold();
        break;
    }
  }

  private keyUp(e: KeyboardEvent): void {
    switch (e.code) {
      case 'ArrowLeft':
        this.leftDown = false;
        if (this.hDir === -1) this.rightDown ? this.setHorizontal(1) : (this.hDir = 0);
        break;
      case 'ArrowRight':
        this.rightDown = false;
        if (this.hDir === 1) this.leftDown ? this.setHorizontal(-1) : (this.hDir = 0);
        break;
      case 'ArrowDown':
        this.softDown = false;
        break;
    }
  }

  /** The most recently pressed direction wins. */
  private setHorizontal(dir: -1 | 1): void {
    this.hDir = dir;
    this.hTimer = 0;
    this.hCharged = false;
    this.game.move(dir);
  }

  private releaseAll(): void {
    this.leftDown = this.rightDown = this.softDown = false;
    this.hDir = 0;
  }
}
