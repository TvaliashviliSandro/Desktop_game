// A fixed pool of real PointLights for every warm light in the world (pilgrim lanterns, guide lanterns,
// ghost lights; other systems can register theirs too). three.js recompiles every lit material when the
// NUMBER of lights changes, which would hitch exactly when a lantern appears or goes out, so the pool is
// created once (before the shaders are precompiled) and never changes size: each frame the strongest
// emitters closest to the camera focus get a real light; the rest are drawn as glow sprites only.
// Phone: 4 lights, high: 8.
import * as THREE from 'three';

export interface LightEmitter {
  position: THREE.Vector3;
  /** sRGB colour */
  color: THREE.Color;
  /** Godot light_energy */
  energy: number;
  /** Godot omni_range (m) */
  range: number;
  /** higher wins ties (lampbearer > pilgrim > guide > ghost) */
  priority: number;
}

/** Godot light_energy → three candela-ish intensity for these ranges (tuned by eye on screenshots). */
const ENERGY_TO_INTENSITY = 7.5;

/** section B's pool (game.fx.lights): intensity ≈ Godot energy × 20 */
export interface ExternalLights {
  request(p: THREE.Vector3, color: THREE.Color, intensity: number, distance: number): void;
}

export class LightPool {
  readonly lights: THREE.PointLight[] = [];
  private emitters: LightEmitter[] = [];
  private scored: { e: LightEmitter; s: number }[] = [];
  /** when set, every emitter goes to this shared pool and this one owns no lights */
  external: ExternalLights | null = null;

  /** `findExternal` runs once main.ts has installed every system (a microtask later, well before the shaders
   *  are precompiled): with a shared pool there, no lights of our own are created. */
  constructor(private scene: THREE.Scene, readonly size: number, findExternal: () => ExternalLights | null) {
    queueMicrotask(() => {
      this.external = findExternal();
      if (!this.external) this.create();
    });
  }

  private create(): void {
    const scene = this.scene;
    for (let i = 0; i < this.size; i++) {
      const l = new THREE.PointLight(0xffb070, 0, 9, 1.6);
      l.castShadow = false;
      l.position.set(0, -10000, 0);
      scene.add(l);
      this.lights.push(l);
    }
  }

  begin(): void {
    this.emitters.length = 0;
  }

  add(e: LightEmitter): void {
    this.emitters.push(e);
  }

  /** Give the real lights to the emitters that matter most near `focus`. */
  end(focus: THREE.Vector3): void {
    if (this.external) {
      for (const e of this.emitters) if (e.energy > 0.01) this.external.request(e.position, e.color, e.energy * 20, e.range);
      return;
    }
    const sc = this.scored;
    sc.length = 0;
    for (const e of this.emitters) {
      if (e.energy <= 0.01) continue;
      const d = e.position.distanceTo(focus);
      sc.push({ e, s: d - e.priority * 4 - e.range * 0.5 });
    }
    sc.sort((a, b) => a.s - b.s);
    for (let i = 0; i < this.lights.length; i++) {
      const l = this.lights[i];
      const it = sc[i];
      if (!it) {
        l.intensity = 0;
        continue;
      }
      l.position.copy(it.e.position);
      l.color.copy(it.e.color);
      l.distance = it.e.range * 1.6;
      l.intensity = it.e.energy * ENERGY_TO_INTENSITY;
    }
  }
}
