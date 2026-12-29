import './style.css';
import { Sfx } from './audio';
import { Game } from './game';
import { Input } from './input';
import { Renderer } from './render';

const HIGH_SCORE_KEY = 'blockfall.highscore';
const STEP = 1000 / 120; // fixed logic timestep (ms)

const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game();
const renderer = new Renderer(canvas);
const sfx = new Sfx();
let highScore = Number(localStorage.getItem(HIGH_SCORE_KEY) ?? 0) || 0;

game.onEvent = (e) => {
  sfx.play(e);
  if (e === 'gameover' && game.score > highScore) {
    highScore = game.score;
    localStorage.setItem(HIGH_SCORE_KEY, String(highScore));
  }
};

const input = new Input(game, () => game.start());

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyM' && !e.repeat) sfx.muted = !sfx.muted;
});
window.addEventListener('blur', () => {
  if (game.state === 'playing') game.togglePause();
});

let last = performance.now();
let acc = 0;
function frame(now: number): void {
  acc += Math.min(now - last, 250);
  last = now;
  while (acc >= STEP) {
    input.update(STEP);
    game.update(STEP);
    acc -= STEP;
  }
  renderer.draw(game, highScore, sfx.muted);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
