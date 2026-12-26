// dangers.gd: the mountain fights back.
//  - Hush surges: a warning, then the Hush swells several metres fast and sinks back partway.
//  - Blizzards (Pale Steps and up): thick fog, sideways snow; pilgrims slow down (speedFactor) and Echo
//    returns at half speed (echoFactor).
//  - Wind gusts in strong blizzards shove pilgrims downwind unless rock shelters them.
//  - Lightning (Silent Crown and up, in storms) strikes the highest ground near the group.
//  - Cracked ledges on the route collapse under the group's weight; Raise shores them up.
//  - Avalanches: timed random events from the Pale Steps up. NEVER caused by the player's edits.
import * as THREE from 'three';
import type { Game, System } from '../core/Game';
import { GodotRandom } from '../core/GodotRandom';
import { Emitter } from './Fx';
import { navOf, pilgrimsOf, type PilgrimLike } from './adapters';
import { crackTexture, drapedGrid, scorchTexture } from './props';
import type { Systems } from './index';

const WIND_DIR = new THREE.Vector3(0.95, 0, 0.31).normalize();
const GUST_SPEED = 3.0;
const srgb = (r: number, g: number, b: number): THREE.Color => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

interface Ledge { pos: THREE.Vector3; t: number; warned: boolean; mesh: THREE.Mesh; dust: Emitter; shrink: number }
interface Scorch { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; t: number; pos: THREE.Vector3 }

export class Dangers implements System {
  readonly rng = new GodotRandom(5150);
  /** 0..1 current blizzard strength (eased) */
  storm = 0;
  stormTarget = 0;
  stormT = 0;
  nextStorm = 120;
  nextSurge = 75;
  surgeWarn = -1;
  nextAvalanche = 70;
  avalancheWarn = -1;
  nextGust = 8;
  gustT = 0;
  gusts = 0;
  nextBolt = 12;
  strikes = 0;
  readonly ledges: Ledge[] = [];
  private gustWarned = false;
  private scorches: Scorch[] = [];
  private bolts: { mesh: THREE.Mesh; t: number }[] = [];
  private ambientBase = -1;
  private ambientFlash = 0;
  readonly crackMat: THREE.MeshBasicMaterial;
  readonly boltMat: THREE.MeshBasicMaterial;
  private tmp = new THREE.Vector3();

