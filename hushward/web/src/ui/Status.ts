// Top-left status cluster (ui/status_cluster.gd): Echo arc gauge, lantern-bearers (with "?" / "!" for
// those who lost the way and dark lanterns for those gone quiet), beacons lit + the next one, and the
// Hush depth gauge. One SVG in the Godot design space (540 × 180), scaled by the UI; DOM writes only
// when a value changes.
import type { Game } from '../core/Game';
import { ext, KIND_COLORS, KIND_NAMES, kindIndex } from '../meta/contract';
import { arcPath, at, C, cairnArt, echoArt, glow, lanternArt, pilgrimArt } from './kit';
import { el, setHTML, toggle } from './dom';

const W = 540;
const H = 180;
const MAX_LANTERNS = 10;
const MAX_CAIRNS = 8;
const HUSH_RANGE = 30;
const EC = { x: 88, y: 90, r: 58 };
const A0 = Math.PI * 0.75;
const SWEEP = Math.PI * 1.5;
const ARC_LEN = EC.r * SWEEP;
const HR = { x: W - 58, y: 50, w: 18, h: 94 };

export class Status {
  readonly root: HTMLDivElement;
  private echoArc: SVGPathElement;
  private echoHalo: SVGPathElement;
  private echoHi: SVGPathElement;
  private echoTip: SVGGElement;
  private echoNum: SVGTextElement;
  private echoBox: SVGGElement;
  private lanterns: SVGGElement;
  private lanternN: SVGTSpanElement;
  private lostWay: SVGTSpanElement;
  private beacons: SVGGElement;
  private litN: SVGTSpanElement;
  private hushFill: SVGGElement;
  private hushText: SVGTextElement;
  private hushBox: SVGGElement;
  private echoS = -1;
  private gapS = 20;
  private lastEcho = '';
  private lastLanterns = '';
  private lastBeacons = '';
  private lastHush = '';
  private lastDanger = -1;

