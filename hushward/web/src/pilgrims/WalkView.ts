// Walkability view (extras/walk_view.gd, key V): shows where the pilgrims can walk. Green = the baked
// navmesh, with a world-space 1 m grid so it reads as an overlay; orange ribbon = its outer edge (a drop,
// a wall too steep to climb, or the edge of the baked area). Built per navmesh tile from the detail
// triangles the worker sends with each tile (they lie on the ground, like Godot's navmesh polygons), rebuilt
// only when that tile is re-baked or what the pilgrims can reach changes, and only while the view is on.
// Only polygons the pilgrims can actually walk to are drawn: not islands out of reach, not ground outside
// the bake box (paths never use it).
import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { NavBaker } from '../nav/NavBaker';

const LIFT = 0.08;

export class WalkView {
  readonly root = new THREE.Group();
  on = false;
  private fillMat: THREE.ShaderMaterial;
  private edgeMat: THREE.MeshBasicMaterial;
  private tiles = new Map<string, { fill: THREE.Mesh; edge: THREE.Mesh | null; ver: number }>();
  private dirty = new Set<string>();
  private pulse = { value: 0 };
  lastRebuildMs = 0;

  /** Detour refs of the polygons reachable from the pilgrims (null: not known yet, draw everything) */
  private reach: Set<number> | null = null;
  private reachVer = -1;
  private reachT = 0;

