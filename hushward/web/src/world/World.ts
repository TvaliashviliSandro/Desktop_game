// World: the terrain facade gameplay code talks to (the web counterpart of WorldTerrain + VoxelTool).
//
//   world.update(focus, camera)          stream around the focus (call once per frame)
//   world.raycast(origin, dir, max)      cursor / tool picking (SDF march)
//   world.sdf(p) / isSolid(p)            field queries (live, edits included)
//   world.surfaceY(x, z)                 live ground height (edits included)
//   world.groundHeight(x, z)             generated ground height (WorldTerrain.generated_height)
//   world.editor.*                       sphere / path / smooth / flatten / stairs / bridge / tunnel, snapshots
//   world.events: 'edited'                {box} after every edit (navmesh, boulders… subscribe here)
import * as THREE from 'three';
import { ChunkStreamer, type StreamerConfig } from './ChunkStreamer';
import { EditPersistence } from './EditPersistence';
import { TerrainEditor, type EditBox, type Vec3 } from './TerrainEditor';
import { TerrainGenerator } from './generator';
import { VoxelStore } from './VoxelStore';
import { RISE_PER_METER } from './constants';
import type { GodotRandom } from '../core/GodotRandom';

export interface RayHit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
  /** false when the hit was on the coarse far terrain (no voxel data there: not editable) */
  editable: boolean;
}

export class World {
  readonly store = new VoxelStore();
  readonly editor: TerrainEditor;
  readonly generator: TerrainGenerator;
  readonly streamer: ChunkStreamer;
  readonly persistence: EditPersistence;
  /** edit listeners (box of voxels that changed) */
  private editListeners: ((box: EditBox) => void)[] = [];

  constructor(readonly seed: number, material: THREE.Material, cfg: StreamerConfig, saveId = 'run') {
    this.generator = new TerrainGenerator(seed);
    this.editor = new TerrainEditor(this.store);
    this.streamer = new ChunkStreamer(this.store, material, seed, cfg);
    this.persistence = new EditPersistence(this.store, `${saveId}:${seed}`);
    this.editor.onEdited = (box) => {
      this.streamer.markEdited(box);
      for (const l of this.editListeners) l(box);
    };
  }

  get object3d(): THREE.Object3D {
    return this.streamer.root;
  }

  onEdited(fn: (box: EditBox) => void): () => void {
    this.editListeners.push(fn);
    return () => (this.editListeners = this.editListeners.filter((f) => f !== fn));
  }

  /** Load saved edits (IndexedDB) and start auto-saving. Call before the first update(). */
  async loadEdits(): Promise<number> {
    const n = await this.persistence.load();
    this.persistence.autoSave();
    return n;
  }

  update(focus: THREE.Vector3, camera: THREE.Camera): void {
    this.streamer.update(focus, camera);
  }

  /** Live SDF (metres, < 0 inside rock). Uses voxel data where loaded, the generator elsewhere. */
  sdf(x: number, y: number, z: number): number {
    const v = this.store.sample(x, y, z);
    if (v === v) return v;
    const h = this.store.hmapHeight(x, z);
    return y - (h === h ? h : this.generator.height2d(x, z));
  }

  isSolid(p: Vec3): boolean {
    return this.sdf(p.x, p.y, p.z) < 0;
  }

  /** Is there level-0 voxel data (editable terrain) at x, z? */
  isEditable(x: number, z: number): boolean {
    return this.store.canEdit(x, z, x, z);
  }

  /** Ground height at (x, z) from the generator, ignoring edits (WorldTerrain.generated_height). */
  groundHeight(x: number, z: number): number {
    return this.generator.generatedHeight(x, z);
  }

