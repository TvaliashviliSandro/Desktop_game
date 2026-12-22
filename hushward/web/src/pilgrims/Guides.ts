// Guide lanterns (guides.gd): the player places small lanterns (tool 6, the `lantern:place` event); the
// pilgrims walk through them in the order they were placed, then on to the beacon. A lantern goes out once
// the group reaches it. The planned route of the group is drawn on the ground as small glowing dots,
// refreshed every 0.4 s, so the player can always see where they are about to walk.
import * as THREE from 'three';
import type { Game } from '../core/Game';
import type { Label, WorldLabels } from './Labels';
import type { LightPool } from './LightPool';
import type { Glows } from './PilgrimRenderer';
import type { Pilgrims } from './Pilgrims';

export const COST = 5.0;
export const REACH = 3.5;
const MAX_LANTERNS = 8;
const MAX_DOTS = 220;

interface GuideLantern {
  pos: THREE.Vector3;
  group: THREE.Group;
  label: Label;
  /** >= 0 while going out (seconds) */
  snuff: number;
}

export class Guides {
  /** positions of the lanterns, in walking order (contract: game.guides.lanterns) */
  get lanterns(): THREE.Vector3[] {
    return this.list.map((l) => l.pos);
  }
  readonly root = new THREE.Group();
  private list: GuideLantern[] = [];
  private dying: GuideLantern[] = [];
  private dots: THREE.InstancedMesh;
  private routeT = 0;
  private postGeo = new THREE.CylinderGeometry(0.03, 0.05, 1.1, 8).translate(0, 0.55, 0);
  private glassGeo = new THREE.CylinderGeometry(0.09, 0.11, 0.22, 6).translate(0, 1.2, 0);
  private capGeo = new THREE.CylinderGeometry(0.02, 0.13, 0.08, 6).translate(0, 1.35, 0);
  private wood = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.28, 0.2, 0.13, THREE.SRGBColorSpace), roughness: 0.9 });
  private glass = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(1.0, 0.8, 0.45, THREE.SRGBColorSpace).multiplyScalar(1.4) });
  private iron = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.12, 0.11, 0.1, THREE.SRGBColorSpace), metalness: 0.5, roughness: 0.5 });
  private lightColor = new THREE.Color().setRGB(1.0, 0.72, 0.4, THREE.SRGBColorSpace);
  private glowColor = new THREE.Color().setRGB(1.0, 0.72, 0.4, THREE.SRGBColorSpace).multiplyScalar(0.45);
  private routePts: THREE.Vector3[] = [];
  private seg: THREE.Vector3[] = [];
  private m = new THREE.Matrix4();
  private c = new THREE.Color();
  private tmp = new THREE.Vector3();

  constructor(private game: Game, private mgr: Pilgrims, private labels: WorldLabels) {
    const dotGeo = new THREE.SphereGeometry(0.14, 8, 4).scale(1, 0.57, 1);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending });
    this.dots = new THREE.InstancedMesh(dotGeo, dotMat, MAX_DOTS);
    this.dots.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_DOTS * 3), 3);
    this.dots.frustumCulled = false;
    this.dots.count = 1;
    this.dots.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
    this.root.add(this.dots);
    // a template lantern far below the world: its materials compile with the scene
    const tpl = this.makeLantern();
    tpl.position.set(0, -5000, 0);
    this.root.add(tpl);
  }

  private makeLantern(): THREE.Group {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(this.postGeo, this.wood), new THREE.Mesh(this.glassGeo, this.glass), new THREE.Mesh(this.capGeo, this.iron));
    return g;
  }

  /** The point the group is walking to right now. */
  currentGoal(): THREE.Vector3 | null {
    return this.list.length ? this.list[0].pos : this.mgr.goal;
  }

  retarget(): void {
    const goal = this.mgr.goal;
    for (const p of this.mgr.all()) {
      if (!p.alive || p.stray) continue;
      if (this.list.length) p.setTarget(this.list[0].pos, false);
      else if (goal) p.setTarget(goal, true);
    }
  }

  /** index of the lantern within r of pos, or -1 (guides.gd lantern_near) */
  nearest(pos: THREE.Vector3, r: number): number {
    for (let i = 0; i < this.list.length; i++) if (this.list[i].pos.distanceTo(pos) < r) return i;
    return -1;
  }

  /** Tool 6 on the ground: remove a lantern within 2 m, else place one (spirit.gd). */
  toggleAt(pos: THREE.Vector3): void {
    const i = this.nearest(pos, 2.0);
    if (i >= 0) this.remove(i);
    else this.place(pos);
  }

  place(pos: THREE.Vector3): boolean {
    if (this.list.length >= MAX_LANTERNS || !this.mgr.spendEcho(COST)) return false;
    const g = this.makeLantern();
    g.position.copy(pos);
    this.root.add(g);
    const label = this.labels.add('pl-guide');
    label.pos.copy(pos).y += 1.85;
    label.visible = true;
    this.list.push({ pos: pos.clone(), group: g, label, snuff: -1 });
    this.game.events.emit('sfx', { name: 'bell', db: -16, pitch: 2.2 });
    if (this.list.length === 1) this.retarget();
    this.renumber();
    this.routeT = 0;
    return true;
  }

  remove(i: number): void {
    const l = this.list[i];
    if (!l) return;
    this.list.splice(i, 1);
    this.game.economy.refund(COST * 0.6); // most of it comes back
    this.snuff(l);
    this.renumber();
    if (i === 0) this.retarget();
    this.routeT = 0;
  }

  clear(): void {
    for (const l of this.list) this.snuff(l);
    this.list = [];
  }

  private renumber(): void {
    this.list.forEach((l, i) => (l.label.text = String(i + 1)));
  }

  private snuff(l: GuideLantern): void {
    l.snuff = 0;
    this.labels.remove(l.label);
    this.dying.push(l);
  }

  /** fixed step: the group reached the next lantern → it goes out and they head for the following one */
  fixedUpdate(): void {
    if (!this.list.length) return;
    const l = this.list[0];
    for (const p of this.mgr.all()) {
      if (!p.alive || p.stray) continue;
      if (Math.hypot(p.position.x - l.pos.x, p.position.z - l.pos.z) < REACH) {
        this.list.shift();
        this.mgr.fx?.burst(this.tmp.copy(l.pos).setY(l.pos.y + 0.6), 0.12);
        this.snuff(l);
        this.renumber();
        this.retarget();
        this.routeT = 0;
        break;
      }
    }
  }

  /** per frame: snuff animations, lights, route dots */
  update(dt: number, lights: LightPool, glows: Glows): void {
    for (const l of this.dying) {
      l.snuff += dt;
      const s = Math.max(0.01, 1 - l.snuff / 0.5);
      l.group.scale.setScalar(s);
    }
    this.dying = this.dying.filter((l) => {
      if (l.snuff < 0.5) return true;
      this.root.remove(l.group);
      return false;
    });
    for (const l of this.list) {
      const lp = this.tmp.copy(l.pos).setY(l.pos.y + 1.2);
      lights.add({ position: l.group.position.clone().setY(l.pos.y + 1.2), color: this.lightColor, energy: 1.4, range: 5, priority: 0.5 });
      glows.add(lp, this.glowColor, 0.9);
    }
    this.routeT -= dt;
    if (this.routeT <= 0) {
      this.routeT = 0.4;
      this.drawRoute();
    }
  }

  /** Dots along the route the group will take: navmesh path from the group to each guide lantern in turn
   *  and on to the beacon (or as far as the path reaches), resampled every 1.6 m. */
  private drawRoute(): void {
    const pts = this.routePts;
    pts.length = 0;
    const goal = this.mgr.goal;
    if (this.mgr.count() > 0 && goal && this.mgr.started) {
      let from = this.mgr.centroid().clone();
      const goals = [...this.list.map((l) => l.pos), goal];
      for (const g of goals) {
        const r = this.mgr.nav.findPath(from, g, this.seg, 3.0);
        if (this.seg.length < 2) break;
        for (const s of this.seg) pts.push(s.clone());
        from = this.seg[this.seg.length - 1].clone();
        if (!r.reachable) break; // the route ends short of this goal: that's where they'll get stuck
      }
    }
    let n = 0;
    let carry = -3.0; // start a few metres ahead of the group
    for (let i = 1; i < pts.length && n < MAX_DOTS; i++) {
      const a = pts[i - 1], b = pts[i];
      const seg = a.distanceTo(b);
      let d = 1.6 - carry;
      while (d < seg && n < MAX_DOTS) {
        this.tmp.lerpVectors(a, b, d / seg);
        this.m.makeTranslation(this.tmp.x, this.tmp.y - 0.15, this.tmp.z);
        this.dots.setMatrixAt(n++, this.m);
        d += 1.6;
      }
      carry = seg - (d - 1.6);
    }
    for (let i = 0; i < n; i++) {
      const fade = 1 - i / Math.max(1, n);
      this.c.setRGB(1.0, 0.75, 0.45, THREE.SRGBColorSpace).multiplyScalar(0.25 + 0.6 * fade);
      this.dots.setColorAt(i, this.c);
    }
    if (n === 0) this.dots.setMatrixAt(0, this.m.makeScale(0, 0, 0));
    this.dots.count = Math.max(1, n);
    this.dots.instanceMatrix.needsUpdate = true;
    this.dots.instanceColor!.needsUpdate = true;
  }
}
