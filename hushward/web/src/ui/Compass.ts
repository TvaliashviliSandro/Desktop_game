// Compass strip, top centre (ui/compass.gd, T1-12): N / E / S / W and ticks turn with the camera; icons
// show the current beacon, guide lanterns (numbered in walking order) and pilgrims who lost the way
// ("?" amber, "!" red). Things behind you sit at the strip's ends, dimmed, with a chevron. Below: the
// distance from the group to the beacon. Everything moves with transforms (no layout per frame).
import * as THREE from 'three';
import type { Game } from '../core/Game';
import { ext, KIND_COLORS, KIND_NAMES, kindIndex } from '../meta/contract';
import { C, cairnArt, glow, lanternArt, svg } from './kit';
import { el, setText } from './dom';

const W = 420;
const SPAN = Math.PI * 0.75;
const heading = (dx: number, dz: number): number => Math.atan2(-dx, -dz);
const wrap = (a: number): number => {
  a = (a + Math.PI) % (Math.PI * 2);
  return (a < 0 ? a + Math.PI * 2 : a) - Math.PI;
};

interface Mark { e: HTMLDivElement; n?: HTMLSpanElement }

export class Compass {
  readonly root: HTMLDivElement;
  private strip: HTMLDivElement;
  private ticks: HTMLDivElement[] = [];
  private beacon: HTMLDivElement;
  private beaconKind = -1;
  private dist: HTMLDivElement;
  private distText: HTMLSpanElement;
  private lanterns: Mark[] = [];
  private stuck: Mark[] = [];
  private v = new THREE.Vector3();
  private scale = 1;

  constructor(private game: Game, parent: HTMLElement) {
    this.root = el('div', 'compass', parent);
    this.strip = el('div', 'strip panel', this.root);
    for (let k = 0; k < 24; k++) {
      const t = el('div', k % 6 === 0 ? 'letter' : k % 3 === 0 ? 'tick big' : 'tick', this.strip);
      if (k % 6 === 0) t.textContent = ['N', 'W', 'S', 'E'][k / 6];
      if (k === 0) t.classList.add('north');
      this.ticks.push(t);
    }
    el('div', 'notch', this.strip);
    this.beacon = el('div', 'cmark beacon', this.strip);
    this.dist = el('div', 'cdist', this.root, '<i></i><span></span><i></i>');
    this.distText = this.dist.querySelector('span')!;
  }

  /** design px → CSS px (the strip is W design units wide) */
  setScale(k: number): void {
    this.scale = k;
  }

  private x(rel: number): number {
    return (W / 2 - Math.max(-1, Math.min(1, rel / SPAN)) * (W / 2 - 18)) * this.scale;
  }

  /** strip x (CSS px) + alpha for a world point seen from the camera */
  private place(from: THREE.Vector3, to: THREE.Vector3, ch: number): [number, number, number] {
    const dx = to.x - from.x, dz = to.z - from.z;
    if (Math.hypot(dx, dz) < 0.5) return [this.x(0), 1, 0];
    const rel = wrap(heading(dx, dz) - ch);
    if (Math.abs(rel) > SPAN) return [this.x(rel), 0.55, -Math.sign(rel)];
    return [this.x(rel), 1, 0];
  }

  private pool(list: Mark[], n: number, make: () => Mark): void {
    while (list.length < n) list.push(make());
    for (let i = 0; i < list.length; i++) list[i].e.style.display = i < n ? '' : 'none';
  }

  update(): void {
    const g = ext(this.game);
    const cam = this.game.renderer.camera;
    const f = cam.getWorldDirection(this.v);
    let ch: number;
    if (Math.hypot(f.x, f.z) < 0.01) {
      const up = this.v.set(0, 1, 0).applyQuaternion(cam.quaternion);
      ch = heading(up.x, up.z);
    } else ch = heading(f.x, f.z);
    for (let k = 0; k < 24; k++) {
      const rel = wrap((k * Math.PI * 2) / 24 - ch);
      const t = this.ticks[k];
      if (Math.abs(rel) > SPAN) {
        t.style.opacity = '0';
        continue;
      }
      const fade = 1 - Math.pow(Math.abs(rel) / SPAN, 2);
      t.style.opacity = (0.9 * fade).toFixed(2);
      t.style.transform = `translate3d(${this.x(rel).toFixed(1)}px,0,0)`;
    }
    const from = cam.position;
    // guide lanterns, numbered in walking order
    const ls = g.guides?.lanterns ?? [];
    this.pool(this.lanterns, ls.length, () => {
      const e = el('div', 'cmark lantern', this.strip, svg(lanternArt(1)) + '<span></span>');
      return { e, n: e.querySelector('span')! };
    });
    for (let i = 0; i < ls.length; i++) {
      const [x, a, side] = this.place(from, ls[i], ch);
      const m = this.lanterns[i];
      m.e.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`;
      m.e.style.opacity = String(a);
      m.e.classList.toggle('behind', side !== 0);
      setText(m.n!, String(i + 1));
    }
    // the beacon
    const b = g.beacons?.current;
    const st = g.state;
    if (b && !b.lit) {
      const ki = kindIndex(b.kind);
      if (ki !== this.beaconKind) {
        this.beaconKind = ki;
        this.beacon.innerHTML = svg(glow(0, 0, 100, KIND_COLORS[ki], 0.3) + cairnArt(true, KIND_COLORS[ki]));
        this.dist.style.setProperty('--kc', KIND_COLORS[ki]);
      }
      const [x, a, side] = this.place(from, b.position, ch);
      this.beacon.style.display = '';
      this.beacon.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`;
      this.beacon.style.opacity = String(a);
      this.beacon.classList.toggle('behind', side !== 0);
      this.beacon.classList.toggle('left', side > 0);
      const c = g.pilgrims && g.pilgrims.count() > 0 ? g.pilgrims.centroid() : this.game.rig.focusS;
      const d = Math.hypot(b.position.x - c.x, b.position.z - c.z);
      setText(this.distText, `${KIND_NAMES[ki].toUpperCase()}  ·  ${Math.floor(d)} m`);
      this.dist.style.display = '';
    } else {
      this.beacon.style.display = 'none';
      this.dist.style.display = 'none';
    }
    // stuck pilgrims, on top: they matter most
    const stuck = (g.pilgrims?.alive() ?? []).filter((p) => p.stuck);
    this.pool(this.stuck, stuck.length, () => {
      const e = el('div', 'cmark stuck', this.strip, '<span></span>');
      return { e, n: e.querySelector('span')! };
    });
    for (let i = 0; i < stuck.length; i++) {
      const p = stuck[i];
      const [x, a] = this.place(from, p.position, ch);
      const m = this.stuck[i];
      const mark = p.mark === '!' ? '!' : '?';
      m.e.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`;
      m.e.style.opacity = String(a);
      m.e.classList.toggle('danger', mark === '!');
      setText(m.n!, mark);
    }
    this.root.style.visibility = st?.started && !st.gameOver ? '' : 'hidden';
    void C;
  }
}
