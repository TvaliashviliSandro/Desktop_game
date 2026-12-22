// shade.gd: shades of the Hush crawl up from the fog toward the nearest lantern (along section A's
// navmesh path when it offers one, else straight, hugging the ground), slower than a walking pilgrim.
// Touching a pilgrim drains their light. Carve or Raise right under one throws it off (+15 Echo), a
// rolling boulder crushes it, and the light of a lit beacon (18 m) drives it back into the Hush.
// A Lampbearer's lantern keeps them at bay (6 m).
import * as THREE from 'three';
import type { Game, System } from '../core/Game';
import { Emitter } from './Fx';
import { navOf, pilgrimsOf, roleIs, type PilgrimLike } from './adapters';
import { cloakGeometry, softTexture } from './props';
import type { Systems } from './index';

const SPEED = 1.25;
const DRAIN_RANGE = 1.3;

let cloakGeos: THREE.BufferGeometry[] = [];

/** shaders/props/shade_cloak.gdshader: near-black cloth, faint cold rim, frayed hem, hollow face */
export function cloakMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsLib.fog,
      bodyColor: { value: new THREE.Color().setRGB(0.012, 0.012, 0.02, THREE.SRGBColorSpace) },
      rimColor: { value: new THREE.Color().setRGB(0.35, 0.5, 0.85, THREE.SRGBColorSpace) },
      time: { value: 0 },
      fade: { value: 1 },
    },
    fog: true,
    transparent: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 bodyColor; uniform vec3 rimColor; uniform float time; uniform float fade;
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      float hsh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hsh(i), hsh(i + vec2(1, 0)), f.x), mix(hsh(i + vec2(0, 1)), hsh(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        float n = vnoise(vec2(vUv.x * 28.0, vUv.y * 6.0 - time * 0.6));
        vec2 fh = (vUv - vec2(0.5, 0.635)) / vec2(0.085, 0.085);
        if (dot(fh, fh) < 1.0) discard;
        float hem = smoothstep(0.0, 0.22, vUv.y + (n - 0.5) * 0.25);
        float rim = pow(1.0 - clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 4.0);
        vec3 col = bodyColor + rimColor * rim * 0.45 * (0.6 + 0.4 * n);
        float a = clamp(hem * 0.97 * fade, 0.0, 1.0);
        if (a < 0.02) discard;
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

export class Shade {
  readonly object = new THREE.Group();
  readonly body: THREE.Mesh;
  dying = false;
  private t = 0;
  private path: THREE.Vector3[] = [];
  private pathI = 0;
  private repathT = 0;
  private dieT = -1;
  private smoke: Emitter;
  private smokeAt = new THREE.Vector3();
  private tmp = new THREE.Vector3();

  constructor(private game: Game, private sys: Systems, mats: ShadeMats, id: number, pos: THREE.Vector3) {
    if (!cloakGeos.length) cloakGeos = [1, 2, 3, 4, 5].map((s) => cloakGeometry(s, game.quality.level === 'phone' ? 20 : 28));
    this.body = new THREE.Mesh(cloakGeos[id % 5], mats.cloak);
    this.object.add(this.body);
    // dark void inside the hood, so the face opening reads as an empty hole
    const v = new THREE.Mesh(mats.voidGeo, mats.void);
    v.position.set(0, 1.3, -0.2);
    v.scale.set(1, 0.9, 1);
    this.body.add(v);
    for (const side of [-1, 1]) {
      const e = new THREE.Mesh(mats.eyeGeo, mats.eye);
      e.position.set(0.075 * side, 1.31, -0.47);
      this.body.add(e);
      const glow = new THREE.Sprite(mats.glow);
      glow.scale.set(0.13, 0.13, 1);
      e.add(glow);
    }
    this.smoke = new Emitter(sys.fx, game.quality.level === 'phone' ? 14 : 22, {
      radius: 0.45, spread: 40, speed: [0.2, 0.5], life: [1.4, 1.8], gravity: 0.3, size: [0.35, 0.9],
      c0: new THREE.Color(0, 0, 0.03), a0: 0.4, a1: 0, additive: false,
    });
    this.object.position.copy(pos);
    this.object.name = 'shade';
  }

  get position(): THREE.Vector3 {
    return this.object.position;
  }

  private nearest(): PilgrimLike | null {
    let best: PilgrimLike | null = null, bd = Infinity;
    for (const p of pilgrimsOf(this.game)?.alive() ?? []) {
      const d = this.position.distanceTo(p.position);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  /** false when finished dissolving (remove it) */
  fixedUpdate(dt: number): boolean {
    this.t += dt;
    if (this.dying) {
      this.dieT += dt;
      const k = Math.min(1, this.dieT / 0.8);
      this.object.scale.set(1 + 0.6 * k, 1 - 0.95 * k, 1 + 0.6 * k);
      return k < 1;
    }
    const t = this.t;
    // hover, slow sway and breathing
    this.body.position.y = 0.05 + Math.sin(t * 1.6) * 0.05;
    this.body.rotation.set(Math.sin(t * 0.9) * 0.06, Math.sin(t * 0.5) * 0.08, Math.sin(t * 0.7 + 1) * 0.07);
    this.body.scale.set(1 + Math.sin(t * 2.1) * 0.03, 1 + Math.cos(t * 1.9) * 0.025, 1 + Math.sin(t * 2.1) * 0.03);
    this.smoke.update(dt, this.smokeAt.copy(this.position).setY(this.position.y + 0.15));

    // driven back by the light of a lit beacon
    for (const b of this.sys.run.list)
      if (b.lit && b.position.distanceTo(this.position) < 18) { this.dissolve(); return true; }
    // crushed by a rolling boulder
    if (this.sys.boulders.crushes(this.tmp.copy(this.position).setY(this.position.y + 0.7), 0.8)) {
      this.sys.run.onShadeCrushed();
      this.dissolve();
      return true;
    }
    const target = this.nearest();
    if (!target) return true;
    // a Lampbearer's bright lantern keeps shades at bay: they hang back, wavering
    for (const p of pilgrimsOf(this.game)?.alive() ?? []) {
      if (roleIs(p, 'LAMPBEARER') && p.position.distanceTo(this.position) < 6) {
        const away = this.tmp.subVectors(this.position, p.position).setY(0);
        if (away.lengthSq() > 1e-6) this.position.addScaledVector(away.normalize(), SPEED * 0.6 * dt);
        return true;
      }
    }
    const toT = this.tmp.subVectors(target.position, this.position);
    if (toT.length() < DRAIN_RANGE) {
      if (target.drain) target.drain(dt);
      else target.quiet('shade'); // stub pilgrims have no light to drain
      this.face(target.position);
      return true;
    }
    this.repathT -= dt;
    if (this.repathT <= 0 || this.pathI >= this.path.length) {
      this.repathT = 1;
      this.path = navOf(this.game)?.findPath?.(this.position, target.position) ?? [];
      this.pathI = 0;
    }
    let goal = target.position;
    while (this.pathI < this.path.length && Math.hypot(this.path[this.pathI].x - this.position.x, this.path[this.pathI].z - this.position.z) < 0.6) this.pathI++;
    if (this.pathI < this.path.length) goal = this.path[this.pathI];
    const step = this.tmp.subVectors(goal, this.position);
    if (step.length() > 0.01) {
      this.position.addScaledVector(step.normalize(), SPEED * dt);
      this.face(goal);
    }
    // hug the ground
    const g = this.game.world.surfaceY(this.position.x, this.position.z, this.position.y + 2);
    if (Number.isFinite(g)) this.position.y = THREE.MathUtils.lerp(this.position.y, g, THREE.MathUtils.clamp(dt * 6, 0, 1));
    return true;
  }

  private face(p: THREE.Vector3): void {
    const dx = p.x - this.position.x, dz = p.z - this.position.z;
    if (dx * dx + dz * dz > 0.0025) this.object.rotation.y = Math.atan2(-dx, -dz); // the face is -Z
  }

  dissolve(): void {
    if (this.dying) return;
    this.dying = true;
    this.dieT = 0;
    this.sys.fx.burst('holy', this.tmp.copy(this.position).setY(this.position.y + 1), 0.15);
  }
}

interface ShadeMats {
  cloak: THREE.ShaderMaterial;
  void: THREE.MeshBasicMaterial;
  voidGeo: THREE.SphereGeometry;
  eye: THREE.MeshBasicMaterial;
  eyeGeo: THREE.SphereGeometry;
  glow: THREE.SpriteMaterial;
}

export class Shades implements System {
  readonly list: Shade[] = [];
  readonly mats: ShadeMats;
  private next = 1;

  constructor(private game: Game, private sys: Systems) {
    this.mats = {
      cloak: cloakMaterial(),
      void: new THREE.MeshBasicMaterial({ color: 0x000000 }),
      voidGeo: new THREE.SphereGeometry(0.2, 10, 6),
      eye: new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.75, 0.88, 1.0, THREE.SRGBColorSpace) }),
      eyeGeo: new THREE.SphereGeometry(0.028, 8, 4),
      glow: new THREE.SpriteMaterial({ map: softTexture(), color: new THREE.Color(0.4, 0.6, 1.0), opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }),
    };
  }

  count(): number {
    return this.list.filter((s) => !s.dying).length;
  }

  spawn(at: THREE.Vector3): Shade {
    const s = new Shade(this.game, this.sys, this.mats, this.next++, at);
    this.game.renderer.scene.add(s.object);
    this.list.push(s);
    this.game.events.emit('shade:spawned', { x: at.x, y: at.y, z: at.z });
    return s;
  }

  /** spirit.gd: shaping the ground right under a shade throws it off */
  throwOff(hit: THREE.Vector3, r: number): void {
    for (const s of this.list) {
      if (!s.dying && s.position.distanceTo(hit) < r) {
        this.sys.run.onShadeCrushed();
        s.dissolve();
      }
    }
  }

  fixedUpdate(dt: number): void {
    this.mats.cloak.uniforms.time.value += dt;
    for (const s of [...this.list]) {
      if (!s.fixedUpdate(dt)) {
        s.object.removeFromParent();
        this.list.splice(this.list.indexOf(s), 1);
      }
    }
  }
}
