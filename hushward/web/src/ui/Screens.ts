// Full-screen moments (hud.gd): the title screen with the illustrated how-to and Continue, and the
// game over / victory card (endless "C").
import { SaveGame, type Best } from '../meta/SaveGame';
import { at, C, cairnArt, esc, keycaps, lanternArt, mouseArt, pilgrimArt, svg } from './kit';
import { howToCards } from './HowTo';
import { button, el } from './dom';

export interface TitleHooks {
  begin(): void;
  continueRun(): void;
}

export class Title {
  readonly root: HTMLDivElement;
  private cont: HTMLButtonElement | null = null;
  visible = false;

  constructor(parent: HTMLElement, private touch: boolean, private hooks: TitleHooks) {
    this.root = el('div', 'title-screen hidden', parent);
    const v = el('div', 'tcol', this.root);
    el('div', 'name', v, 'HUSHWARD');
    el('div', 'orn', v, `<i></i>${svg(lanternArt(1))}<i></i>`);
    el('div', 'sub', v, 'You are the mountain.');
    el('div', 'sub2', v, 'They carry the last lanterns. The Hush is rising.');
    el('div', 'hdr', v, 'HOW TO PLAY');
    el('div', 'cards', v, howToCards(touch));
    const go = el('div', 'go', v);
    el(
      'div',
      'prompt',
      go,
      touch
        ? 'Tap anywhere to begin'
        : `Press ${keycaps(['Enter'])} or click <span class="mouse">${svg(mouseArt('left'), '-33 -42 66 92')}</span> to begin`,
    );
    const save = SaveGame.read();
    if (save) {
      this.cont = button('btn primary continue', go, `Continue&nbsp;&nbsp;·&nbsp;&nbsp;${esc(SaveGame.summary(save))}${touch ? '' : '&nbsp;&nbsp;&nbsp;&nbsp;(L)'}`, () => this.hooks.continueRun());
    }
    el('div', 'esc', v, touch ? 'The Menu button or your phone’s Back button opens controls and settings' : 'Esc at any time for controls and settings');
    // "click to begin": any tap on the title (not on Continue) starts the journey
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('click', (e) => {
      if (this.visible && !(e.target as HTMLElement).closest('.continue')) this.hooks.begin();
    });
  }

  show(): void {
    this.visible = true;
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.visible = false;
    this.root.classList.add('hidden');
  }

  get hasContinue(): boolean {
    return !!this.cont;
  }
}

export interface OverHooks {
  continueEndless(): void;
  restart(): void;
}

export interface OverStats { climb: number; lit: number; lost: number; best: Best }

export class GameOver {
  readonly root: HTMLDivElement;
  private card: HTMLDivElement;
  visible = false;
  victory = false;

  constructor(parent: HTMLElement, private touch: boolean, private hooks: OverHooks) {
    this.root = el('div', 'over hidden', parent);
    this.card = el('div', 'ocard panel', this.root);
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  show(victory: boolean, s: OverStats): void {
    this.victory = victory;
    const stat = (art: string, value: string, cap: string): string =>
      `<div class="stat"><div class="sa">${art}</div><div class="sv">${value}</div><div class="sc">${cap}</div></div>`;
    const climbArt = svg(
      `<polygon points="-40,35 -10,5 5,15 38,-30 38,40 -40,40" fill="${C.cold}" fill-opacity=".2"/><polyline points="-40,35 -10,5 5,15 38,-30" fill="none" stroke="${C.cold}" stroke-width="6" stroke-linejoin="round"/><path d="M24 12V-38M16 -28 24 -40 32 -28" fill="none" stroke="${C.cold}" stroke-width="5"/>`,
    );
    let best = '';
    if (s.best.isNew) best = `<div class="best new">A NEW BEST</div>`;
    else if (s.best.beacons > 0 || s.best.climb > 0)
      best = `<div class="best">Best&nbsp;&nbsp;&nbsp;${s.best.beacons} beacon${s.best.beacons === 1 ? '' : 's'}&nbsp;&nbsp;·&nbsp;&nbsp;${Math.floor(s.best.climb)} m</div>`;
    const icon = victory ? svg(at(0, 0, 100, cairnArt(true, C.warmHot))) : `<span class="lout">${svg(at(0, 0, 90, lanternArt(0, C.coldDim, 0.9)) + '<g class="wisps"><circle r="6" fill="#b3bfe6"/><circle r="5" fill="#b3bfe6"/><circle r="4" fill="#b3bfe6"/></g>')}</span>`;
    const k = (key: string, label: string, act: string): string =>
      this.touch ? `<button class="btn ${act === 'continue' ? 'primary' : ''}" data-act="${act}" tabindex="-1">${label}</button>` : `<button class="keyact" data-act="${act}" tabindex="-1">${keycaps([key])}<span>${label}</span></button>`;
    const prompt = victory
      ? `${this.touch ? '' : '<span>Press</span>'}${k('C', 'to keep climbing, endlessly', 'continue')}${this.touch ? '' : '<span class="dotsep">·</span>'}${k('R', 'to begin a new pilgrimage', 'restart')}`
      : `${this.touch ? '' : '<span>Press</span>'}${k('R', 'to begin again', 'restart')}`;
    const touchPrompt = victory ? `${k('C', 'Keep climbing', 'continue')}${k('R', 'New pilgrimage', 'restart')}` : k('R', 'Begin again', 'restart');
    this.card.innerHTML = `
      <div class="oicon ${victory ? 'win' : ''}">${icon}</div>
      <div class="ot ${victory ? 'win' : ''}">${victory ? 'The Crown is lit.' : 'The last lantern has gone quiet.'}</div>
      <div class="os">${victory ? 'They stand above the Hush, at the top of the world, and sing. The mountain remembers.' : 'The Hush closes over the mountain. Their climb is remembered.'}</div>
      <div class="stats">${stat(climbArt, `${Math.floor(s.climb)} m`, 'CLIMBED')}${stat(svg(cairnArt(true)), String(s.lit), s.lit === 1 ? 'BEACON LIT' : 'BEACONS LIT')}${stat(svg(pilgrimArt('#8c99b8', 0, 1, 0.8)), String(s.lost), 'WENT QUIET')}</div>
      ${best}<div class="hair"></div><div class="oprompt">${this.touch ? touchPrompt : prompt}</div>`;
    this.card.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (b.dataset.act === 'continue') this.hooks.continueEndless();
        else this.hooks.restart();
      }),
    );
    this.visible = true;
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.visible = false;
    this.root.classList.add('hidden');
  }
}
