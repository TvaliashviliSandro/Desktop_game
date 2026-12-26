// beacon.gd: a stone cairn with a cold brazier. Pilgrims who reach it sing; the song lights it.
// Kinds: Cairn, Deep Bell (blue), Gathering Fire (gold), The Crown (index 8, ×1.6).
// Phone-friendly: the cairn's stones, the coals and the iron are merged into three meshes; the fire is
// GPU particles (Fx) and a pooled light, so lighting one is only a few flag flips and tweens.
import * as THREE from 'three';
import { GodotRandom } from '../core/GodotRandom';
import { Emitter, type Fx } from './Fx';
import { lathe, mergeSteps, rockGeometry, rockMaterial, softTexture } from './props';

export enum BeaconKind { CAIRN, DEEP_BELL, GATHERING, CROWN }
export const KIND_NAMES = ['Cairn', 'Deep Bell', 'Gathering Fire', 'The Crown'];
export const KIND_COLORS = [[1.0, 0.6, 0.3], [0.55, 0.75, 1.0], [1.0, 0.82, 0.35], [1.0, 0.95, 0.8]];

const srgb = (r: number, g: number, b: number): THREE.Color => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

let ironMat: THREE.MeshStandardMaterial | null = null;
let beamGeo: THREE.CylinderGeometry | null = null;
let bowlGeo: THREE.BufferGeometry | null = null;
let legGeo: THREE.CylinderGeometry | null = null;