  constructor(private game: Game, private sys: Systems) {
    this.crackMat = new THREE.MeshBasicMaterial({
      map: crackTexture(), color: srgb(0.12, 0.1, 0.09), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.boltMat = new THREE.MeshBasicMaterial({ color: srgb(0.9, 0.95, 1.0), side: THREE.DoubleSide, fog: false, toneMapped: false });
  }

  private get run() {
    return this.sys.run;
  }

  /** Pilgrims walk slower in a blizzard (pilgrim.gd multiplies its speed by this). */
  speedFactor(): number {
    return 1 - this.run.diff(0.15, 0.3, 0.4) * this.storm;
  }

  echoFactor(): number {
    return 1 - 0.5 * this.storm;
  }

  /** fog density multiplier (dangers.gd _apply_storm_look) */
  fogFactor(): number {
    return 1 + 3.5 * this.storm;
  }

  fixedUpdate(dt: number): void {
    this.updateScorches(dt);
    this.updateBolts(dt);
    for (const l of this.ledges) l.dust.update(dt, l.pos);
    const run = this.run;
    if (!run.started || run.gameOver) return;
    this.updateSurges(dt);
    this.updateStorm(dt);
    this.updateLedges(dt);
    this.updateAvalanches(dt);
    this.updateGusts(dt);
    this.pushGust(dt);
    this.updateLightning(dt);
  }

  update(dt: number): void {
    // lightning lights up the whole sky for a moment (Godot tweens ambient_light_energy)
    const amb = this.game.renderer.ambient;
    if (this.ambientBase < 0) this.ambientBase = amb.intensity;
    if (this.ambientFlash > 0) {
      this.ambientFlash = Math.max(0, this.ambientFlash - dt / 0.25);
      amb.intensity = this.ambientBase * (1 + 2.5 * this.ambientFlash);
    } else amb.intensity = this.ambientBase;
    this.sys.weather.setStorm(this.storm);
  }

  // ------------------------------------------------------------------------------- avalanches
  /** From the Pale Steps up, now and then the snowpack lets go above the group: a warning rumble,
   *  then boulders roll down from uphill. (Never caused by the player's edits.) */
  private updateAvalanches(dt: number): void {
    const run = this.run;
    if (run.region < 1) return;
    if (this.avalancheWarn >= 0) {
      this.avalancheWarn -= dt;
      if (this.avalancheWarn < 0) {
        const c = run.centroid();
        const uphill = new THREE.Vector3(c.x + this.rng.randfRange(-8, 8), c.y, c.z - this.rng.randfRange(14, 22)); // the range climbs toward -Z
        this.sys.boulders.avalanche(uphill, Math.round((3 + run.region) * run.diff(0.6, 1.0, 1.3)));
        run.msg('Stones are falling!', 3);
      }
      return;
    }
    this.nextAvalanche -= dt;
    if (this.nextAvalanche <= 0) {
      this.nextAvalanche = this.rng.randfRange(60, 100) * run.diff(1.5, 1.0, 0.75);
      this.avalancheWarn = 4;
      run.sfx('rumble', 0, 0.5);
      run.msg('The mountain groans above...', 3.5);
    }
  }

  // ------------------------------------------------------------------------------- surges
  private updateSurges(dt: number): void {
    const run = this.run;
    if (run.beaconsLit < 1) return;
    if (this.surgeWarn >= 0) {
      this.surgeWarn -= dt;
      if (this.surgeWarn < 0) {
        const h = (6 + 1.5 * run.beaconsLit) * run.diff(0.6, 1.0, 1.3);
        this.sys.hush.surge(h, 7);
        run.sfx('quiet', -2, 0.5);
        run.msg('The Hush surges!', 3);
        this.game.events.emit('hush:surge', { height: h });
      }
      return;
    }
    this.nextSurge -= dt;
    if (this.nextSurge <= 0) {
      this.nextSurge = this.rng.randfRange(80, 120) * Math.max(0.55, 1 - 0.06 * run.beaconsLit);
      this.surgeWarn = 7;
      run.msg('The Hush gathers itself below...', 4.5);
      run.tip('surge', 'A Hush surge is coming: in a few seconds the fog will swell several metres, then sink back partway. Get the pilgrims to higher ground, or Raise the ground under them.');
    }
  }

  // ------------------------------------------------------------------------------- blizzards
  private updateStorm(dt: number): void {
    const run = this.run;
    if (run.region >= 1) {
      if (this.stormT > 0) {
        this.stormT -= dt;
        if (this.stormT <= 0) {
          this.stormTarget = 0;
          run.msg('The storm passes.', 3);
        }
      } else {
        this.nextStorm -= dt;
        if (this.nextStorm <= 0) {
          this.nextStorm = this.rng.randfRange(100, 160);
          this.stormT = this.rng.randfRange(30, 45);
          this.stormTarget = 1;
          run.msg('A blizzard rolls down from the peaks.', 4);
          run.tip('storm', 'Blizzard: the pilgrims walk slower and Echo returns at half speed until it passes. Shelter them in a tunnel or keep them moving on easy ground.');
        }
      }
    }
    const step = dt / 6;
    this.storm = this.storm < this.stormTarget ? Math.min(this.stormTarget, this.storm + step) : Math.max(this.stormTarget, this.storm - step);
  }

  // ------------------------------------------------------------------------------- ledges
  /** a few weak spots along the group's route to the new beacon */
  scatterLedges(from: THREE.Vector3, to: THREE.Vector3): void {
    const n0 = this.run.list.length;
    if (n0 < 2) return; // not on the first, gentle leg
    const n = Math.min(1 + Math.floor(n0 / 3), 3);
    const path = navOf(this.game)?.findPath?.(from, to) ?? [];
    for (let i = 0; i < n; i++) {
      let p: THREE.Vector3;
      if (path.length > 4) p = path[this.rng.randiRange(Math.floor(path.length / 4), Math.floor((path.length * 3) / 4))].clone();
      else {
        p = from.clone().lerp(to, this.rng.randfRange(0.3, 0.7));
        p.y = this.game.world.groundHeight(p.x, p.z);
      }
      this.makeLedge(p);
    }
  }

  makeLedge(p: THREE.Vector3): void {
    const w = this.game.world;
    p.y = w.surfaceY(p.x, p.z, p.y + 6);
    const mesh = new THREE.Mesh(drapedGrid(w, p.x, p.z, 5, 9, 0.05, p.y + 6), this.crackMat);
    mesh.position.set(p.x, 0, p.z);
    mesh.renderOrder = 2;
    this.game.renderer.scene.add(mesh);
    const dust = new Emitter(this.sys.fx, 13, {
      radius: 1.8, spread: 60, speed: [0.2, 0.6], life: [1.4, 1.8], gravity: -0.6, size: [0.16, 0.1],
      c0: srgb(0.55, 0.5, 0.45), a0: 0.5, a1: 0, additive: false,
    });
    this.ledges.push({ pos: p.clone(), t: 0, warned: false, mesh, dust, shrink: -1 });
  }

  private updateLedges(dt: number): void {
    const run = this.run;
    const ps = pilgrimsOf(this.game)?.alive() ?? [];
    for (const l of [...this.ledges]) {
      if (l.shrink >= 0) continue;
      let weight = 0; // how many pilgrims are standing on it
      // on it, not on a bridge or stairs passing over it
      for (const p of ps) if (Math.hypot(p.position.x - l.pos.x, p.position.z - l.pos.z) < 2.6 && Math.abs(p.position.y - l.pos.y) < 2.5) weight++;
      if (weight > 0) {
        l.t += dt * weight;
        if (l.t > 2 && !l.warned) {
          l.warned = true;
          run.msg('The ledge is cracking!', 2);
          run.sfx('rumble', -6, 1.4);
          run.tip('ledge', 'Cracked ledges collapse if pilgrims linger on them. Raise the ground on a cracked spot before they reach it to shore it up.');
        }
        if (l.t > 5 * run.diff(1.6, 1.0, 0.8)) this.collapse(l);
      } else l.t = Math.max(0, l.t - dt * 0.5);
    }
  }

  private collapse(l: Ledge): void {
    this.removeLedge(l);
    const p = l.pos;
    this.sys.systemEdit = true;
    this.game.world.editor.sphere({ x: p.x, y: p.y - 1.6, z: p.z }, 3.2, 'remove');
    this.sys.systemEdit = false;
    this.run.sfx('rumble', 0, 0.7);
    this.sys.fx.burst('hit', p, 0.15);
    this.run.msg('The ledge gives way!', 3);
    this.run.unbury(p, 4);
    this.sys.boulders.onEdit(p, 4);
  }

  private removeLedge(l: Ledge): void {
    const i = this.ledges.indexOf(l);
    if (i >= 0) this.ledges.splice(i, 1);
    l.mesh.removeFromParent();
    l.mesh.geometry.dispose();
  }

  /** The player built stairs or a bridge over a weak spot (one tread's edit box): it's shored up too, or the
   *  collapse would take the new steps with it, out of sight under them. */
  onBuilt(b: { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }): void {
    for (const l of this.ledges)
      if (l.shrink < 0 && l.pos.x > b.x0 - 1 && l.pos.x < b.x1 + 1 && l.pos.z > b.z0 - 1 && l.pos.z < b.z1 + 1 && l.pos.y > b.y0 - 2 && l.pos.y < b.y1 + 2)
        this.shoreUp(l);
  }

  /** The player raised ground near a weak spot: it's shored up and safe. */
  onRaise(center: THREE.Vector3, radius: number): void {
    for (const l of this.ledges) if (l.shrink < 0 && l.pos.distanceTo(center) < radius + 2) this.shoreUp(l);
  }

  private shoreUp(l: Ledge): void {
    l.shrink = 0;
    l.dust.on = false;
    this.run.msg('Ledge shored up.', 2);
    this.run.clock.tween(0.6, (k) => l.mesh.scale.setScalar(Math.max(0.01, 1 - k)), undefined, () => this.removeLedge(l));
  }

  // ------------------------------------------------------------------------------- gusts
  private updateGusts(dt: number): void {
    if (this.storm <= 0.6) {
      this.gustT = 0;
      return;
    }
    this.nextGust -= dt;
    if (this.nextGust <= 0) {
      this.nextGust = this.rng.randfRange(6, 12) * this.run.diff(1.4, 1.0, 0.8);
      this.gustT = 0.9;
      this.gusts++;
      this.run.sfx('grind', -10, 0.45);
      if (!this.gustWarned) {
        this.gustWarned = true;
        this.run.msg('Gusts! Raise a wall on the windward side to shelter them.', 4);
      }
    }
  }

  private pushGust(dt: number): void {
    if (this.gustT <= 0) return;
    this.gustT -= dt;
    const k = THREE.MathUtils.clamp(dt * 8, 0, 1) * GUST_SPEED * this.run.diff(0.7, 1.0, 1.2) * this.storm;
    if (this.run.halted) return;
    for (const p of pilgrimsOf(this.game)?.alive() ?? []) if (p.velocity && !this.sheltered(p)) p.velocity.addScaledVector(WIND_DIR, k);
  }

  /** solid rock within 2 m on the windward side, at chest height */
  sheltered(p: PilgrimLike): boolean {
    const from = this.tmp.copy(p.position).setY(p.position.y + 1.1);
    const to = from.clone().addScaledVector(WIND_DIR, -2);
    return this.game.world.sweep(from, to, 0) < 1.99;
  }

  // ------------------------------------------------------------------------------- lightning
  private updateLightning(dt: number): void {
    const run = this.run;
    if (run.region < 2 || this.storm <= 0.6) return;
    this.nextBolt -= dt;
    if (this.nextBolt > 0) return;
    this.nextBolt = this.rng.randfRange(15, 30) * run.diff(1.6, 1.0, 0.7);
    const c = run.centroid().clone();
    const w = this.game.world;
    const best = new THREE.Vector3(c.x, -Infinity, c.z);
    for (let i = 0; i < 28; i++) {
      const a = this.rng.randf() * Math.PI * 2;
      const r = Math.sqrt(this.rng.randf()) * 25;
      const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
      const y = w.surfaceY(x, z);
      if (y > best.y) best.set(x, y, z);
    }
    // the group itself counts as ground too: a pilgrim standing on the top is the top
    for (const p of pilgrimsOf(this.game)?.alive() ?? [])
      if (p.position.distanceTo(c) < 25 && p.position.y + 0.5 > best.y) best.copy(p.position);
    this.strike(best);
  }

  strike(at: THREE.Vector3): void {
    this.strikes++;
    const run = this.run;
    run.tip('lightning', 'Lightning strikes the highest ground near the group: don\'t let them camp on summits.');
    this.boltVisual(at);
    this.scorch(at);
    this.ambientFlash = 1;
    this.sys.fx.lights.flash(at.clone().setY(at.y + 3), new THREE.Color(0.8, 0.88, 1.0), 14 * 20, 35, 0.15, 0.2);
    this.sys.fx.burst('sparks', at, 0.5);
    run.clock.after(0.5, () => run.sfx('rumble', 2, 0.45));
    let hit = 0;
    for (const p of pilgrimsOf(this.game)?.alive() ?? []) {
      if (Math.hypot(p.position.x - at.x, p.position.z - at.z) < 3) {
        p.struck?.(new THREE.Vector3(0, 6, 0));
        hit++;
      }
    }
    if (hit > 0) run.msg(`Lightning! ${hit} pilgrim${hit === 1 ? '' : 's'} thrown down.`, 3);
    this.game.events.emit('lightning', { x: at.x, y: at.y, z: at.z, hit });
  }

  private boltVisual(at: THREE.Vector3): void {
    const pos: number[] = [];
    let p = at.clone().add(new THREE.Vector3(this.rng.randfRange(-6, 6), 60, this.rng.randfRange(-6, 6)));
    const segs = 14;
    for (let i = 0; i < segs; i++) {
      const t = (i + 1) / segs;
      const q = p.clone().lerp(at, 1 / (segs - i));
      if (i < segs - 1) q.add(new THREE.Vector3(this.rng.randfRange(-1.6, 1.6), 0, this.rng.randfRange(-1.6, 1.6)));
      const w = 0.25 * (1.2 - t * 0.6);
      for (const ax of [[w, 0, 0], [0, 0, w]]) {
        const a = new THREE.Vector3(...(ax as [number, number, number]));
        for (const v of [p.clone().sub(a), p.clone().add(a), q.clone().add(a), p.clone().sub(a), q.clone().add(a), q.clone().sub(a)]) pos.push(v.x, v.y, v.z);
      }
      p = q;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const m = new THREE.Mesh(g, this.boltMat);
    m.frustumCulled = false;
    this.game.renderer.scene.add(m);
    this.bolts.push({ mesh: m, t: 0 });
  }

  private updateBolts(dt: number): void {
    for (const b of [...this.bolts]) {
      b.t += dt;
      if (b.t > 0.35) {
        b.mesh.removeFromParent();
        b.mesh.geometry.dispose();
        this.bolts.splice(this.bolts.indexOf(b), 1);
      }
    }
  }

  /** a glowing scar: bright orange-white at first, cooling to a dark burn over 40 s */
  private scorch(at: THREE.Vector3): void {
    const w = this.game.world;
    const mat = new THREE.MeshBasicMaterial({
      map: scorchTexture(), color: new THREE.Color(4, 2.2, 1.1), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(drapedGrid(w, at.x, at.z, 3.5, 7, 0.05, at.y + 3), mat);
    mesh.position.set(at.x, 0, at.z);
    mesh.renderOrder = 2;
    this.game.renderer.scene.add(mesh);
    this.scorches.push({ mesh, mat, t: 0, pos: at.clone() });
  }

  private hot = new THREE.Color(4, 2.2, 1.1);
  private cold = srgb(0.25, 0.18, 0.15);
  private ember = new THREE.Color(1, 0.5, 0.2);

  private updateScorches(dt: number): void {
    const hot = this.hot, cold = this.cold;
    for (const s of this.scorches) {
      s.t += dt;
      const k = Math.min(1, s.t / 40);
      s.mat.color.copy(hot).lerp(cold, Math.pow(k, 0.35));
      if (k < 1) this.sys.fx.lights.request(this.tmp.copy(s.pos).setY(s.pos.y + 0.5), this.ember, 1.6 * 20 * (1 - k), 4);
    }
    // keep the newest few scars
    while (this.scorches.length > 6) {
      const s = this.scorches.shift()!;
      s.mesh.removeFromParent();
      s.mesh.geometry.dispose();
      s.mat.dispose();
    }
  }

  dispose(): void {
    for (const l of [...this.ledges]) this.removeLedge(l);
  }
}
