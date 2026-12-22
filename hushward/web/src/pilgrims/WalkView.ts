// Walkability view (extras/walk_view.gd, key V): shows where the pilgrims can walk. Green = the baked
// navmesh, with a world-space 1 m grid so it reads as an overlay; orange ribbon = its outer edge (a drop,
// a wall too steep to climb, or the edge of the baked area). Built per navmesh tile from the polygons the
// worker sends with each tile, rebuilt only when that tile is re-baked, and only while the view is on.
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

  constructor(private nav: NavBaker, private events: EventBus) {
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
    if (v) for (const k of this.nav.tiles.keys()) this.dirty.add(k);
    for (const t of this.tiles.values()) {
      t.fill.visible = v;
      if (t.edge) t.edge.visible = v;
    }
    this.events.emit('walkview:changed', { on: v });
    this.events.emit('hud:message', { text: `Walkability view ${v ? 'on' : 'off'} (V)`, seconds: 2 });
  }

  update(time: number): void {
    this.pulse.value = 0.5 + 0.5 * Math.sin(time * 3);
    if (!this.on || !this.dirty.size) return;
    const t0 = performance.now();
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
    const g = new THREE.BufferGeometry();
    const fill = d.fill.slice();
    for (let i = 1; i < fill.length; i += 3) fill[i] += LIFT;
    g.setAttribute('position', new THREE.BufferAttribute(fill, 3));
    g.setAttribute('rim', new THREE.BufferAttribute(Float32Array.from(d.rim), 1));
    const fm = new THREE.Mesh(g, this.fillMat);
    fm.renderOrder = 3;
    this.root.add(fm);
    let em: THREE.Mesh | null = null;
    const ne = d.edges.length / 6;
    if (ne) {
      // short upright ribbons so they read from any angle
      const ev = new Float32Array(ne * 18);
      for (let e = 0; e < ne; e++) {
        const o = e * 6;
        const px = d.edges[o], py = d.edges[o + 1] + LIFT, pz = d.edges[o + 2];
        const qx = d.edges[o + 3], qy = d.edges[o + 4] + LIFT, qz = d.edges[o + 5];
        ev.set([px, py, pz, qx, qy, qz, qx, qy + 0.22, qz, px, py, pz, qx, qy + 0.22, qz, px, py + 0.22, pz], e * 18);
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

