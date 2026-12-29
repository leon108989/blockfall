import type { Engine } from '../shared/engine';
import { actionFor } from './keys';

/** Holding left/right this long (ms) sends the piece all the way to the wall. A tap moves one column. */
const HOLD_TO_WALL = 200;
const SOFT_DROP_INTERVAL = 30;

export class Input {
  enabled = true;
  private leftDown = false;
  private rightDown = false;
  private hDir: -1 | 0 | 1 = 0;
  private hTimer = 0;
  private hCharged = false;
  private softDown = false;
  private softTimer = 0;
  private readonly onDown = (e: KeyboardEvent) => this.keyDown(e);
  private readonly onUp = (e: KeyboardEvent) => this.keyUp(e);
  private readonly onBlur = () => this.releaseAll();

  constructor(private engine: Engine) {
    window.addEventListener('keydown', this.onDown);
    window.addEventListener('keyup', this.onUp);
    window.addEventListener('blur', this.onBlur);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onDown);
    window.removeEventListener('keyup', this.onUp);
    window.removeEventListener('blur', this.onBlur);
  }

  update(dt: number): void {
    if (!this.enabled) return;
    if (this.hDir !== 0) {
      this.hTimer += dt;
      if (this.hTimer >= HOLD_TO_WALL) this.hCharged = true;
      // While still held, keep the piece against the wall (also after a rotation or new piece).
      if (this.hCharged) while (this.engine.move(this.hDir));
    }
    if (this.softDown) {
      this.softTimer += dt;
      while (this.softTimer >= SOFT_DROP_INTERVAL) {
        this.softTimer -= SOFT_DROP_INTERVAL;
        this.engine.softDrop();
      }
    }
  }

  /** Keys come from the player's saved bindings (see keys.ts), so changes apply immediately. */
  private keyDown(e: KeyboardEvent): void {
    if (!this.enabled || e.target instanceof HTMLInputElement) return;
    const action = actionFor(e.code);
    if (!action) return;
    // Also blocks browser shortcuts such as Ctrl+D while Ctrl is held as a game key.
    e.preventDefault();
    if (e.repeat) return;
    const g = this.engine;
    switch (action) {
      case 'left':
        this.leftDown = true;
        this.setHorizontal(-1);
        break;
      case 'right':
        this.rightDown = true;
        this.setHorizontal(1);
        break;
      case 'softDrop':
        this.softDown = true;
        this.softTimer = 0;
        g.softDrop();
        break;
      case 'rotate':
        g.rotate(-1); // anticlockwise
        break;
      case 'rotateBack':
        g.rotate(1); // clockwise
        break;
      case 'hardDrop':
        g.hardDrop();
        break;
      case 'hold':
        g.hold();
        break;
    }
  }

  private keyUp(e: KeyboardEvent): void {
    switch (actionFor(e.code)) {
      case 'left':
        this.leftDown = false;
        if (this.hDir === -1) this.rightDown ? this.setHorizontal(1) : (this.hDir = 0);
        break;
      case 'right':
        this.rightDown = false;
        if (this.hDir === 1) this.leftDown ? this.setHorizontal(-1) : (this.hDir = 0);
        break;
      case 'softDrop':
        this.softDown = false;
        break;
    }
  }

  /** The most recently pressed direction wins. */
  private setHorizontal(dir: -1 | 1): void {
    this.hDir = dir;
    this.hTimer = 0;
    this.hCharged = false;
    this.engine.move(dir);
  }

  private releaseAll(): void {
    this.leftDown = this.rightDown = this.softDown = false;
    this.hDir = 0;
  }
}
