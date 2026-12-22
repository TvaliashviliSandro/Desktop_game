// Phone HUD (touch layouts only; the desktop keeps the Godot HUD): the mountain fills the screen.
//   top-left   a compact strip: Echo dial + number, lantern-bearers, beacons lit (+ the next one)
//   left edge  the Hush gauge as a thin vertical bar
//   top-right  "⋯" → speed, follow the group, walkable ground, menu
//   bottom-right (thumb zone) one round tool button that fans out the 8 tools + Move (with brush − / +),
//              Stop / Go, Undo, and Recenter while the view is away from the group
//   bottom-centre the path confirm bar (Bridge / Tunnel / Stairs: tap start, tap end, then ✓ or ✕)
// DOM writes only when a value changes.
import type { Game } from '../core/Game';
import { isBrush, isDrag, TOOL_COST, TOOL_NAMES, ToolId } from '../game/Tools';
import { ext, KIND_COLORS, kindIndex } from '../meta/contract';
import type { GameSpeed } from '../meta/GameSpeed';
import { arcPath, C, cairnArt, echoArt, lanternArt, svg, TOOL_HEX, toolIcon } from './kit';
import { button, el, setText, shield, toggle } from './dom';

export const MOVE_ICON =
  '<g fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"><path d="M0 -44V44M-44 0H44"/><path d="M-12 -32 0 -44 12 -32M-12 32 0 44 12 32M-32 -12 -44 0 -32 12M32 -12 44 0 32 12"/></g><circle r="8" fill="currentColor"/>';
const RECENTER_ICON =
  '<g fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round"><circle r="22"/><path d="M0 -44V-30M0 30V44M-44 0H-30M30 0H44"/></g><circle r="8" fill="currentColor"/>';
const UNDO_ICON =
  '<g fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"><path d="M-26 -8H14A22 22 0 0 1 14 36H-6"/><path d="M-10 -26-28 -8-10 10"/></g>';
const HUSH_RANGE = 30;
const ARC_A0 = Math.PI * 0.75;
const ARC_SWEEP = Math.PI * 1.5;
/** the fan: inner ring (closest to the thumb) then outer ring; -1 = Move */
const RINGS: number[][] = [
  [-1, ToolId.BRIDGE, ToolId.TUNNEL],
  [ToolId.STAIRS, ToolId.LANTERN, ToolId.CARVE],
  [ToolId.RAISE, ToolId.SMOOTH, ToolId.FLATTEN],
];
const RING_R = [100, 176, 252];

export interface PhoneHooks {
  menu(): void;
  message(t: string, s: number): void;
}

export class PhoneHud {
  readonly root: HTMLDivElement;
  readonly status: HTMLDivElement;
  readonly hush: HTMLDivElement;
  readonly fab: HTMLButtonElement;
  readonly halt: HTMLButtonElement;
  readonly undo: HTMLButtonElement;
  readonly recenter: HTMLButtonElement;
  readonly more: HTMLButtonElement;
  readonly fan: HTMLDivElement;
  readonly sheet: HTMLDivElement;
  readonly confirm: HTMLDivElement;
  private hint: HTMLDivElement;
  private echoArc: SVGPathElement;
  private echoNum: SVGTextElement;
  private lantN: HTMLSpanElement;
  private lost: HTMLSpanElement;
  private litN: HTMLSpanElement;
  private nextB: HTMLSpanElement;
  private hushFill: HTMLDivElement;
  private hushNum: HTMLSpanElement;
  private items = new Map<number, HTMLButtonElement>();
  private size: HTMLSpanElement;
  private speedBtns: HTMLButtonElement[] = [];
  private follow: HTMLButtonElement;
  private walk: HTMLButtonElement;
  private cText: HTMLSpanElement;
  private cOk: HTMLButtonElement;
  private echoS = -1;
  private gapS = 20;
  private hintT = 0;
  private last: Record<string, string> = {};
  fanOpen = false;
  sheetOpen = false;
  private slots: { b: HTMLButtonElement; a: number; r: number }[] = [];