  /** main.gd find_flat_site: the flattest of `samples` random spots within `radius` of center
   *  (slope over ±2-3 m, plus a small pull toward the center). Same rng calls as Godot. */
  findFlatSite(center: Vec3, radius: number, samples: number, rng: GodotRandom, minY = -Infinity): THREE.Vector3 {
    let best = new THREE.Vector3(center.x, this.groundHeight(center.x, center.z), center.z);
    let bestScore = Infinity;
    const offs = [[2, 0], [-2, 0], [0, 2], [0, -2], [3, 3], [-3, -3]];
    for (let i = 0; i < samples; i++) {
      const cx = center.x + rng.randfRange(-radius, radius);
      const cz = center.z + rng.randfRange(-radius, radius);
      const h = this.groundHeight(cx, cz);
      if (h < minY) continue;
      let slope = 0;
      for (const [ox, oz] of offs) slope = Math.max(slope, Math.abs(this.groundHeight(cx + ox, cz + oz) - h));
      const score = slope + Math.hypot(cx - center.x, cz - center.z) * 0.02;
      if (score < bestScore) {
        bestScore = score;
        best = new THREE.Vector3(cx, h, cz);
      }
    }
    return best;
  }

  /** Live surface height at (x, z) (edits included): the highest rock below `fromY`. */
  surfaceY(x: number, z: number, fromY = NaN): number {
    if (!this.store.canEdit(x, z, x, z)) return this.groundHeight(x, z);
    let y = fromY === fromY ? fromY : Math.max(this.generator.height2d(x, z), -z * RISE_PER_METER) + 80;
    let v = this.sdf(x, y, z);
    for (let i = 0; i < 1200 && v >= 0; i++) {
      const step = Math.max(0.25, v * 0.8);
      const ny = y - step;
      const nv = this.sdf(x, ny, z);
      if (nv < 0) {
        let lo = ny, hi = y;
        for (let k = 0; k < 10; k++) {
          const m = (lo + hi) * 0.5;
          if (this.sdf(x, m, z) < 0) lo = m;
          else hi = m;
        }
        return (lo + hi) * 0.5;
      }
      y = ny;
      v = nv;
    }
    return y;
  }

  /** Ray against the terrain (SDF march + bisection). Returns null if nothing within maxDist. */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist = 800): RayHit | null {
    const d = dir.clone().normalize();
    let t = 0;
    let v = this.sdf(origin.x, origin.y, origin.z);
    if (v < 0) return null; // starting inside rock
    for (let i = 0; i < 700 && t < maxDist; i++) {
      const step = Math.min(6, Math.max(0.2, v * 0.5));
      const nt = t + step;
      const nv = this.sdf(origin.x + d.x * nt, origin.y + d.y * nt, origin.z + d.z * nt);
      if (nv < 0) {
        let lo = t, hi = nt;
        for (let k = 0; k < 12; k++) {
          const m = (lo + hi) * 0.5;
          if (this.sdf(origin.x + d.x * m, origin.y + d.y * m, origin.z + d.z * m) < 0) hi = m;
          else lo = m;
        }
        const point = origin.clone().addScaledVector(d, (lo + hi) * 0.5);
        return { point, normal: this.normalAt(point), distance: (lo + hi) * 0.5, editable: this.isEditable(point.x, point.z) };
      }
      t = nt;
      v = nv;
    }
    return null;
  }

  /** Surface normal (SDF gradient) at p. */
  normalAt(p: THREE.Vector3, e = 0.5): THREE.Vector3 {
    const n = new THREE.Vector3(
      this.sdf(p.x + e, p.y, p.z) - this.sdf(p.x - e, p.y, p.z),
      this.sdf(p.x, p.y + e, p.z) - this.sdf(p.x, p.y - e, p.z),
      this.sdf(p.x, p.y, p.z + e) - this.sdf(p.x, p.y, p.z - e),
    );
    if (n.lengthSq() < 1e-10) return new THREE.Vector3(0, 1, 0);
    return n.normalize();
  }

  /** Distance along a segment before hitting rock within `radius` (camera spring arm). */
  sweep(from: THREE.Vector3, to: THREE.Vector3, radius: number): number {
    const d = to.clone().sub(from);
    const len = d.length();
    if (len < 1e-4) return 0;
    d.divideScalar(len);
    let t = 0;
    for (let i = 0; i < 200 && t < len; i++) {
      const v = this.sdf(from.x + d.x * t, from.y + d.y * t, from.z + d.z * t) - radius;
      if (v < 0) return Math.max(0, t);
      t += Math.max(0.15, v * 0.5);
    }
    return len;
  }

  dispose(): void {
    this.streamer.dispose();
  }
}
