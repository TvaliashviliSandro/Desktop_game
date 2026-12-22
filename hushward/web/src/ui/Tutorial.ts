// Guided first climb (extras/tutorial.gd, T1-04): a small objectives card lists one step at a time; each
// step completes when the player actually does it. Shown on the first game only (localStorage);
// K skips it (touch: tap the card). Finger wording on touch screens.
import type { Game } from '../core/Game';
import { ext } from '../meta/contract';
import { el, setText } from './dom';

const KEY = 'hushward_tutorial_done';
const STEPS: [string, string][] = [
  ['Look around', 'Hold the right mouse button and drag to turn the view. Scroll to zoom.'],
  ['See where they can walk', 'Press V. Green ground is walkable; orange lines are where it ends.'],
  ['Stop them', 'Press Space. The pilgrims wait while you plan their road.'],
  ['Open a way', 'Pick 5 Tunnel, 3 Bridge or 7 Stairs and drag from one end to the other, toward the beacon.'],
  ['Send them on', 'Press Space again. The glowing dots show the route they will take.'],
  ['Guide them', 'Press 6 and click the ground to place a guide lantern. They walk through lanterns in order.'],
];
const TOUCH_STEPS: [string, string][] = [
  ['Look around', 'Put two fingers on the screen and twist to turn the view. Pinch to zoom; in Move mode one finger slides the view.'],
  ['See where they can walk', 'Tap “Walkable ground” on the left. Green ground is walkable; orange lines are where it ends.'],
  ['Stop them', 'Tap Stop (bottom right). The pilgrims wait while you plan their road.'],
  ['Open a way', 'Pick Tunnel, Bridge or Stairs in the tool bar and drag one finger from one end to the other, toward the beacon.'],
  ['Send them on', 'Tap Go. The glowing dots show the route they will take.'],
  ['Guide them', 'Pick Lantern and tap the ground to place a guide lantern. They walk through lanterns in order.'],
];

export class Tutorial {
  readonly root: HTMLDivElement;
  private prog: HTMLDivElement;
  private title: HTMLDivElement;
  private body: HTMLDivElement;
  private step = -1;
  private done: boolean;
  private t = 0;
  private startYaw = 0;
  private strokes = 0;
  private strokesAtHalt = 0;
  private lanterns = 0;

  constructor(private game: Game, parent: HTMLElement, private touch: boolean, enabled: boolean, private message: (t: string, s: number) => void) {
    let done = !enabled;
    try {
      done ||= localStorage.getItem(KEY) === '1';
    } catch {
      /* ignore */
    }
    const q = new URLSearchParams(location.search);
    if (q.has('autostart')) done = true; // test runs
    if (q.has('tutorial')) done = false;
    this.done = done;
    this.root = el('div', 'tutorial panel', parent);
    this.prog = el('div', 'tp', this.root);
    this.title = el('div', 'tt', this.root);
    this.body = el('div', 'tb', this.root);
    el('div', 'tk', this.root, touch ? 'Tap this card to skip the lesson' : '<kbd>K</kbd>&nbsp; skip the lesson');
    this.root.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (this.touch && !this.done && this.step >= 0) this.finish('Lesson skipped.');
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyK' && !this.done && this.step >= 0) this.finish('Lesson skipped.');
      if (e.code === 'KeyV') this.vPressed = true;
    });
    game.events.on('terrain:stroke', () => this.strokes++);
    game.events.on('lantern:place', () => this.lanterns++);
  }

  private vPressed = false;

  private get steps(): [string, string][] {
    return this.touch ? TOUCH_STEPS : STEPS;
  }

  private show(i: number): void {
    // no walkability view in this build: skip that lesson
    if (i === 1 && !ext(this.game).walkView) i = 2;
    this.step = i;
    if (i >= this.steps.length) {
      this.finish('Lesson complete. The mountain is yours.');
      return;
    }
    setText(this.prog, `LESSON  ${i + 1} / ${this.steps.length}`);
    setText(this.title, this.steps[i][0]);
    setText(this.body, this.steps[i][1]);
    this.root.classList.remove('show');
    void this.root.offsetWidth;
    this.root.classList.add('show');
    if (i === 0) this.startYaw = this.game.rig.yaw;
    if (i === 2) this.strokesAtHalt = this.strokes;
    this.game.events.emit('sfx', { name: 'bell', db: -18, pitch: 2.4 });
  }

  private finish(msg: string): void {
    this.done = true;
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* ignore */
    }
    this.root.classList.remove('show');
    this.message(msg, 3);
  }

  get active(): boolean {
    return !this.done && this.step >= 0;
  }

  update(dt: number): void {
    const g = ext(this.game);
    const st = g.state;
    if (this.done || !st?.started) return;
    // the game-over / victory screen owns the screen: no lesson card over it
    this.root.classList.toggle('hold', !!st.gameOver);
    if (st.gameOver) return;
    this.t += dt;
    if (this.step < 0) {
      if (this.t > 2) this.show(0);
      return;
    }
    const test = new URLSearchParams(location.search).has('tutorial-auto');
    switch (this.step) {
      case 0:
        if (Math.abs(this.game.rig.yaw - this.startYaw) > 0.6 || (test && this.t > 3)) this.show(1);
        break;
      case 1:
        if (g.walkView?.on || this.vPressed || (test && this.t > 5)) this.show(2);
        break;
      case 2:
        if (st.halted || (test && this.t > 7)) {
          this.strokesAtHalt = this.strokes;
          this.show(3);
        }
        break;
      case 3:
        if (this.strokes > this.strokesAtHalt || (test && this.t > 9)) this.show(4);
        break;
      case 4:
        if (!st.halted || (test && this.t > 11)) this.show(5);
        break;
      case 5:
        if ((g.guides?.lanterns.length ?? 0) > 0 || this.lanterns > 0 || (test && this.t > 13)) this.show(6);
        break;
    }
    if (st.beaconsLit >= 1 && !this.done) this.finish('First beacon lit. You know the way now.');
  }
}
