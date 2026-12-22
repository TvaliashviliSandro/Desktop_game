// The pause menu (pause_menu.gd): How to play (illustrated), Controls (touch or desktop), Settings
// (graphics quality, fullscreen, difficulty, volume, music, camera sensitivity) and Experimental
// feature switches; Resume / Restart / Quit on the left with a live summary.
import type { Game } from '../core/Game';
import { ext } from '../meta/contract';
import type { Features } from '../meta/Features';
import { FEATURE_INFO } from '../meta/Features';
import { DIFFICULTY_NAMES, type Settings } from '../meta/Settings';
import { isNative } from '../meta/Phone';
import { glow, lanternArt, svg } from './kit';
import { controlsPage, howToCards } from './HowTo';
import { button, el, setText } from './dom';

const TABS = ['How to play', 'Controls', 'Settings', 'Experimental'];

export interface PauseHooks {
  resume(): void;
  restart(): void;
  quit(): void;
  setVolume(v: number): void;
  setMusic(v: number): void;
  toggleFullscreen(): void;
}

export class PauseMenu {
  readonly root: HTMLDivElement;
  private summary: HTMLDivElement;
  private tabs: HTMLButtonElement[] = [];
  private pages: HTMLDivElement[] = [];
  private fsBtn: HTMLButtonElement | null = null;
  private diffBtn!: HTMLButtonElement;
  private qualBtn!: HTMLButtonElement;
  visible = false;
  tab = 0;

  constructor(private game: Game, parent: HTMLElement, private touch: boolean, private settings: Settings, private features: Features, private hooks: PauseHooks) {
    this.root = el('div', 'pause hidden', parent);
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
    const card = el('div', 'pcard', this.root);
    const left = el('div', 'pleft', card);
    el('div', 'kick', left, 'HUSHWARD');
    el('div', 'ptitle', left, 'Paused');
    this.summary = el('div', 'psum', left);
    el('div', 'part', left, svg(glow(0, 0, 60, '#ffbd66', 0.25) + lanternArt(1), '-60 -50 120 100'));
    el('div', 'pspace', left);
    button('btn primary', left, 'Resume', () => hooks.resume());
    button('btn', left, 'Restart', () => hooks.restart());
    if (!touch || isNative()) button('btn', left, 'Quit', () => hooks.quit());
    el('div', 'pmhint', left, touch ? 'Back to resume' : 'Esc  to resume');

    const right = el('div', 'pright', card);
    const tabs = el('div', 'ptabs', right);
    TABS.forEach((t, i) => this.tabs.push(button('tab', tabs, t, () => this.showTab(i))));
    const pages = el('div', 'ppages', right);
    this.pages.push(el('div', 'page howto', pages, howToCards(touch, 'small')));
    this.pages.push(el('div', 'page', pages, controlsPage(touch)));
    this.pages.push(this.settingsPage(pages));
    this.pages.push(this.experimentalPage(pages));
    const start = Number(new URLSearchParams(location.search).get('pausetab'));
    this.showTab(start >= 0 && start < TABS.length ? start : 0);
  }

  showTab(i: number): void {
    this.tab = i;
    this.tabs.forEach((t, k) => t.classList.toggle('on', k === i));
    this.pages.forEach((p, k) => p.classList.toggle('on', k === i));
    this.pages[i].scrollTop = 0;
  }

  private row(parent: HTMLElement, title: string, desc: string, ctl: HTMLElement): void {
    const r = el('div', 'srow', parent);
    el('div', 'st', r, `<div class="sh">${title}</div><div class="sd">${desc}</div>`);
    r.appendChild(ctl);
  }

  private slider(lo: number, hi: number, val: number, fmt: (v: number) => string, onInput: (v: number) => void): HTMLElement {
    const w = el('div', 'sctl');
    const input = el('input', 'slider', w);
    input.type = 'range';
    input.min = String(lo);
    input.max = String(hi);
    input.step = '0.05';
    input.value = String(val);
    const lab = el('span', 'sval', w, fmt(val));
    const paint = (): void => {
      const f = (Number(input.value) - lo) / (hi - lo);
      input.style.setProperty('--f', `${(f * 100).toFixed(1)}%`);
    };
    paint();
    input.addEventListener('input', () => {
      const v = Number(input.value);
      lab.textContent = fmt(v);
      paint();
      onInput(v);
    });
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    return w;
  }

