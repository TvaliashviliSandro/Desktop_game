// extras/shrines.gd (T2-01 Echo shrines): when a new beacon appears, 1-2 glowing standing stones rise
// 8-20 m off the straight line from the group to the beacon. A living pilgrim within 2.5 m wakes one:
// +40 Echo, a high bell, and the stone goes dark. Guide lanterns can route pilgrims past them.
import * as THREE from 'three';
import type { Game, System } from '../core/Game';
import { GodotRandom } from '../core/GodotRandom';
import { groupOf } from './adapters';
import type { Beacon } from './Beacon';
import type { Systems } from './index';

const REWARD = 40;
const TOUCH = 2.5;
const srgb = (r: number, g: number, b: number): THREE.Color => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

interface Shrine { obj: THREE.Mesh; mat: THREE.MeshStandardMaterial; phase: number; settled: boolean; awake: boolean; fade: number }

export class Shrines implements System {
  readonly rng = new GodotRandom(4242);
  readonly list: Shrine[] = [];
  private lastBeacon: Beacon | null = null;
  private t = 0;
  private geo: THREE.BufferGeometry;
  readonly material: THREE.MeshStandardMaterial;
  private tmp = new THREE.Vector3();
  private light = new THREE.Color(0.45, 0.75, 1.0);
  /** test hook: place the first shrine right by the group (shrines.gd --test-shrine) */
  forceNear = false;

  constructor(private game: Game, private sys: Systems) {
    this.geo = stoneGeometry();
    this.material = makeMat();
  }

  fixedUpdate(dt: number): void {
    const run = this.sys.run;
    if (!run.started) return;
    this.t += dt;
    if (run.current !== this.lastBeacon && run.current) {
      this.lastBeacon = run.current;
      this.placeFor(run.current.position);
    }
    const w = this.game.world;
    for (const s of [...this.list]) {
      const p = s.obj.position;
      if (!s.settled && w.isEditable(p.x, p.z)) {
        p.y = w.surfaceY(p.x, p.z, p.y + 6) - 0.15; // settle onto the live ground (player edits move it)
        s.settled = true;
      }
      if (s.awake) {
        s.fade += dt;
        const k = Math.min(1, s.fade / 1.5);
        s.mat.emissiveIntensity = 0.95 * (1 - k);
        s.mat.color.copy(srgb(0.28, 0.32, 0.38)).lerp(srgb(0.16, 0.16, 0.17), k);
        continue;
      }
      const k = 0.5 + 0.5 * Math.sin(this.t * 1.6 + s.phase);
      s.mat.emissiveIntensity = 0.35 + 0.6 * k;
      if (run.gameOver) continue;
      for (const pl of groupOf(this.game)) {
        if (pl.position.distanceTo(this.tmp.copy(p).setY(p.y + 0.6)) < TOUCH) {
          this.wake(s);
          break;
        }
      }
    }
  }

  update(): void {
    for (const s of this.list) {
      const p = this.tmp.copy(s.obj.position).setY(s.obj.position.y + 1.4);
      if (s.awake) {
        const e = s.fade < 0.15 ? 6 : 6 * Math.max(0, 1 - (s.fade - 0.15) / 1.5);
        if (e > 0) this.sys.fx.lights.request(p, this.light, e * 20, 9);
      } else {
        const k = 0.5 + 0.5 * Math.sin(this.t * 1.6 + s.phase);
        this.sys.fx.lights.request(p, this.light, (2 + 2 * k) * 20 * 0.5, 9);
      }
    }
  }

  private placeFor(beacon: THREE.Vector3): void {
    const w = this.game.world, rng = this.rng;
    const from = this.sys.run.centroid().clone();
    const line = new THREE.Vector3(beacon.x - from.x, 0, beacon.z - from.z);
    if (line.length() < 10) return;
    const dir = line.clone().normalize();
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const n = rng.randf() < 0.45 ? 1 : 2;
    for (let i = 0; i < n; i++) {
      let best: THREE.Vector3 | null = null, bestScore = Infinity;
      const sgn = (i === 0) === (rng.randf() < 0.5) ? 1 : -1;
      for (let tries = 0; tries < 10; tries++) {
        const t = rng.randfRange(0.25, 0.75);
        const off = rng.randfRange(8, 20) * sgn;
        const c = from.clone().addScaledVector(line, t).addScaledVector(side, off);
        const y = w.groundHeight(c.x, c.z);
        const slope = Math.abs(w.groundHeight(c.x + 1.5, c.z) - y) + Math.abs(w.groundHeight(c.x, c.z + 1.5) - y);
        const score = slope + Math.abs(y - THREE.MathUtils.lerp(from.y, beacon.y, t)) * 0.15; // not up a cliff
        if (score < bestScore) {
          bestScore = score;
          best = new THREE.Vector3(c.x, y, c.z);
        }
      }
      if (this.forceNear && i === 0) {
        best = from.clone().addScaledVector(dir, 6).addScaledVector(side, 3);
        best.y = w.groundHeight(best.x, best.z);
      }
      if (best) this.make(best);
    }
  }

  private make(p: THREE.Vector3): void {
    const mat = this.material.clone();
    const obj = new THREE.Mesh(this.geo, mat);
    obj.position.copy(p).setY(p.y - 0.15);
    obj.rotation.y = this.rng.randf() * Math.PI * 2;
    obj.castShadow = this.game.quality.shadows;
    obj.name = 'shrine';
    this.game.renderer.scene.add(obj);
    this.list.push({ obj, mat, phase: this.rng.randf() * Math.PI * 2, settled: false, awake: false, fade: 0 });
  }

  private wake(s: Shrine): void {
    s.awake = true;
    s.fade = 0;
    const run = this.sys.run;
    this.game.economy.add(REWARD);
    run.sfx('bell', -4, 1.8);
    run.msg('An Echo shrine sings: +40 Echo', 3);
    run.tip('shrine', 'Echo shrines glow off the path. Place a guide lantern by one to lead the pilgrims past it.');
    this.game.events.emit('shrine:woken', { reward: REWARD });
  }
}

function makeMat(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: srgb(0.28, 0.32, 0.38), roughness: 0.85, emissive: srgb(0.35, 0.7, 1.0), emissiveIntensity: 0.6, flatShading: true });
}

/** a rough, slightly leaning standing stone: a tapered 6-sided prism with jittered vertices */
function stoneGeometry(): THREE.BufferGeometry {
  const r = new GodotRandom(99);
  const sides = 6;
  const rings = [[0.0, 0.42], [0.7, 0.38], [1.3, 0.3], [1.75, 0.16], [1.9, 0.02]];
  const pts: THREE.Vector3[][] = rings.map(([h, rad]) => {
    const row: THREE.Vector3[] = [];
    for (let i = 0; i < sides; i++) {
      const a = (Math.PI * 2 * i) / sides;
      const rr = rad * r.randfRange(0.8, 1.15);
      row.push(new THREE.Vector3(Math.cos(a) * rr * 1.25 + h * 0.08, h, Math.sin(a) * rr * 0.8));
    }
    return row;
  });
  const pos: number[] = [];
  for (let j = 0; j < pts.length - 1; j++)
    for (let i = 0; i < sides; i++) {
      const a = pts[j][i], b = pts[j][(i + 1) % sides], c = pts[j + 1][(i + 1) % sides], d = pts[j + 1][i];
      for (const v of [a, c, b, a, d, c]) pos.push(v.x, v.y, v.z);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