  constructor(private nav: NavBaker, private events: EventBus, private sources: () => THREE.Vector3[] = () => []) {
    this.fillMat = new THREE.ShaderMaterial({
      uniforms: { tint: { value: new THREE.Color(0.25, 1.0, 0.45) }, alpha: { value: 0.32 }, grid: { value: 1.0 }, pulse: this.pulse },
      vertexShader: /* glsl */ `
        attribute float rim;
        varying vec3 wpos;
        varying float vRim;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          wpos = w.xyz;
          vRim = rim;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 tint; uniform float alpha; uniform float grid; uniform float pulse;
        varying vec3 wpos; varying float vRim;
        void main() {
          vec2 g = abs(fract(wpos.xz / grid - 0.5) - 0.5) / fwidth(wpos.xz / grid);
          float line = 1.0 - clamp(min(g.x, g.y), 0.0, 1.0);
          float rim = 1.0 - vRim;
          vec3 col = mix(tint * 0.8, vec3(0.85, 1.0, 0.85), line * 0.6);
          float a = (alpha * (0.45 + 0.55 * rim) + line * 0.35 * rim) * (0.9 + 0.1 * pulse);
          gl_FragColor = vec4(col, a);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    this.edgeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(1.0, 0.55, 0.12, THREE.SRGBColorSpace), transparent: true, opacity: 0.85, side: THREE.DoubleSide, fog: false, depthWrite: false });
    // templates (one triangle far below) so both programs compile with the scene
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -5000, 0, 1, -5000, 0, 0, -5000, 1]), 3));
    tg.setAttribute('rim', new THREE.BufferAttribute(new Float32Array(3), 1));
    const t1 = new THREE.Mesh(tg, this.fillMat), t2 = new THREE.Mesh(tg, this.edgeMat);
    t1.frustumCulled = t2.frustumCulled = false;
    this.root.add(t1, t2);
    nav.onBaked((tx, tz) => this.dirty.add(`${tx},${tz}`));
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyV' && !e.repeat && !(e.target instanceof HTMLInputElement)) this.toggle();
    });
  }

  toggle(): boolean {
    this.setOn(!this.on);
    return this.on;
  }

  setOn(v: boolean): void {
    this.on = v;
    if (v) {
      this.reachVer = -1;
      this.reachT = 0;
      for (const k of this.nav.tiles.keys()) this.dirty.add(k);
    }
    for (const t of this.tiles.values()) {
      t.fill.visible = v;
      if (t.edge) t.edge.visible = v;
    }
    this.events.emit('walkview:changed', { on: v });
    this.events.emit('hud:message', { text: `Walkability view ${v ? 'on' : 'off'} (V)`, seconds: 2 });
  }

  update(time: number): void {
    this.pulse.value = 0.5 + 0.5 * Math.sin(time * 3);
    if (!this.on) return;
    const t0 = performance.now();
    // what the pilgrims can reach: again when the navmesh changed (at most once a second)
    if (this.nav.version !== this.reachVer && time - this.reachT > 1) {
      this.reachT = time;
      this.reachVer = this.nav.version;
      const pts = this.sources();
      const r = pts.length ? this.nav.reachable(pts) : null;
      if (r && r.size && !sameSet(r, this.reach)) {
        this.reach = r;
        for (const k of this.nav.tiles.keys()) this.dirty.add(k);
      }
    }
    if (!this.dirty.size) return;
    // a few tiles per frame
    let n = 0;
    for (const k of this.dirty) {
      this.dirty.delete(k);
      this.rebuild(k);
      if (++n >= 3) break;
    }
    this.lastRebuildMs = performance.now() - t0;
  }

  private rebuild(k: string): void {
    const tile = this.nav.tiles.get(k);
    const old = this.tiles.get(k);
    if (old) {
      this.root.remove(old.fill);
      old.fill.geometry.dispose();
      if (old.edge) {
        this.root.remove(old.edge);
        old.edge.geometry.dispose();
      }
      this.tiles.delete(k);
    }
    const d = tile?.debug;
    if (!d || !d.fill.length) return;
    // keep the triangles of usable polygons (inside the box, reachable from the group)
    const inBox = tile!.inBox, base = this.nav.tileBase(k), reach = this.reach;
    const keep = (p: number): boolean => (!inBox || inBox[p] !== 0) && (!reach || !base || reach.has(base + p));
    const nt = d.poly.length;
    let kt = 0;
    for (let t = 0; t < nt; t++) if (keep(d.poly[t])) kt++;
    if (!kt) return;
    const fill = new Float32Array(kt * 9), rim = new Float32Array(kt * 3);
    let o = 0;
    for (let t = 0; t < nt; t++) {
      if (!keep(d.poly[t])) continue;
      for (let v = 0; v < 3; v++) {
        fill[o * 9 + v * 3] = d.fill[t * 9 + v * 3];
        fill[o * 9 + v * 3 + 1] = d.fill[t * 9 + v * 3 + 1] + LIFT;
        fill[o * 9 + v * 3 + 2] = d.fill[t * 9 + v * 3 + 2];
        rim[o * 3 + v] = d.rim[t * 3 + v];
      }
      o++;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(fill, 3));
    g.setAttribute('rim', new THREE.BufferAttribute(rim, 1));
    const fm = new THREE.Mesh(g, this.fillMat);
    fm.renderOrder = 3;
    this.root.add(fm);
    let em: THREE.Mesh | null = null;
    const ne0 = d.edges.length / 6;
    let ne = 0;
    for (let e = 0; e < ne0; e++) if (keep(d.edgePoly[e])) ne++;
    if (ne) {
      // short upright ribbons so they read from any angle
      const ev = new Float32Array(ne * 18);
      let w = 0;
      for (let e = 0; e < ne0; e++) {
        if (!keep(d.edgePoly[e])) continue;
        const o2 = e * 6;
        const px = d.edges[o2], py = d.edges[o2 + 1] + LIFT, pz = d.edges[o2 + 2];
        const qx = d.edges[o2 + 3], qy = d.edges[o2 + 4] + LIFT, qz = d.edges[o2 + 5];
        ev.set([px, py, pz, qx, qy, qz, qx, qy + 0.22, qz, px, py, pz, qx, qy + 0.22, qz, px, py + 0.22, pz], w++ * 18);
      }
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.BufferAttribute(ev, 3));
      em = new THREE.Mesh(eg, this.edgeMat);
      em.renderOrder = 4;
      this.root.add(em);
    }
    this.tiles.set(k, { fill: fm, edge: em, ver: 0 });
  }
}


function sameSet(a: Set<number>, b: Set<number> | null): boolean {
  if (!b || a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}