  private settingsPage(parent: HTMLElement): HTMLDivElement {
    const p = el('div', 'page settings', parent);
    const s = this.settings;
    el('div', 'sect', p, 'DISPLAY');
    const qName = (): string => (s.data.quality === 'high' ? 'High quality' : 'Phone  (faster)');
    this.qualBtn = button('btn sbtn', null, qName(), () => {
      s.set('quality', s.data.quality === 'high' ? 'phone' : 'high');
      this.qualBtn.textContent = qName();
      setText(qNote, s.data.quality !== this.game.quality.level ? 'Applies after Restart.' : '');
    });
    const qNote = el('div', 'snote');
    const qWrap = el('div', 'sctl col');
    qWrap.append(this.qualBtn, qNote);
    this.row(p, 'Graphics', 'Phone quality: no shadows, simpler shading, shorter view; the resolution adapts to hold 60 fps.', qWrap);
    if (!isNative() && document.fullscreenEnabled) {
      this.fsBtn = button('btn sbtn', null, document.fullscreenElement ? 'On' : 'Off', () => this.hooks.toggleFullscreen());
      document.addEventListener('fullscreenchange', () => this.fsBtn && (this.fsBtn.textContent = document.fullscreenElement ? 'On' : 'Off'));
      this.row(p, 'Fullscreen', this.touch ? 'Hide the browser bars.' : 'Also F11.', this.fsBtn);
    }
    this.diffBtn = button('btn sbtn', null, DIFFICULTY_NAMES[s.data.difficulty] ?? 'Normal', () => {
      const st = ext(this.game).state;
      const d = ((st?.difficulty ?? s.data.difficulty) + 1) % 3;
      s.set('difficulty', d);
      if (st) st.difficulty = d;
      this.diffBtn.textContent = DIFFICULTY_NAMES[d];
    });
    this.row(p, 'Difficulty', 'How fast the Hush rises, surge size, how quickly ledges crack, Echo regeneration.', this.diffBtn);
    el('div', 'sect', p, 'SOUND  &amp;  CAMERA');
    const pct = (v: number): string => `${Math.round(v * 100)}%`;
    this.row(p, 'Volume', 'Everything: music, wind, bells and the mountain’s voice.', this.slider(0, 1, s.data.volume, pct, (v) => {
      s.set('volume', v);
      this.hooks.setVolume(v);
    }));
    this.row(p, 'Music', 'The soundtrack only. 0% turns it off.', this.slider(0, 1, s.data.music, pct, (v) => {
      s.set('music', v);
      this.hooks.setMusic(v);
    }));
    this.row(p, 'Camera sensitivity', this.touch ? 'How fast twisting and tilting turn the view.' : 'How fast right-drag turns the view.', this.slider(0.3, 2.5, s.data.sensitivity, (v) => `${v.toFixed(2)}×`, (v) => {
      s.set('sensitivity', v);
      this.game.rig.sensitivity = v;
    }));
    return p;
  }

  private experimentalPage(parent: HTMLElement): HTMLDivElement {
    const p = el('div', 'page', parent);
    el('div', 'sect', p, 'EXPERIMENTAL FEATURES');
    el('div', 'snotice', p, 'New features from the backlog. Turn one off to try the game without it.  Changes apply after Restart.');
    for (const id of this.features.ids()) {
      const b = button('btn sbtn switch', null, '', () => {
        const on = !this.features.saved(id);
        this.features.set(id, on);
        paint();
      });
      const paint = (): void => {
        const on = this.features.saved(id);
        b.textContent = on ? 'On' : 'Off';
        b.classList.toggle('on', on);
      };
      paint();
      const name = id.replace(/_/g, ' ');
      this.row(p, name.charAt(0).toUpperCase() + name.slice(1), FEATURE_INFO[id] ?? '', b);
    }
    return p;
  }

  private updateSummary(): void {
    const g = ext(this.game);
    const st = g.state;
    const alive = g.pilgrims ? g.pilgrims.alive().filter((p) => !p.stray).length : 0;
    const lit = st?.beaconsLit ?? 0;
    this.summary.innerHTML = `${alive} lantern${alive === 1 ? '' : 's'} still burning.<br>${lit} beacon${lit === 1 ? '' : 's'} lit  ·  ${Math.floor(st?.maxClimb ?? 0)} m climbed.`;
    const d = st?.difficulty ?? this.settings.data.difficulty;
    this.diffBtn.textContent = DIFFICULTY_NAMES[d] ?? 'Normal';
  }

  open(): void {
    this.updateSummary();
    this.visible = true;
    this.root.classList.remove('hidden');
  }

  close(): void {
    this.visible = false;
    this.root.classList.add('hidden');
  }
}
