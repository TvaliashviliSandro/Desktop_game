// The dock (extras/buttons.gd): every toggle can be used without a keyboard. Left edge, under the
// status panel: SPEED 1× 2× 3× · VIEW Follow group, Walkable ground · CAMERA ▲ Up ▼ Down (hold) ·
// EDIT Undo · Menu. Buttons light up while their mode is on. It folds away (phones need the screen);
// the small tab brings it back. Also the game-speed pill under the compass (extras/game_speed.gd).
import type { Game } from '../core/Game';
import { ext } from '../meta/contract';
import type { GameSpeed } from '../meta/GameSpeed';
import { button, el, setText, toggle } from './dom';

const FOLD_KEY = 'hushward_dock_folded';

export class Dock {
  readonly root: HTMLDivElement;
  private col: HTMLDivElement;
  private fold: HTMLButtonElement;
  private speedBtns: HTMLButtonElement[] = [];
  private follow: HTMLButtonElement;
  private walk: HTMLButtonElement;
  private undo: HTMLButtonElement;
  private lift = 0;
  folded = false;

  constructor(private game: Game, parent: HTMLElement, private touch: boolean, private speed: GameSpeed, private hooks: { menu(): void; message(t: string, s: number): void }) {
    this.root = el('div', 'dock panel', parent);
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.fold = button('dbtn fold', this.root, '', () => this.setFolded(!this.folded));
    this.col = el('div', 'dcol', this.root);
    const k = (key: string): string => (touch ? '' : `<small>${key}</small>`);
    if (speed.available) {
      el('div', 'dh', this.col, 'SPEED');
      const row = el('div', 'drow three', this.col);
      for (let i = 0; i < 3; i++) this.speedBtns.push(button('dbtn', row, `${i + 1}×`, () => this.speed.set(i)));
    }
    el('div', 'dh', this.col, 'VIEW');
    this.follow = button('dbtn', this.col, `Follow group${k('F')}`, () => {
      const rig = this.game.rig;
      rig.following = true;
      rig.followTarget = null;
      this.game.events.emit('camera:follow', { on: true });
      this.hooks.message('Following the whole group.', 1.8);
    });
    this.walk = button('dbtn', this.col, `Walkable ground${k('V')}`, () => {
      const wv = ext(this.game).walkView;
      if (!wv) return;
      if (wv.toggle) wv.toggle();
      else if (wv.setOn) wv.setOn(!wv.on);
      else wv.on = !wv.on;
      this.hooks.message(`Walkability view ${wv.on ? 'on' : 'off'}${touch ? '' : ' (V)'}`, 2);
    });
    el('div', 'dh', this.col, 'CAMERA');
    const row2 = el('div', 'drow two', this.col);
    const up = button('dbtn', row2, '▲ Up', () => {});
    const down = button('dbtn', row2, '▼ Down', () => {});
    const hold = (b: HTMLButtonElement, v: number): void => {
      b.addEventListener('pointerdown', () => (this.lift = v));
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave'] as const) b.addEventListener(ev, () => (this.lift = 0));
    };
    hold(up, 1);
    hold(down, -1);
    el('div', 'dh', this.col, 'EDIT');
    // phones: Undo and Menu share a row; desktop: one each, Menu under a hairline (buttons.gd)
    const row3 = touch ? el('div', 'drow two', this.col) : this.col;
    this.undo = button('dbtn', row3, `Undo${k('Ctrl+Z')}`, () => this.game.tools.undoLast());
    if (!touch) el('div', 'dhair', this.col);
    button('dbtn', row3, `Menu${k('Esc')}`, () => this.hooks.menu());
    let f = false;
    try {
      f = localStorage.getItem(FOLD_KEY) === '1';
    } catch {
      /* ignore */
    }
    this.setFolded(f || new URLSearchParams(location.search).has('fold'));
  }

  setFolded(f: boolean): void {
    this.folded = f;
    toggle(this.root, 'folded', f);
    if (this.root.parentElement) toggle(this.root.parentElement, 'dockfolded', f);
    this.fold.innerHTML = f ? '▸' : '◂&nbsp;&nbsp;Hide';
    try {
      localStorage.setItem(FOLD_KEY, f ? '1' : '0');
    } catch {
      /* ignore */
    }
  }

  update(dt: number): void {
    const g = ext(this.game);
    this.speedBtns.forEach((b, i) => toggle(b, 'on', this.speed.index === i));
    const rig = this.game.rig;
    toggle(this.follow, 'on', rig.following && !rig.followTarget);
    const wv = g.walkView;
    toggle(this.walk, 'gone', !wv);
    if (wv) toggle(this.walk, 'green', !!wv.on);
    const n = (this.game.tools as unknown as { undoStack?: unknown[] }).undoStack?.length ?? 1;
    if (this.undo.disabled !== (n === 0)) this.undo.disabled = n === 0;
    // held fly buttons (Shift / Ctrl on the keyboard)
    if (this.lift !== 0) {
      rig.following = false;
      rig.followTarget = null;
      rig.focus.y += this.lift * Math.max(8, rig.distance * 0.5) * dt;
    }
  }
}

/** "▶▶ 2×" under the compass while the game runs faster. */
export class SpeedPill {
  readonly root: HTMLDivElement;
  private txt: HTMLSpanElement;
  private shown = false;

  constructor(parent: HTMLElement, private speed: GameSpeed) {
    this.root = el('div', 'speedpill', parent, '<i class="t1"></i><i class="t2"></i><span></span>');
    this.txt = this.root.querySelector('span')!;
  }

  update(): void {
    const show = this.speed.active() && this.speed.index > 0;
    if (show !== this.shown) {
      this.shown = show;
      toggle(this.root, 'show', show);
    }
    if (show) {
      setText(this.txt, `${this.speed.speed}×`);
      this.root.style.setProperty('--beat', `${(1 / this.speed.speed).toFixed(2)}s`);
      toggle(this.root, 'fast', this.speed.speed >= 3);
      toggle(this.root, 'flash', this.speed.flash > 0.3);
    }
  }
}
