// Bottom tool bar (ui/tool_bar.gd): a Move tile (camera only, nothing on the mountain changes) and one
// tile per tool with drawn icons, key numbers (desktop) and names; the selected tool lifts and glows in
// its own colour. A hint pill above it says how the tool is used; the brush ring on the right shows
// the brush size (− / + to change it). Stop / Go sits next to it (hud.gd halt button).
import type { Game } from '../core/Game';
import { TOOL_COST, TOOL_NAMES, ToolId } from '../game/Tools';
import { ext } from '../meta/contract';
import { C, svg, TOOL_HEX, toolIcon } from './kit';
import { button, el, setText, toggle } from './dom';

const MOVE_ICON =
  '<g fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"><path d="M0 -44V44M-44 0H44"/><path d="M-12 -32 0 -44 12 -32M-12 32 0 44 12 32M-32 -12 -44 0 -32 12M32 -12 44 0 32 12"/></g><circle r="8" fill="currentColor"/>';
const R_MIN = 1.5;
const R_MAX = 6;
const isFixed = (t: number): boolean => t === ToolId.BRIDGE || t === ToolId.TUNNEL || t === ToolId.STAIRS;

export class ToolBar {
  readonly root: HTMLDivElement;
  readonly bar: HTMLDivElement;
  readonly halt: HTMLButtonElement;
  private tiles: HTMLButtonElement[] = [];
  private moveTile: HTMLButtonElement;
  private hint: HTMLDivElement;
  private hintText: HTMLSpanElement;
  private ring: SVGCircleElement;
  private ringBox: HTMLDivElement;
  private size: HTMLSpanElement;
  private ringR = 20;
  private lastHint = '';
  private lastSel = -2;
  private lastHalt = '';
  private lastBroke = '';

  constructor(private game: Game, parent: HTMLElement, private touch: boolean) {
    this.root = el('div', 'toolrow', parent);
    this.hint = el('div', 'toolhint', this.root, '<span></span>');
    this.hintText = this.hint.querySelector('span')!;
    this.bar = el('div', 'toolbar panel', this.root);
    this.moveTile = button('tile move', this.bar, `${svg(MOVE_ICON)}<span class="nm">MOVE</span>${touch ? '' : '<kbd>M</kbd>'}`, () =>
      this.game.tools.setMoveMode(true),
    );
    this.moveTile.style.setProperty('--tc', C.cold);
    el('div', 'sep', this.bar);
    TOOL_NAMES.forEach((name, i) => {
      const t = button('tile', this.bar, `${touch ? '' : `<kbd>${i + 1}</kbd>`}${svg(toolIcon(i))}<span class="nm">${name.toUpperCase()}</span>`, () => {
        this.game.tools.setTool(i as ToolId);
      });
      t.style.setProperty('--tc', TOOL_HEX[i]);
      this.tiles.push(t);
    });
    el('div', 'sep', this.bar);
    const brush = el('div', 'brush', this.bar);
    el('div', 'cap', brush, 'BRUSH');
    this.ringBox = el('div', 'ring', brush, svg('<circle r="9" class="g"/><circle r="34" class="g"/><circle class="r" r="20"/><circle class="dash" r="16"/><circle r="2.5" class="dot"/>', '-40 -40 80 80'));
    this.ring = this.ringBox.querySelector('.r')!;
    const row = el('div', 'brow', brush);
    button('bkey', row, touch ? '−' : '[', () => this.game.tools.setRadius(this.game.tools.radius - 0.5));
    this.size = el('span', 'bsize', row, '2.5 m');
    button('bkey', row, touch ? '+' : ']', () => this.game.tools.setRadius(this.game.tools.radius + 0.5));
    this.halt = button('halt', this.root, '', () => ext(this.game).state?.toggleHalt());
    for (const e of [this.bar, this.halt]) e.addEventListener('pointerdown', (ev) => ev.stopPropagation());
  }