  constructor(private game: Game, parent: HTMLElement, private speed: GameSpeed, private hooks: PhoneHooks) {
    const root = (this.root = el('div', 'phone', parent));
    // ---- status strip
    this.status = el('div', 'pstatus panel', root);
    this.status.innerHTML = `<svg class="pdial" viewBox="-30 -30 60 60" aria-hidden="true">
        <path d="${arcPath(0, 0, 24, ARC_A0, ARC_A0 + ARC_SWEEP)}" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="4.5" stroke-linecap="round"/>
        <path class="e-arc" d="${arcPath(0, 0, 24, ARC_A0, ARC_A0 + ARC_SWEEP)}" fill="none" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="0 999"/>
        <text class="e-num" y="7.5" text-anchor="middle">60</text></svg>
      <span class="pcap">ECHO</span><i class="psep"></i>
      <span class="pitem">${svg(lanternArt(1, C.warm, 1))}<span class="pn l-n">0</span><span class="plost"></span></span><i class="psep"></i>
      <span class="pitem">${svg(cairnArt(true))}<span class="pn b-n">0</span><span class="pnext"></span></span>`;
    const q = <T extends Element>(s: string): T => this.status.querySelector(s) as T;
    this.echoArc = q('.e-arc');
    this.echoNum = q('.e-num');
    this.lantN = q('.l-n');
    this.lost = q('.plost');
    this.litN = q('.b-n');
    this.nextB = q('.pnext');
    // ---- Hush: a thin bar at the left edge
    this.hush = el('div', 'phush', root, '<div class="track"><div class="fill"></div></div><span>0 m</span>');
    this.hushFill = this.hush.querySelector('.fill')!;
    this.hushNum = this.hush.querySelector('span')!;

    // ---- "⋯" sheet
    this.more = button('pbtn more', root, '<b>⋯</b>', () => this.setSheet(!this.sheetOpen));
    this.sheet = el('div', 'psheet panel', root);
    shield(this.sheet);
    if (speed.available) {
      const row = el('div', 'prow', this.sheet);
      el('span', 'plabel', row, 'Speed');
      for (let i = 0; i < 3; i++) this.speedBtns.push(button('shbtn', row, `${i + 1}×`, () => this.speed.set(i)));
    }
    this.follow = button('shbtn wide', this.sheet, 'Follow the group', () => {
      this.game.input.recenter();
      this.setSheet(false);
    });
    this.walk = button('shbtn wide', this.sheet, 'Walkable ground', () => {
      const wv = ext(this.game).walkView;
      if (!wv) return;
      if (wv.toggle) wv.toggle();
      else if (wv.setOn) wv.setOn(!wv.on);
      else wv.on = !wv.on;
      this.hooks.message(`Walkability view ${wv.on ? 'on' : 'off'}`, 2);
    });
    button('shbtn wide', this.sheet, 'Menu', () => {
      this.setSheet(false);
      this.hooks.menu();
    });

    // ---- thumb cluster
    this.recenter = button('pbtn recenter', root, svg(RECENTER_ICON), () => {
      this.game.input.recenter();
      this.hooks.message('Following the group.', 1.4);
    });
    this.undo = button('pbtn undo', root, svg(UNDO_ICON), () => this.game.tools.undoLast());
    this.halt = button('pbtn halt2', root, '', () => ext(this.game).state?.toggleHalt());
    this.fab = button('fab', root, '<span class="ic"></span>', () => this.setFan(!this.fanOpen));
    this.hint = el('div', 'phint', root);

    // ---- the fan of tools
    this.fan = el('div', 'fan', root);
    this.fan.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.target === this.fan) this.setFan(false); // tap outside the items closes it
    });
    RINGS.forEach((ring, ri) => {
      const r = RING_R[ri];
      ring.forEach((t, i) => {
        // a quarter circle from straight left (180°) to straight up (270°), around the button
        const a = Math.PI + (i / (ring.length - 1)) * (Math.PI / 2);
        const b = button('fitem', this.fan, `${svg(t < 0 ? MOVE_ICON : toolIcon(t))}<span>${t < 0 ? 'Move' : TOOL_NAMES[t]}</span>`, () => this.pick(t));
        this.slots.push({ b, a, r });
        b.style.setProperty('--tc', t < 0 ? C.cold : TOOL_HEX[t]);
        b.style.setProperty('--d', `${(ri * 3 + i) * 16}ms`);
        this.items.set(t, b);
      });
    });
    // short screens: the fan shrinks so its top item stays clear of the ⋯ button
    const place = (): void => {
      const k = Math.max(0.8, Math.min(1, (window.innerHeight - 140) / RING_R[2]));
      for (const { b, a, r } of this.slots) {
        b.style.setProperty('--x', `${Math.round(Math.cos(a) * r * k)}px`);
        b.style.setProperty('--y', `${Math.round(Math.sin(a) * r * k)}px`);
      }
    };
    place();
    window.addEventListener('resize', place);
    const bs = el('div', 'fsize panel', this.fan);
    button('bkey', bs, '−', () => this.game.tools.setRadius(this.game.tools.radius - 0.5));
    this.size = el('span', 'bsize', bs, '2.5 m');
    button('bkey', bs, '+', () => this.game.tools.setRadius(this.game.tools.radius + 0.5));

    // ---- path confirm (✓ / ✕)
    this.confirm = el('div', 'pconfirm', root);
    button('cbtn no', this.confirm, '✕', () => this.game.tools.cancelPath());
    this.cText = el('span', 'ctxt', this.confirm);
    this.cOk = button('cbtn ok', this.confirm, '✓', () => this.game.tools.confirmPath());

    // a touch anywhere else closes the ⋯ sheet
    document.addEventListener('pointerdown', (e) => {
      const t = e.target as Node;
      if (this.sheetOpen && !this.sheet.contains(t) && !this.more.contains(t)) this.setSheet(false);
    }, true);
    this.game.events.on('tool:changed', () => this.showHint());
    this.game.events.on('mode:move', () => this.showHint());
  }

  private pick(t: number): void {
    if (t < 0) this.game.tools.setMoveMode(true);
    else this.game.tools.setTool(t as ToolId);
    this.setFan(false);
  }

  setFan(on: boolean): void {
    this.fanOpen = on;
    if (on) this.setSheet(false);
    toggle(this.fan, 'open', on);
    toggle(this.root, 'fanopen', on);
    toggle(this.fab, 'open', on);
  }

  setSheet(on: boolean): void {
    this.sheetOpen = on;
    if (on && this.fanOpen) this.setFan(false);
    toggle(this.sheet, 'open', on);
    toggle(this.more, 'on', on);
  }

  /** close the menus (pause, game over) */
  closeAll(): void {
    if (this.fanOpen) this.setFan(false);
    if (this.sheetOpen) this.setSheet(false);
  }

  private showHint(): void {
    this.hintT = 3.2;
  }

  private hintText(): string {
    const t = this.game.tools;
    if (t.moveMode) return 'Drag to look · pinch to zoom · twist to turn';
    const echo = this.game.economy.echo;
    if (echo < 1) return 'Out of Echo · it returns slowly';
    if (isDrag(t.tool)) return t.pathA ? (t.pathB ? 'Tap ✓ to build' : 'Now tap the end point') : 'Tap the start point · drag to look';
    if (t.tool === ToolId.LANTERN) return `Tap to place · ${TOOL_COST[t.tool].toFixed(0)} Echo · tap one to remove`;
    if (t.tool === ToolId.FLATTEN) return 'Hold to level · the ring shows the brush';
    return 'Hold to shape · two fingers move the view';
  }

  private set(key: string, v: string): boolean {
    if (this.last[key] === v) return false;
    this.last[key] = v;
    return true;
  }

  update(dt: number): void {
    const g = ext(this.game);
    const eco = this.game.economy;
    const tools = this.game.tools;
    // ---- Echo dial
    this.echoS = this.echoS < 0 ? eco.echo : this.echoS + (eco.echo - this.echoS) * Math.min(1, dt * 6);
    const frac = Math.min(1, Math.max(0, this.echoS / Math.max(1, eco.echoMax)));
    if (this.set('echo', `${Math.round(this.echoS)}|${frac.toFixed(2)}`)) {
      this.echoArc.setAttribute('stroke-dasharray', frac > 0.005 ? `${(24 * ARC_SWEEP * frac).toFixed(1)} 999` : '0 999');
      this.echoNum.textContent = String(Math.round(this.echoS));
      toggle(this.status, 'low', this.echoS < 15);
    }
    // ---- lanterns / beacons
    const alive = g.pilgrims ? g.pilgrims.alive().filter((p) => !p.stray) : [];
    let stuck = 0;
    for (const p of alive) if (p.stuck) stuck++;
    if (this.set('lant', `${alive.length}|${stuck}`)) {
      this.lantN.textContent = String(alive.length);
      this.lost.textContent = stuck ? `?${stuck}` : '';
    }
    const lit = g.state?.beaconsLit ?? 0;
    const cur = g.beacons?.current;
    const ki = cur && !cur.lit ? kindIndex(cur.kind) : -1;
    if (this.set('lit', `${lit}|${ki}`)) {
      this.litN.textContent = String(lit);
      this.nextB.innerHTML = ki > 0 ? `<i style="background:${KIND_COLORS[ki]}"></i>` : '';
    }
    // ---- Hush gap
    let gap = 0;
    if (g.pilgrims && g.pilgrims.count() > 0 && alive.length > 0) gap = g.pilgrims.centroid().y - this.game.hushLevel;
    else if (!g.pilgrims) gap = this.game.rig.focusS.y - this.game.hushLevel;
    this.gapS += (gap - this.gapS) * Math.min(1, dt * 3);
    const fill = Math.min(1, Math.max(0, 1 - this.gapS / HUSH_RANGE));
    const danger = Math.min(1, Math.max(0, (14 - this.gapS) / 10));
    if (this.set('hush', `${fill.toFixed(2)}|${Math.max(0, Math.round(this.gapS))}`)) {
      this.hushFill.style.transform = `scaleY(${fill.toFixed(2)})`;
      setText(this.hushNum, `${Math.max(0, Math.round(this.gapS))} m`);
    }
    const db = danger > 0.6 ? 'd3' : danger > 0.35 ? 'd2' : danger > 0.05 ? 'd1' : '';
    if (this.set('hd', db)) this.hush.className = `phush ${db}`;

    // ---- tool button
    const sel = tools.moveMode ? -1 : tools.tool;
    if (this.set('sel', String(sel))) {
      (this.fab.firstElementChild as HTMLElement).innerHTML = svg(sel < 0 ? MOVE_ICON : toolIcon(sel));
      this.fab.style.setProperty('--tc', sel < 0 ? C.cold : TOOL_HEX[sel]);
      this.items.forEach((b, t) => toggle(b, 'sel', t === sel));
      toggle(this.fab, 'tool', sel >= 0);
    }
    let broke = '';
    for (let i = 0; i < 8; i++) broke += eco.echo < TOOL_COST[i] * 0.5 ? '1' : '0';
    if (this.set('broke', broke)) this.items.forEach((b, t) => t >= 0 && toggle(b, 'broke', broke[t] === '1'));
    if (this.fanOpen) {
      const brush = sel >= 0 && isBrush(sel as ToolId);
      setText(this.size, brush ? `${tools.radius.toFixed(1)} m` : 'brush');
    }
    // hint pill (a few seconds after picking a tool, and while a path is being placed)
    this.hintT -= dt;
    const path = !tools.moveMode && isDrag(tools.tool) && !!tools.pathA && !tools.pathB;
    const hint = this.hintT > 0 || path ? this.hintText() : '';
    if (this.set('hint', hint)) {
      if (hint) setText(this.hint, hint);
      toggle(this.hint, 'show', !!hint);
      this.hint.style.setProperty('--tc', sel < 0 ? C.cold : TOOL_HEX[sel]);
    }

    // ---- Stop / Go, Undo, Recenter
    const st = g.state;
    const halted = !!st?.halted;
    if (this.set('halt', halted ? 'go' : 'stop')) {
      this.halt.className = `pbtn halt2 ${halted ? 'go' : 'stop'}`;
      this.halt.innerHTML = halted ? '<i>▶</i><span>Go</span>' : '<i>■</i><span>Stop</span>';
    }
    const n = (tools as unknown as { undoStack?: unknown[] }).undoStack?.length ?? 1;
    if (this.undo.disabled !== (n === 0)) this.undo.disabled = n === 0;
    const rig = this.game.rig;
    if (this.set('rc', rig.following ? '1' : '0')) toggle(this.recenter, 'show', !rig.following);

    // ---- path confirm
    const pending = tools.pathPending && !tools.moveMode;
    const placing = !tools.moveMode && !!tools.pathA;
    if (this.set('cf', `${placing ? 1 : 0}${pending ? 1 : 0}`)) {
      toggle(this.confirm, 'show', placing);
      toggle(this.confirm, 'ready', pending);
    }
    if (placing) {
      const cost = tools.pathCost();
      const ok = eco.echo >= cost;
      const txt = pending ? `${Math.ceil(cost)} Echo${ok ? '' : ' · not enough'}` : 'Tap the end';
      setText(this.cText, txt);
      if (this.cOk.disabled !== (pending && !ok)) this.cOk.disabled = pending && !ok;
      this.confirm.style.setProperty('--tc', TOOL_HEX[tools.tool]);
    }

    // ---- sheet state
    if (this.sheetOpen) {
      this.speedBtns.forEach((b, i) => toggle(b, 'on', this.speed.index === i));
      toggle(this.follow, 'on', rig.following && !rig.followTarget);
      const wv = g.walkView;
      toggle(this.walk, 'gone', !wv);
      if (wv) toggle(this.walk, 'on', !!wv.on);
    }
  }
}
