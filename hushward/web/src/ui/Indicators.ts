// World-space markers (ui/indicators.gd): the current beacon (a bobbing diamond with its distance when
// visible, an arrow disc at the screen edge when not) and pilgrims who lost the way (edge discs with
// "?" / "!" and their name). T1-02 tap-to-jump: tapping an edge marker or a stuck pilgrim's "?" moves
// the camera there (stops following; Follow / F goes back to the group).
import * as THREE from 'three';
import type { Game } from '../core/Game';
import { ext, KIND_COLORS, KIND_NAMES, kindIndex, type PilgrimLike } from '../meta/contract';
import { C, cairnArt, svg } from './kit';
import { button, el, setText } from './dom';

interface Marker { e: HTMLButtonElement; label: HTMLSpanElement; mark?: HTMLSpanElement; arrow: HTMLElement; target: THREE.Vector3 }

export class Indicators {
  readonly root: HTMLDivElement;
  private beaconEdge: Marker;
  private beaconOn: HTMLDivElement;
  private beaconOnLabel: HTMLSpanElement;
  private beaconKind = -1;
  private edges: Marker[] = [];
  private hits: Marker[] = [];
  private v = new THREE.Vector3();
  private w = 0;
  private h = 0;
  /** screen rects markers must stay clear of (status panel, tool bar, dock…) */
  avoid: DOMRect[] = [];
  /** the area edge markers live in (CSS px) */
  safe = { x0: 70, y0: 120, x1: 800, y1: 300 };
  jumpEnabled = true;
  /** font scale of the pills relative to 12 px */
  textScale = 1;
  private tb = new THREE.Vector3();
  private t = 0;

  constructor(private game: Game, parent: HTMLElement) {
    this.root = el('div', 'indicators', parent);
    this.beaconOn = el('div', 'bmark', this.root, '<i class="dia"></i><span class="pill"></span>');
    this.beaconOnLabel = this.beaconOn.querySelector('span')!;
    this.beaconEdge = this.makeEdge('beacon');
  }

  private makeEdge(kind: 'beacon' | 'pilgrim'): Marker {
    const target = new THREE.Vector3();
    const e = button(`edge ${kind}`, this.root, `<i class="arrow"></i><b class="disc"></b><span class="pill"></span>`, () => this.jump(target));
    const m: Marker = { e, label: e.querySelector('.pill')!, arrow: e.querySelector('.arrow')!, target };
    if (kind === 'pilgrim') {
      m.mark = el('span', 'mk', e.querySelector('.disc') as HTMLElement);
    }
    return m;
  }

  private makeHit(): Marker {
    const target = new THREE.Vector3();
    const e = button('qhit', this.root, '<span></span>', () => this.jump(target));
    return { e, label: e.querySelector('span')!, arrow: e, target };
  }

  resize(w: number, h: number): void {
    this.w = w;
    this.h = h;
  }

  /** Point the camera at a world position (stops following the group). */
  jump(pos: THREE.Vector3): void {
    if (!this.jumpEnabled) return;
    const rig = this.game.rig;
    rig.following = false;
    rig.followTarget = null;
    rig.focus.copy(pos);
    if (rig.distance > 60) rig.distance = 45;
    this.game.events.emit('camera:follow', { on: false });
  }

  /** screen position (CSS px) of a world point; behind = mirrored through the centre */
  private project(p: THREE.Vector3): { x: number; y: number; on: boolean } {
    const cam = this.game.renderer.camera;
    const v = this.v.copy(p).applyMatrix4(cam.matrixWorldInverse);
    const behind = v.z > 0;
    v.applyMatrix4(cam.projectionMatrix);
    let x = ((v.x + 1) / 2) * this.w;
    let y = ((1 - v.y) / 2) * this.h;
    if (behind) {
      x = this.w / 2 - (x - this.w / 2) * 1000;
      y = this.h / 2 - (y - this.h / 2) * 1000;
    }
    let on = !behind && x > 30 && y > 30 && x < this.w - 30 && y < this.h - 30;
    if (on) for (const r of this.avoid) if (x > r.left - 12 && x < r.right + 12 && y > r.top - 12 && y < r.bottom + 12) on = false;
    return { x, y, on };
  }

  /** a marker (60 px hit circle) here would sit on a button */
  private blocked(x: number, y: number): boolean {
    for (const r of this.avoid) if (r.width && x > r.left - 34 && x < r.right + 34 && y > r.top - 34 && y < r.bottom + 34) return true;
    return false;
  }

  private edgePoint(x: number, y: number): [number, number, number, number] {
    const s = this.safe;
    const cx = (s.x0 + s.x1) / 2, cy = (s.y0 + s.y1) / 2;
    let dx = x - cx, dy = y - cy;
    if (Math.hypot(dx, dy) < 0.001) dy = -1;
    const tx = (dx > 0 ? s.x1 - cx : cx - s.x0) / Math.max(0.0001, Math.abs(dx));
    const ty = (dy > 0 ? s.y1 - cy : cy - s.y0) / Math.max(0.0001, Math.abs(dy));
    const k = Math.min(tx, ty);
    const l = Math.hypot(dx, dy);
    return [cx + dx * k, cy + dy * k, dx / l, dy / l];
  }