/** shaders/props/beam.gdshader: a soft vertical light shaft marking an unlit beacon */
export function beamMaterial(color: THREE.Color, strength: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: color }, strength: { value: strength }, fade: { value: 1 }, time: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying float v; varying vec3 vN; varying vec3 vV;
      void main() {
        v = 0.5 - position.y / 120.0;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color; uniform float strength; uniform float fade; uniform float time;
      varying float v; varying vec3 vN; varying vec3 vV;
      void main() {
        float along = smoothstep(1.0, 0.78, v) * pow(smoothstep(0.0, 0.7, v), 2.0);
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 3.0);
        float shimmer = 0.85 + 0.15 * sin(time * 0.7 + v * 40.0);
        gl_FragColor = vec4(color * strength * along * edge * shimmer * 4.5 * fade, 1.0);
      }`,
  });
}

export function ironMaterial(): THREE.MeshStandardMaterial {
  return (ironMat ??= new THREE.MeshStandardMaterial({ color: srgb(0.2, 0.17, 0.15), metalness: 0.5, roughness: 0.5 }));
}

export function coalMaterial(kc: THREE.Color): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: srgb(0.05, 0.04, 0.04), roughness: 1, emissive: kc, emissiveIntensity: 0 });
}

export class Beacon {
  readonly object = new THREE.Group();
  readonly kindColor: THREE.Color;
  lit = false;
  singers = 0;
  /** height of the fire above the beacon's base (local; known once built) */
  fireY = 4.5;
  built = false;
  private building = false;
  private glow = 0;
  private lightEnergy = 0;
  private beamMat!: THREE.ShaderMaterial;
  private beam!: THREE.Mesh;
  private coal!: THREE.MeshStandardMaterial;
  private halo!: THREE.Sprite;
  private flame: Emitter;
  private embers: Emitter;
  private firePos = new THREE.Vector3();

  constructor(readonly index: number, public kind: BeaconKind, readonly position: THREE.Vector3, private fx: Fx, private phone: boolean) {
    const [r0, g0, b0] = KIND_COLORS[kind];
    const kc = (this.kindColor = srgb(r0, g0, b0));
    // fire (beacon.gd's fallback flame) and embers, as GPU particles
    const hot = new THREE.Color(1.6, 1.1, 0.6);
    this.flame = new Emitter(fx, phone ? 26 : 40, {
      radius: 0.22, spread: 12, speed: [1.2, 2.2], life: [0.6, 0.9], gravity: 1.2, size: [0.42, 0.1], turbulence: 0.5,
      c0: hot, a0: 0.8, c1: new THREE.Color(kc.r, kc.g * 0.4, kc.b * 0.15), a1: 0.0,
    });
    this.embers = new Emitter(fx, phone ? 14 : 24, {
      radius: 0.35, spread: 25, speed: [1.5, 3.5], life: [1.8, 2.5], gravity: 0.6, size: [0.12, 0.04], turbulence: 1.4,
      c0: new THREE.Color(2.0, 1.6, 1.2), a0: 1, c1: new THREE.Color(kc.r, kc.g * 0.6, kc.b * 0.3), a1: 0,
    });
    this.flame.on = this.embers.on = false;

    if (kind === BeaconKind.CROWN) this.object.scale.setScalar(1.6);
    this.object.position.copy(position);
    this.object.name = `beacon-${index}`;
  }

  /** Build the meshes now (the warm-up group). */
  build(): void {
    for (const _ of this.buildSteps());
  }

  /** Build the meshes in small steps (Run runs them as frame-spread jobs, so placing a beacon never
   *  hitches): one step per merged rock, then the brazier, coals, halo and beam. */
  *buildSteps(): Generator<void, void> {
    if (this.built || this.building) return;
    this.building = true;
    const { index, kind } = this;
    const kc = this.kindColor;
    const phone = this.phone;
    const rng = new GodotRandom(index * 7919 + 17);
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    type Part = { geo: THREE.BufferGeometry; m: THREE.Matrix4 };
    const rocks: Part[] = [];
    const place = (variant: number, pos: THREE.Vector3, rot: THREE.Euler, scale: THREE.Vector3): Part =>
      ({ geo: rockGeometry(variant), m: new THREE.Matrix4().compose(pos, q.setFromEuler(rot), scale) });
    // Cairn: a stack of flat, rounded, irregular stones, each a little smaller and offset.
    let y = 0;
    const nStones = rng.randiRange(6, 8);
    for (let i = 0; i < nStones; i++) {
      const f = i / (nStones - 1);
      const r = THREE.MathUtils.lerp(1.3, 0.62, f) + rng.randfRange(-0.07, 0.07);
      const th = r * rng.randfRange(0.42, 0.55);
      const variant = rng.randi();
      const sc = new THREE.Vector3(r, (th / 0.5) * 0.55, r * rng.randfRange(0.85, 1.0));
      e.set(rng.randfRange(-0.06, 0.06), rng.randf() * Math.PI * 2, rng.randfRange(-0.06, 0.06));
      const p = new THREE.Vector3(rng.randfRange(-0.09, 0.09), y + th * 0.75, rng.randfRange(-0.09, 0.09));
      rocks.push(place(variant, p, e, sc));
      y += th * 1.45;
    }
    // pebbles and fallen stones around the foot
    const nPeb = rng.randiRange(6, 9);
    for (let i = 0; i < nPeb; i++) {
      const a = rng.randf() * Math.PI * 2;
      const d = rng.randfRange(1.3, 2.4);
      const r = rng.randfRange(0.16, 0.42);
      const variant = rng.randi();
      const flat = rng.randfRange(0.6, 1.0);
      e.set(0, rng.randf() * Math.PI * 2, 0);
      rocks.push(place(variant, new THREE.Vector3(Math.cos(a) * d, r * 0.25, Math.sin(a) * d), e, new THREE.Vector3(r, r * flat, r)));
    }
    const rockMesh = new THREE.Mesh(yield* mergeSteps(rocks), rockMaterial(phone));
    yield;
    rockMesh.castShadow = rockMesh.receiveShadow = !phone;
    this.object.add(rockMesh);

    // Iron brazier on three splayed legs, standing on the top stone.
    const top = y - 0.05, legH = 0.42;
    const iron: Part[] = [];
    for (let i = 0; i < 3; i++) {
      const a = (Math.PI * 2 * i) / 3 + 0.4;
      const foot = new THREE.Vector3(Math.cos(a) * 0.42, top, Math.sin(a) * 0.42);
      const head = new THREE.Vector3(Math.cos(a) * 0.24, top + legH, Math.sin(a) * 0.24);
      legGeo ??= new THREE.CylinderGeometry(0.045, 0.06, legH * 1.08, 10, 1);
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), head.clone().sub(foot).normalize());
      iron.push({ geo: legGeo, m: new THREE.Matrix4().compose(foot.clone().add(head).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)) });
    }
    bowlGeo ??= lathe([[0.0, -0.02], [0.16, -0.01], [0.32, 0.06], [0.46, 0.2], [0.56, 0.34], [0.6, 0.38], [0.57, 0.4], [0.5, 0.33], [0.38, 0.2], [0.18, 0.12], [0.0, 0.1]], phone ? 20 : 32);
    const bowlY = top + legH - 0.04;
    iron.push({ geo: bowlGeo, m: new THREE.Matrix4().makeTranslation(0, bowlY, 0) });
    const ironMesh = new THREE.Mesh(yield* mergeSteps(iron), ironMaterial());
    this.object.add(ironMesh);

    // a bed of dark coals in the bowl (glows when lit)
    const coals: Part[] = [];
    for (let i = 0; i < 7; i++) {
      const a = (Math.PI * 2 * i) / 7;
      const d = i === 0 ? 0 : 0.24;
      const s = i === 0 ? 0.16 : 0.12;
      coals.push(place(i, new THREE.Vector3(Math.cos(a) * d, bowlY + 0.17, Math.sin(a) * d), e.set(0, 0, 0), new THREE.Vector3(s, s * 0.7, s)));
    }
    this.coal = coalMaterial(kc);
    this.object.add(new THREE.Mesh(yield* mergeSteps(coals), this.coal));
    y = bowlY + 0.25;
    this.fireY = y;

    // a soft halo behind the fire (shown once lit)
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: softTexture(), color: new THREE.Color(kc.r, kc.g * 0.7, kc.b * 0.45), opacity: 0.22,
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false,
    }));
    this.halo.scale.set(2, 2, 1);
    this.halo.position.y = y + 0.4;
    this.halo.visible = false;
    this.object.add(this.halo);

    // A faint pale shaft marks an unlit beacon so the player can find it from afar.
    beamGeo ??= new THREE.CylinderGeometry(0.9, 0.5, 120, phone ? 16 : 24, 1, true);
    this.beamMat = beamMaterial(new THREE.Color(kc.r * 0.5 + 0.35, kc.g * 0.5 + 0.4, kc.b * 0.5 + 0.5), kind !== BeaconKind.CAIRN ? 0.11 : 0.08);
    this.beam = new THREE.Mesh(beamGeo, this.beamMat);
    this.beam.position.y = 60 + y + 0.5;
    this.beam.frustumCulled = false;
    this.beam.renderOrder = 5;
    this.object.add(this.beam);
    this.built = true;
    if (this.lit) this.halo.visible = true;
  }

  get isLit(): boolean {
    return this.lit;
  }

  /** the camera keeps out of the cairn (CameraRig obstacle: a tapering stack up to the brazier) */
  get camRadius(): number {
    return 1.4 * this.object.scale.x;
  }
  get camHeight(): number {
    return (this.fireY + 0.5) * this.object.scale.y;
  }

  /** world position of the fire */
  fireWorld(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.position).setY(this.position.y + this.fireY * this.object.scale.y);
  }

  light(): void {
    if (this.lit) return;
    this.lit = true;
    this.fx.burst('holy', this.position.clone().setY(this.position.y + 3.5), 0.6);
    this.flame.on = this.embers.on = true;
    if (this.built) this.halo.visible = true;
  }

  /** game-time step: the light eases in (1.2 s, expo), then flickers; the beam fades out over 2 s */
  tick(dt: number): void {
    if (!this.built) return;
    this.beamMat.uniforms.time.value += dt;
    this.halo.visible = this.lit;
    if (!this.lit) return;
    this.glow += dt;
    const k = Math.min(1, this.glow / 1.2);
    const ease = k >= 1 ? 1 : 1 - Math.pow(2, -10 * k);
    const flicker = 5.0 + Math.sin(this.glow * 9) * 0.6 + Math.sin(this.glow * 23) * 0.3;
    this.lightEnergy = k < 1 ? 6 * ease : flicker;
    this.coal.emissiveIntensity = Math.min(this.glow * 2, 2.5) + Math.sin(this.glow * 5) * 0.4;
    if (this.beam.visible) {
      this.beamMat.uniforms.fade.value = Math.max(0, 1 - this.glow / 2);
      if (this.glow >= 2) this.beam.visible = false;
    }
    this.fireWorld(this.firePos);
    this.flame.update(dt, this.firePos);
    this.embers.update(dt, this.firePos);
  }

  /** per frame: request the fire light from the pool */
  requestLight(): void {
    if (!this.lit || this.lightEnergy <= 0) return;
    this.fireWorld(this.firePos).y += 0.6;
    this.fx.lights.request(this.firePos, this.kindColor, this.lightEnergy * 20, 26);
  }

  dispose(): void {
    this.object.removeFromParent();
    if (!this.built) {
      this.object.traverse((o) => {
        if (o instanceof THREE.Mesh && o.geometry !== beamGeo) o.geometry.dispose();
      });
      return;
    }
    this.object.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry !== beamGeo) o.geometry.dispose();
    });
    this.beamMat.dispose();
    this.coal.dispose();
    (this.halo.material as THREE.Material).dispose();
  }
}