  constructor(private game: Game, parent: HTMLElement) {
    this.root = el('div', 'status panel', parent);
    // echo ticks
    let ticks = '';
    for (let i = 0; i <= 10; i++) {
      const a = A0 + (SWEEP * i) / 10;
      const dx = Math.cos(a), dy = Math.sin(a);
      const r1 = EC.r - 12, r2 = EC.r - (i % 5 === 0 ? 16 : 14);
      ticks += `<line x1="${EC.x + dx * r1}" y1="${EC.y + dy * r1}" x2="${EC.x + dx * r2}" y2="${EC.y + dy * r2}" stroke="#fff" stroke-opacity="${i % 5 === 0 ? 0.18 : 0.09}" stroke-width="1.2"/>`;
    }
    const arc = arcPath(EC.x, EC.y, EC.r, A0, A0 + SWEEP);
    // hush gauge wave (wider than the gauge, slides sideways; clipped to the track)
    let wave = 'M-20 0';
    for (let i = 0; i <= 16; i++) wave += `L${-20 + i * 4.5} ${(Math.sin(i * 1.1) * 1.6).toFixed(2)}`;
    const waveBody = wave + `L52 140L-20 140Z`;
    this.root.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="status-svg" aria-hidden="true">
      <defs><clipPath id="hushclip"><rect x="${HR.x}" y="${HR.y}" width="${HR.w}" height="${HR.h}" rx="9"/></clipPath></defs>
      <g class="echo">
        <path d="${arc}" fill="none" stroke="#fff" stroke-opacity=".1" stroke-width="9" stroke-linecap="round"/>
        ${ticks}
        <g class="echo-glow">${glow(EC.x, EC.y, EC.r * 0.9, C.cold, 0.12)}</g>
        <path class="e-halo" d="${arc}" fill="none" stroke-opacity=".22" stroke-width="16" stroke-linecap="round" stroke-dasharray="0 999"/>
        <path class="e-arc" d="${arc}" fill="none" stroke-width="7" stroke-linecap="round" stroke-dasharray="0 999"/>
        <path class="e-hi" d="${arc}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="2" stroke-linecap="round" stroke-dasharray="0 999"/>
        <g class="e-tip">${glow(0, 0, 22, C.cold, 0.9)}<circle r="4" fill="#fff" fill-opacity=".95"/></g>
        <g class="e-icon">${at(EC.x, EC.y - 24, 20, echoArt('currentColor', 0.85))}</g>
        <text class="e-num" x="${EC.x}" y="${EC.y + 14}" text-anchor="middle">60</text>
        <text class="cap e-cap" x="${EC.x}" y="${EC.y + EC.r * 0.84}" text-anchor="middle">ECHO</text>
      </g>
      <line x1="164" y1="26" x2="164" y2="${H - 26}" stroke="#fff" stroke-opacity=".07"/>
      <text class="cap" x="190" y="36">LANTERNS<tspan class="num l-n" dx="10">0</tspan><tspan class="lostway" dx="16"></tspan></text>
      <g class="l-row"></g>
      <text class="cap" x="190" y="112">BEACONS LIT<tspan class="num b-n" dx="10">0</tspan></text>
      <g class="b-row"></g>
      <line x1="${W - 88}" y1="26" x2="${W - 88}" y2="${H - 26}" stroke="#fff" stroke-opacity=".07"/>
      <g class="hush">
        <text class="cap" x="${HR.x + HR.w / 2}" y="${HR.y - 30}" text-anchor="middle">HUSH</text>
        <rect x="${HR.x}" y="${HR.y}" width="${HR.w}" height="${HR.h}" rx="9" fill="#fff" fill-opacity=".06" stroke="#fff" stroke-opacity=".1"/>
        <g clip-path="url(#hushclip)"><g class="h-fill"><g class="h-wave"><path d="${waveBody}" fill="currentColor" fill-opacity=".55"/><path d="${wave}" fill="none" stroke="currentColor" stroke-width="1.6"/></g>${glow(HR.x + HR.w / 2, 0, 16, C.cold, 0.5)}</g></g>
        ${at(HR.x + HR.w / 2, HR.y - 8, 22, pilgrimArt('#d9dff2', 1))}
        ${[1, 2, 3, 4].map((i) => `<line x1="${HR.x - 7}" x2="${HR.x - 3}" y1="${HR.y + (HR.h * i) / 4}" y2="${HR.y + (HR.h * i) / 4}" stroke="#fff" stroke-opacity=".2"/>`).join('')}
        <text class="h-num" x="${HR.x + HR.w / 2}" y="${HR.y + HR.h + 22}" text-anchor="middle">0 m</text>
      </g>
    </svg>`;
    const q = <T extends Element>(s: string): T => this.root.querySelector(s) as T;
    this.echoArc = q('.e-arc');
    this.echoHalo = q('.e-halo');
    this.echoHi = q('.e-hi');
    this.echoTip = q('.e-tip');
    this.echoNum = q('.e-num');
    this.echoBox = q('.echo');
    this.lanterns = q('.l-row');
    this.lanternN = q('.l-n');
    this.lostWay = q('.lostway');
    this.beacons = q('.b-row');
    this.litN = q('.b-n');
    this.hushFill = q('.h-fill');
    this.hushText = q('.h-num');
    this.hushBox = q('.hush');
  }

  update(dt: number): void {
    const g = ext(this.game);
    const eco = this.game.economy;
    // ---- Echo
    this.echoS = this.echoS < 0 ? eco.echo : this.echoS + (eco.echo - this.echoS) * Math.min(1, dt * 6);
    const frac = Math.min(1, Math.max(0, this.echoS / Math.max(1, eco.echoMax)));
    const ek = `${Math.round(this.echoS)}|${frac.toFixed(3)}`;
    if (ek !== this.lastEcho) {
      this.lastEcho = ek;
      const d = `${(ARC_LEN * frac).toFixed(1)} 999`;
      for (const p of [this.echoArc, this.echoHalo, this.echoHi]) p.setAttribute('stroke-dasharray', frac > 0.002 ? d : '0 999');
      const a1 = A0 + SWEEP * frac;
      this.echoTip.setAttribute('transform', `translate(${(EC.x + Math.cos(a1) * EC.r).toFixed(1)} ${(EC.y + Math.sin(a1) * EC.r).toFixed(1)})`);
      this.echoTip.style.display = frac > 0.002 ? '' : 'none';
      this.echoNum.textContent = String(Math.round(this.echoS));
      toggle(this.echoBox, 'low', this.echoS < 15);
    }
    // ---- lanterns
    const alive = g.pilgrims ? g.pilgrims.alive().filter((p) => !p.stray) : [];
    const lost = g.state?.lost ?? 0;
    let sig = `${alive.length}|${lost}|`;
    for (const p of alive) sig += p.stuck ? (p.mark === '!' ? '!' : '?') : (p.quietness ?? 0) > 0.05 ? (p.quietness! * 10).toFixed(0) : '.';
    if (sig !== this.lastLanterns) {
      this.lastLanterns = sig;
      this.lanternN.textContent = String(alive.length);
      const stuckN = alive.filter((p) => p.stuck).length;
      this.lostWay.textContent = stuckN > 0 ? `${stuckN} LOST THE WAY` : '';
      let s = '';
      const step = 29;
      const y = 72;
      let i = 0;
      for (const p of alive) {
        if (i >= MAX_LANTERNS) break;
        const cx = 204 + i * step;
        const quiet = Math.min(1, Math.max(0, p.quietness ?? 0));
        if (p.stuck) {
          const danger = p.mark === '!';
          const pc = danger ? C.danger : C.warm;
          s += `<g class="stuck" style="animation-delay:${(-i * 0.16).toFixed(2)}s">${glow(cx, y, 24, pc, 0.55)}<circle cx="${cx}" cy="${y + 1}" r="15" fill="none" stroke="${pc}" stroke-width="1.8"/></g>`;
          s += `<text class="mark" x="${cx}" y="${y - 19}" text-anchor="middle" fill="${pc}">${danger ? '!' : '?'}</text>`;
        }
        const tint = quiet > 0 ? mixHex(C.warm, C.coldDim, quiet) : C.warm;
        s += at(cx, y, 32, lanternArt(1 - quiet * 0.85, tint, 1 - quiet * 0.35));
        i++;
      }
      if (alive.length > MAX_LANTERNS) s += `<text class="more" x="${204 + i * step - 6}" y="${y + 6}">+${alive.length - MAX_LANTERNS}</text>`;
      else for (let k = 0; k < Math.min(lost, MAX_LANTERNS - i); k++) s += at(204 + (i + k) * step, y, 28, lanternArt(0, C.coldDim, 0.5));
      setHTML(this.lanterns, s);
    }
    // ---- beacons
    const lit = g.state?.beaconsLit ?? 0;
    const cur = g.beacons?.current;
    const ki = cur && !cur.lit ? kindIndex(cur.kind) : -1;
    const bk = `${lit}|${ki}`;
    if (bk !== this.lastBeacons) {
      this.lastBeacons = bk;
      this.litN.textContent = String(lit);
      let s = '';
      const y = 146;
      const shown = Math.min(lit, MAX_CAIRNS);
      for (let i = 0; i < shown; i++) s += at(204 + i * 30, y, 32, cairnArt(true));
      let nx = 204 + shown * 30;
      if (lit > MAX_CAIRNS) {
        s += `<text class="more" x="${nx - 6}" y="${y + 6}">+${lit - MAX_CAIRNS}</text>`;
        nx += 26;
      }
      if (ki >= 0) {
        const kc = KIND_COLORS[ki];
        s += `<g class="next">${at(nx, y, 32, cairnArt(false, kc))}</g>`;
        if (ki !== 0) s += `<text class="kind" x="${nx + 22}" y="${y + 6}" fill="${kc}">${KIND_NAMES[ki]}</text>`;
      }
      setHTML(this.beacons, s);
    }
    // ---- Hush gauge
    let gap = 0;
    if (g.pilgrims && g.pilgrims.count() > 0 && alive.length > 0) gap = g.pilgrims.centroid().y - this.game.hushLevel;
    else if (!g.pilgrims) gap = this.game.rig.focusS.y - this.game.hushLevel;
    this.gapS += (gap - this.gapS) * Math.min(1, dt * 3);
    const danger = Math.min(1, Math.max(0, (14 - this.gapS) / 10));
    const fill = Math.min(1, Math.max(0, 1 - this.gapS / HUSH_RANGE));
    const fh = HR.h * fill;
    const hk = `${fh.toFixed(1)}|${Math.max(0, Math.round(this.gapS))}`;
    if (hk !== this.lastHush) {
      this.lastHush = hk;
      this.hushFill.setAttribute('transform', `translate(${HR.x} ${(HR.y + HR.h - fh).toFixed(1)})`);
      this.hushFill.style.display = fh > 8 ? '' : 'none';
      this.hushText.textContent = `${Math.max(0, Math.round(this.gapS))} m`;
    }
    const db = danger > 0.6 ? 3 : danger > 0.35 ? 2 : danger > 0.05 ? 1 : 0;
    if (db !== this.lastDanger) {
      this.lastDanger = db;
      this.hushBox.setAttribute('class', `hush d${db}`);
    }
  }
}

function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s: number): number => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
  return '#' + ((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1);
}
