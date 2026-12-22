// Rescue the quieted (extras/rescue.gd): when a pilgrim is lost, their lantern lingers as a faint ghost light
// for 60 s where they fell. Raise the ground under it (a metre above where it was, and a metre clear of the
// Hush), or let the Hush fall a metre below a pilgrim it took, and they come back: same name, role and look.
import * as THREE from 'three';
import type { Game } from '../core/Game';
import type { Label, WorldLabels } from './Labels';
import type { LightPool } from './LightPool';
import type { Pilgrim, PilgrimIdentity } from './Pilgrim';
import type { Glows } from './PilgrimRenderer';
import type { Pilgrims } from './Pilgrims';

const WINDOW = 60;
const CHECK = 0.5;

interface Ghost {
  id: PilgrimIdentity;
  pos: THREE.Vector3;
  ground0: number;
  byHush: boolean;
  t: number;
  check: number;
  mesh: THREE.Mesh;
  label: Label;
  lightPos: THREE.Vector3;
  color: THREE.Color;
  fade: number; // >= 0 while fading out
}

export class Rescue {
  readonly root = new THREE.Group();
  ghosts: Ghost[] = [];
  private geo = new THREE.SphereGeometry(0.11, 10, 8);
  private matTpl: THREE.MeshBasicMaterial;
  private time = 0;
  rescued = 0;

  constructor(private game: Game, private mgr: Pilgrims, private labels: WorldLabels) {
    this.matTpl = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false });
    const tpl = new THREE.Mesh(this.geo, this.matTpl);
    tpl.position.set(0, -5000, 0);
    this.root.add(tpl);
  }

  onLost(p: Pilgrim): void {
    if (this.mgr.gameOver || p.stray) return;
    const pos = p.position.clone();
    const w = this.game.world;
    let ground = w.isEditable(pos.x, pos.z) ? w.surfaceY(pos.x, pos.z, pos.y + 3) : NaN;
    if (!(ground === ground)) ground = pos.y;
    const hushY = this.mgr.hushLevel;
    const lc = new THREE.Color().setRGB(p.lantern[0], p.lantern[1], p.lantern[2], THREE.SRGBColorSpace);
    const mat = this.matTpl.clone();
    mat.color.setRGB(0.7, 0.85, 1.0, THREE.SRGBColorSpace).lerp(lc, 0.3);
    const mesh = new THREE.Mesh(this.geo, mat);
    mesh.position.copy(pos).y += 1.2;
    this.root.add(mesh);
    const label = this.labels.add('pl-ghost');
    label.visible = true;
    this.ghosts.push({
      id: p.identity(), pos, ground0: ground, byHush: pos.y - hushY < 1.5, t: WINDOW, check: 1.0, mesh, label,
      lightPos: new THREE.Vector3(), color: new THREE.Color().setRGB(0.65, 0.8, 1.0, THREE.SRGBColorSpace).lerp(lc, 0.25), fade: -1,
    });
    this.mgr.tip('rescue', "A quieted pilgrim's lantern lingers for a minute. Raise the ground under the ghost light (above the Hush), and they may come back.");
    console.info(`GHOST ${p.name} at ${pos.x.toFixed(1)},${pos.y.toFixed(1)},${pos.z.toFixed(1)} (byHush=${pos.y - hushY < 1.5})`);
  }

  /** per frame (real time for visuals, game time for the window) */
  update(dt: number, gameDt: number, lights: LightPool, glows: Glows): void {
    this.time += dt;
    const hushY = this.mgr.hushLevel;
    for (const g of [...this.ghosts]) {
      if (g.fade >= 0) {
        g.fade += dt;
        g.mesh.scale.setScalar(Math.max(0.01, 1 - g.fade / 1.5));
        if (g.fade >= 1.5) {
          this.root.remove(g.mesh);
          (g.mesh.material as THREE.Material).dispose();
          this.ghosts.splice(this.ghosts.indexOf(g), 1);
        }
        continue;
      }
      g.t -= gameDt;
      if (g.t <= 0 || this.mgr.gameOver) {
        this.fadeOut(g);
        continue;
      }
      // bob, and stay just above the Hush so the player can see it
      const baseY = Math.max(g.pos.y + 1.2, hushY + 0.6);
      g.mesh.position.set(g.pos.x, baseY + Math.sin(this.time * 1.8 + g.pos.x) * 0.18, g.pos.z);
      g.label.pos.copy(g.mesh.position).y += 0.55;
      g.label.text = `${g.id.name}  ${Math.ceil(g.t)}`;
      const fade = Math.min(1, Math.max(0.25, g.t / 10));
      const e = (0.7 + 0.25 * Math.sin(this.time * 4)) * fade;
      g.lightPos.copy(g.mesh.position);
      lights.add({ position: g.lightPos, color: g.color, energy: 0.9 * e, range: 5, priority: 0.2 });
      glows.add(g.lightPos, g.color.clone().multiplyScalar(0.35 * e), 0.8);
      g.check -= gameDt;
      if (g.check > 0) continue;
      g.check = CHECK;
      const w = this.game.world;
      if (!w.isEditable(g.pos.x, g.pos.z)) continue;
      const ground = w.surfaceY(g.pos.x, g.pos.z, Math.max(g.pos.y, hushY) + 40);
      const raised = ground >= g.ground0 + 1.0 && ground >= hushY + 1.0;
      const receded = g.byHush && hushY <= g.pos.y - 1.0 && ground >= hushY + 1.0;
      if (raised || receded) this.bringBack(g, new THREE.Vector3(g.pos.x, ground + 0.35, g.pos.z));
    }
  }

  private fadeOut(g: Ghost): void {
    g.fade = 0;
    this.labels.remove(g.label);
  }

  private bringBack(g: Ghost, at: THREE.Vector3): void {
    this.ghosts.splice(this.ghosts.indexOf(g), 1);
    this.root.remove(g.mesh);
    (g.mesh.material as THREE.Material).dispose();
    this.labels.remove(g.label);
    const p = this.mgr.spawn(at, g.id);
    this.mgr.unbury(at, 1.5);
    if (this.mgr.goal && this.mgr.started) this.mgr.guides.retarget();
    this.mgr.fx?.burst(at.clone().setY(at.y + 1), 0.25);
    this.game.events.emit('sfx', { name: 'bell', db: -3, pitch: 1.25 });
    this.game.events.emit('hud:message', { text: `${p.name} returns from the Hush!`, seconds: 4 });
    this.mgr.state?.lost !== undefined && this.mgr.state.lost > 0 && this.mgr.state.lost--; // main.gd pilgrims_lost - 1
    this.game.events.emit('pilgrim:rescued', { p });
    this.mgr.barks.say(p, 'return', true);
    this.rescued++;
    console.info(`RESCUED ${p.name} role=${p.role}`);
  }
}