  private placeEdge(m: Marker, x: number, y: number, label: string): void {
    let [px, py] = this.edgePoint(x, y);
    const [, , dx, dy] = this.edgePoint(x, y);
    // never under a button (the phone's thumb cluster lives on the right edge): slide along the edge of the
    // marker area to the nearest clear spot
    if (this.blocked(px, py)) {
      const sf = this.safe, W = sf.x1 - sf.x0, H = sf.y1 - sf.y0, per = 2 * (W + H);
      const at = (t: number): [number, number] => {
        t = ((t % per) + per) % per;
        if (t < W) return [sf.x0 + t, sf.y0];
        if (t < W + H) return [sf.x1, sf.y0 + t - W];
        if (t < 2 * W + H) return [sf.x1 - (t - W - H), sf.y1];
        return [sf.x0, sf.y1 - (t - 2 * W - H)];
      };
      let t0 = 0;
      if (Math.abs(py - sf.y0) < 1) t0 = px - sf.x0;
      else if (Math.abs(px - sf.x1) < 1) t0 = W + py - sf.y0;
      else if (Math.abs(py - sf.y1) < 1) t0 = W + H + sf.x1 - px;
      else t0 = 2 * W + H + sf.y1 - py;
      for (let k = 1; k * 8 < per / 2; k++) {
        const a1 = at(t0 + k * 8), a2 = at(t0 - k * 8);
        if (!this.blocked(a1[0], a1[1])) { [px, py] = a1; break; }
        if (!this.blocked(a2[0], a2[1])) { [px, py] = a2; break; }
      }
    }
    m.e.style.display = '';
    m.e.style.transform = `translate3d(${px.toFixed(1)}px,${py.toFixed(1)}px,0)`;
    m.arrow.style.transform = `rotate(${Math.atan2(dy, dx).toFixed(3)}rad)`;
    setText(m.label, label);
    // the label sits on the side facing the screen centre
    const lw = label.length * 7.4 * this.textScale + 24; // estimate: no layout read per frame
    const ox = -dx * (40 + lw * 0.5 * Math.abs(dx)) - lw / 2;
    const oy = -dy * (40 + 6 * Math.abs(dy)) - 12;
    m.label.style.transform = `translate(${ox.toFixed(0)}px,${oy.toFixed(0)}px)`;
  }

  update(dt: number): void {
    this.t += dt;
    const g = ext(this.game);
    const st = g.state;
    const live = !!st?.started && !st.gameOver;
    this.root.style.visibility = live ? '' : 'hidden';
    if (!live) return;
    const pl = g.pilgrims;
    const c = pl && pl.count() > 0 ? pl.centroid() : this.game.rig.focusS;
    // ---- beacon
    const b = g.beacons?.current;
    if (b && !b.lit) {
      const ki = kindIndex(b.kind);
      if (ki !== this.beaconKind) {
        this.beaconKind = ki;
        const kc = KIND_COLORS[ki];
        this.beaconOn.style.setProperty('--kc', kc);
        this.beaconEdge.e.style.setProperty('--kc', kc);
        this.beaconEdge.e.querySelector('.disc')!.innerHTML = svg(cairnArt(true, kc));
      }
      const pr = this.project(this.tb.copy(b.position).setY(b.position.y + 4));
      const label = `${KIND_NAMES[ki].toUpperCase()}  ·  ${Math.floor(Math.hypot(b.position.x - c.x, b.position.z - c.z))} m`;
      if (pr.on) {
        this.beaconEdge.e.style.display = 'none';
        this.beaconOn.style.display = '';
        // the diamond + its pill (~150 × 60 px above the point) never sit under a button: drop below it
        let y = pr.y;
        for (const r of this.avoid) if (r.width && pr.x + 80 > r.left && pr.x - 80 < r.right && y - 70 < r.bottom && y + 6 > r.top) y = Math.max(y, r.bottom + 72);
        this.beaconOn.style.transform = `translate3d(${pr.x.toFixed(1)}px,${(y - 26 + Math.sin(this.t * 2.2) * 4).toFixed(1)}px,0)`;
        setText(this.beaconOnLabel, label);
      } else {
        this.beaconOn.style.display = 'none';
        this.beaconEdge.target.copy(b.position);
        this.placeEdge(this.beaconEdge, pr.x, pr.y, label);
      }
    } else {
      this.beaconOn.style.display = 'none';
      this.beaconEdge.e.style.display = 'none';
    }
    // ---- pilgrims who lost the way
    const stuck: PilgrimLike[] = pl ? pl.alive().filter((p) => p.stuck) : [];
    let ne = 0, nh = 0;
    for (const p of stuck) {
      const pr = this.project(this.v.copy(p.position).setY(p.position.y + 1.5));
      const mark = p.mark === '!' ? '!' : '?';
      if (pr.on) {
        // the "?" floats over the pilgrim (drawn by the pilgrims port): make it tappable
        if (!this.jumpEnabled) continue;
        const q = this.project(this.v.copy(p.position).setY(p.position.y + 2.6));
        if (!q.on) continue;
        if (nh >= this.hits.length) this.hits.push(this.makeHit());
        const m = this.hits[nh++];
        m.target.copy(p.position);
        m.e.style.display = '';
        m.e.style.transform = `translate3d(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px,0)`;
      } else {
        if (ne >= this.edges.length) this.edges.push(this.makeEdge('pilgrim'));
        const m = this.edges[ne++];
        m.target.copy(p.position);
        m.e.classList.toggle('danger', mark === '!');
        setText(m.mark!, mark);
        this.placeEdge(m, pr.x, pr.y, (p.name || 'Pilgrim').toUpperCase());
      }
    }
    for (let i = ne; i < this.edges.length; i++) this.edges[i].e.style.display = 'none';
    for (let i = nh; i < this.hits.length; i++) this.hits[i].e.style.display = 'none';
    void C;
  }
}