  /** the hint pill follows the selected tile (layout read only on selection change / resize) */
  placeHint(sel = this.lastSel): void {
    const tile = sel >= 0 ? this.tiles[sel] : this.moveTile;
    this.hint.style.setProperty('--tc', sel >= 0 ? TOOL_HEX[sel] : C.cold);
    // keep the pill over the bar (it may be wider than a tile)
    const hw = this.hintText.offsetWidth / 2;
    const lo = this.bar.offsetLeft + hw, hi = this.bar.offsetLeft + this.bar.offsetWidth - hw;
    const x = tile.offsetLeft + tile.offsetWidth / 2 + this.bar.offsetLeft;
    this.hint.style.setProperty('--x', `${Math.round(hi > lo ? Math.min(hi, Math.max(lo, x)) : x)}px`);
  }

  update(dt: number): void {
    const t = this.game.tools;
    const sel = t.moveMode ? -1 : t.tool;
    if (sel !== this.lastSel) {
      this.lastSel = sel;
      toggle(this.moveTile, 'sel', sel === -1);
      this.tiles.forEach((e, i) => toggle(e, 'sel', i === sel));
      this.ringBox.style.setProperty('--tc', sel >= 0 ? TOOL_HEX[sel] : C.cold);
      toggle(this.ringBox, 'fixed', sel >= 0 && isFixed(sel));
      this.placeHint(sel);
    }
    // out of Echo: icons dim
    const echo = this.game.economy.echo;
    let broke = '';
    for (let i = 0; i < 8; i++) broke += echo < TOOL_COST[i] * 0.5 ? '1' : '0';
    if (broke !== this.lastBroke) {
      this.lastBroke = broke;
      this.tiles.forEach((e, i) => toggle(e, 'broke', broke[i] === '1'));
    }
    // hint pill
    let h = '';
    if (sel >= 0) {
      const name = TOOL_NAMES[sel];
      const cost = TOOL_COST[sel];
      if (echo < 1) h = 'Out of Echo  ·  it returns slowly';
      else if (name === 'Stairs') h = `Drag bottom to top  ·  ${cost.toFixed(1)} Echo / m`;
      else if (name === 'Flatten') h = `Hold  ·  levels to where you ${this.touch ? 'touched' : 'clicked'}`;
      else if (sel === ToolId.BRIDGE || sel === ToolId.TUNNEL) h = `Drag end to end  ·  ${cost.toFixed(1)} Echo / m`;
      else if (sel === ToolId.LANTERN) h = `${this.touch ? 'Tap' : 'Click'} to place  ·  ${cost.toFixed(0)} Echo  ·  ${this.touch ? 'tap' : 'click'} one to remove`;
      else h = 'Hold  ·  pay only for ground that moves';
    } else h = this.touch ? 'Drag to look around  ·  pinch to zoom  ·  twist to turn' : 'Drag to move the view  ·  nothing changes';
    if (h !== this.lastHint) {
      this.lastHint = h;
      setText(this.hintText, h);
      this.placeHint(sel);
      toggle(this.hint, 'broke', echo < 1 && sel >= 0);
      toggle(this.hint, 'nav', sel < 0);
    }
    // brush ring (eased) and size
    const rr = 9 + (34 - 9) * Math.min(1, Math.max(0, (t.radius - R_MIN) / (R_MAX - R_MIN)));
    if (Math.abs(rr - this.ringR) > 0.05) {
      this.ringR += (rr - this.ringR) * Math.min(1, dt * 12);
      this.ring.setAttribute('r', this.ringR.toFixed(2));
    }
    setText(this.size, sel >= 0 && isFixed(sel) ? '—' : `${t.radius.toFixed(1)} m`);
    // Stop / Go
    const st = ext(this.game).state;
    const halted = !!st?.halted;
    const hk = halted ? 'go' : 'stop';
    if (hk !== this.lastHalt) {
      this.lastHalt = hk;
      this.halt.className = `halt ${hk}`;
      this.halt.innerHTML = halted ? `<i>▶</i> Go${this.touch ? '' : '<small>(Space)</small>'}` : `<i>■</i> Stop${this.touch ? '' : '<small>(Space)</small>'}`;
    }
  }
}
