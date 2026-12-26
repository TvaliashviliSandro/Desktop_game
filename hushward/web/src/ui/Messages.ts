// hud.gd's words: the caption (fades in, holds, drifts up and fades out), one-time tip cards (queued,
// one at a time, 9 s each, with a progress line) and region name cards. Keyboard wording turns into
// finger wording on touch screens (hud.gd touch_words).
import { TOOL_NAMES } from '../game/Tools';
import { at, cairnArt, esc, svg, tipArt, TOOL_HEX } from './kit';
import { el, setText } from './dom';

const HINT_TIME = 9;
const TIP_INFO: Record<string, [string, string]> = {
  stuck: ['Lost the way', 'tip_stuck'],
  way: ['Make them a way', 'tip_stuck'],
  refuse: ['They won’t walk into the Hush', 'tip_refuse'],
  surge: ['A Hush surge', 'tip_refuse'],
  halt: ['The pilgrims are waiting', 'tip_lit'],
  storm: ['Blizzard', 'tip_echo'],
  ledge: ['Cracked ledge', 'tip_stuck'],
  echo: ['Out of Echo', 'tip_echo'],
  lit: ['A beacon is lit', 'tip_lit'],
  shade: ['A shade is climbing', 'tip_shade'],
};

/** "Press 5 (Tunnel)" → "Pick Tunnel", "click" → "tap", … (hud.gd touch_words) */
export function touchWords(t: string): string {
  t = t.replace(/[Pp]ress (\d) \((\w+)\)/g, 'pick $2');
  t = t.replace(/\b(\d) \((\w+)\)/g, '$2');
  // path tools are tapped end to end on phones
  t = t.replace(/\b(Tunnel|Bridge|Stairs) and drag (through|across|from)/g, '$1, tap both ends $2');
  const pairs: [string, string][] = [
    ['Right-drag', 'Twist with two fingers'], ['right-drag', 'twist with two fingers'], ['Click', 'Tap'], ['click', 'tap'],
    ['Press Space', 'Tap Stop/Go'], ['press Space', 'tap Stop/Go'],
  ];
  for (const [a, b] of pairs) t = t.split(a).join(b);
  t = t.replace('.  pick', '.  Pick').replace('. pick', '. Pick');
  if (t.startsWith('pick')) t = 'P' + t.slice(1);
  return t;
}

/** Colour "5 (Tunnel)" (or, after touch_words, "Tunnel") references by their tool. */
function rich(text: string, touch: boolean): string {
  let out = esc(text);
  if (!touch) {
    out = out.replace(/(\d) \((Carve|Raise|Bridge|Smooth|Tunnel|Lantern|Stairs|Flatten)\)/g, (_m, n: string, name: string) => {
      const i = TOOL_NAMES.indexOf(name);
      return `<b style="color:${TOOL_HEX[i]}">${n} · ${name}</b>`;
    });
  } else {
    out = out.replace(/\b(Carve|Raise|Bridge|Smooth|Tunnel|Lantern|Stairs|Flatten)\b/g, (name: string) => `<b style="color:${TOOL_HEX[TOOL_NAMES.indexOf(name)]}">${name}</b>`);
  }
  return out;
}

export class Caption {
  readonly root: HTMLDivElement;
  private text: HTMLDivElement;
  private t = 0;
  private dur = 0;

  constructor(parent: HTMLElement, private touch: boolean) {
    this.root = el('div', 'caption', parent);
    this.text = el('div', 'ctext', this.root);
    el('div', 'orn', this.root, `<i></i>${svg(cairnArt(true))}<i></i>`);
  }

  show(text: string, seconds: number): void {
    setText(this.text, this.touch ? touchWords(text) : text);
    this.dur = Math.max(seconds, 1.2);
    this.t = this.dur;
  }

  update(dt: number): void {
    if (this.t <= 0) return;
    this.t -= dt;
    const age = this.dur - this.t;
    let a = Math.min(1, age / 0.35);
    if (this.t < 1) a = Math.min(a, Math.max(0, this.t));
    const lift = 10 * (1 - Math.min(1, age / 0.6));
    this.root.style.opacity = a.toFixed(3);
    this.root.style.transform = `translate3d(-50%,${lift.toFixed(1)}px,0)`;
    if (this.t <= 0) this.root.style.opacity = '0';
  }
}

export class TipCard {
  readonly root: HTMLDivElement;
  private art: HTMLDivElement;
  private title: HTMLDivElement;
  private body: HTMLDivElement;
  private bar: HTMLDivElement;
  private queue: [string, string][] = [];
  private shown = new Set<string>();
  private t = 0;
  get showing(): boolean {
    return this.t > 0;
  }

  /** blocked (game over / title) */
  hold = false;

  constructor(parent: HTMLElement, private touch: boolean) {
    this.root = el('div', 'tipcard panel', parent);
    const m = el('div', 'tipin', this.root);
    this.art = el('div', 'plate', m);
    const tv = el('div', 'tv', m);
    el('div', 'kick', tv, 'TIP');
    this.title = el('div', 'tt', tv);
    this.body = el('div', 'tb', tv);
    this.bar = el('div', 'tbar', this.root, '<i></i>');
  }

  /** A one-time tip for a situation the player meets for the first time. */
  tip(key: string, text: string): void {
    if (this.shown.has(key)) return;
    this.shown.add(key);
    this.queue.push([key, this.touch ? touchWords(text) : text]);
  }

  private show(key: string, text: string): void {
    const info = TIP_INFO[key] ?? TIP_INFO[key.split(':')[0]] ?? ['A thought', 'tip'];
    setText(this.title, info[0]);
    this.art.innerHTML = svg(at(0, 0, 100, tipArt(info[1])));
    this.body.innerHTML = rich(text, this.touch);
    this.t = HINT_TIME;
    this.root.classList.remove('show');
    const bar = this.bar.firstElementChild as HTMLElement;
    bar.style.transition = 'none';
    bar.style.transform = 'scaleX(1)';
    void this.root.offsetWidth; // restart the transitions
    this.root.classList.add('show');
    bar.style.transition = `transform ${HINT_TIME}s linear`;
    bar.style.transform = 'scaleX(0)';
  }

  update(dt: number): void {
    if (this.t > 0) {
      this.t -= dt;
      if (this.t <= 0) this.root.classList.remove('show');
    } else if (this.queue.length && !this.hold) {
      const [k, t] = this.queue.shift()!;
      this.show(k, t);
    }
  }
}

/** A region's name card: a large title and one line of story, fading in and out mid-screen. */
export function regionCard(parent: HTMLElement, title: string, line: string): void {
  const box = el('div', 'regioncard', parent, `<div class="rk">YOU ENTER</div><div class="rt">${esc(title)}</div><div class="rl">${esc(line)}</div>`);
  box.addEventListener('animationend', () => box.remove());
}
