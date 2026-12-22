// fx.gd replacement (Effekseer is not available on the web): GPU particles and pooled point lights.
//
//  - Particles: one ring buffer per blend mode (additive / alpha), drawn as a single THREE.Points each.
//    The motion (origin + v·t + ½g·t², size and colour over life, a little turbulence) runs in the vertex
//    shader; emitting only writes a few floats into the ring. Two draw calls in total, created before the
//    shaders are precompiled, so a beacon igniting never compiles anything.
//  - LightPool: a fixed number of PointLights created at start (the light count is part of every
//    material's shader, so adding a light mid-game would recompile them all: the Godot beacon hitch).
//    Systems request lights every frame; the strongest/nearest win the slots, unused ones sit at 0.
import * as THREE from 'three';
import { softTexture } from './props';

export interface EmitOpts {
  /** emission sphere radius */
  radius?: number;
  /** main direction (normalized) and cone half-angle in degrees */
  dir?: THREE.Vector3;
  spread?: number;
  speed?: [number, number];
  life?: [number, number];
  /** vertical acceleration (m/s², + up) */
  gravity?: number;
  /** world size at birth and at death (scaled by a random 0.8..1.25) */
  size?: [number, number];
  c0?: THREE.Color;
  c1?: THREE.Color;
  a0?: number;
  a1?: number;
  /** horizontal drift (wind) m/s */
  drift?: THREE.Vector3;
  turbulence?: number;
  additive?: boolean;
}

const UP = new THREE.Vector3(0, 1, 0);
const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();

class ParticleRing {
  readonly points: THREE.Points;
  private n: number;
  private head = 0;
  private aP: Float32Array; // origin xyz, start time
  private aV: Float32Array; // velocity xyz, life
  private aS: Float32Array; // size0, size1, gravity, turbulence
  private aC0: Float32Array;
  private aC1: Float32Array;
  private dirtyLo = Infinity;
  private dirtyHi = -1;
  readonly uniforms = { uTime: { value: 0 }, uScale: { value: 400 }, uTex: { value: null as THREE.Texture | null } };

  constructor(count: number, additive: boolean) {
    this.n = count;
    this.aP = new Float32Array(count * 4);
    this.aV = new Float32Array(count * 4);
    this.aS = new Float32Array(count * 4);
    this.aC0 = new Float32Array(count * 4);
    this.aC1 = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) this.aP[i * 4 + 3] = -1e9; // all dead
    const g = new THREE.BufferGeometry();
    const attr = (a: Float32Array): THREE.BufferAttribute => new THREE.BufferAttribute(a, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3)); // unused (three needs it)
    g.setAttribute('aP', attr(this.aP));
    g.setAttribute('aV', attr(this.aV));
    g.setAttribute('aS', attr(this.aS));
    g.setAttribute('aC0', attr(this.aC0));
    g.setAttribute('aC1', attr(this.aC1));
    this.uniforms.uTex.value = softTexture();
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aP; attribute vec4 aV; attribute vec4 aS; attribute vec4 aC0; attribute vec4 aC1;
        uniform float uTime; uniform float uScale;
        varying vec4 vCol;
        void main() {
          float age = uTime - aP.w;
          float k = age / aV.w;
          if (age < 0.0 || k >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vCol = vec4(0.0); return; }
          vec3 p = aP.xyz + aV.xyz * age + vec3(0.0, 0.5 * aS.z * age * age, 0.0);
          float ph = aP.x * 1.7 + aP.z * 2.3 + aV.w * 9.0;
          p += aS.w * vec3(sin(age * 2.3 + ph), 0.4 * sin(age * 1.7 + ph * 1.3), cos(age * 2.9 + ph * 0.7)) * age;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float size = mix(aS.x, aS.y, k);
          gl_PointSize = clamp(size * uScale / max(0.1, -mv.z), 0.0, 96.0);
          vCol = mix(aC0, aC1, k);
          vCol.a *= smoothstep(0.0, 0.08, k);
          float d = -mv.z;
          vCol.a *= 1.0 - smoothstep(180.0, 320.0, d); // far particles fade (instead of fog)
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex;
        varying vec4 vCol;
        void main() {
          float a = texture2D(uTex, gl_PointCoord).a * vCol.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol.rgb * ${additive ? 'a' : '1.0'}, ${additive ? '1.0' : 'a'});
        }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
    this.points.name = additive ? 'fx-add' : 'fx-alpha';
  }

  write(time: number, o: THREE.Vector3, v: THREE.Vector3, life: number, s0: number, s1: number, grav: number, turb: number, c0: THREE.Color, a0: number, c1: THREE.Color, a1: number): void {
    const i = this.head;
    this.head = (this.head + 1) % this.n;
    const k = i * 4;
    this.aP[k] = o.x; this.aP[k + 1] = o.y; this.aP[k + 2] = o.z; this.aP[k + 3] = time;
    this.aV[k] = v.x; this.aV[k + 1] = v.y; this.aV[k + 2] = v.z; this.aV[k + 3] = life;
    this.aS[k] = s0; this.aS[k + 1] = s1; this.aS[k + 2] = grav; this.aS[k + 3] = turb;
    this.aC0[k] = c0.r; this.aC0[k + 1] = c0.g; this.aC0[k + 2] = c0.b; this.aC0[k + 3] = a0;
    this.aC1[k] = c1.r; this.aC1[k + 1] = c1.g; this.aC1[k + 2] = c1.b; this.aC1[k + 3] = a1;
    if (i < this.dirtyLo) this.dirtyLo = i;
    if (i > this.dirtyHi) this.dirtyHi = i;
  }

  flush(time: number, pixelScale: number): void {
    this.uniforms.uTime.value = time;
    this.uniforms.uScale.value = pixelScale;
    if (this.dirtyHi < 0) return;
    const g = this.points.geometry;
    for (const name of ['aP', 'aV', 'aS', 'aC0', 'aC1']) {
      const a = g.getAttribute(name) as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(this.dirtyLo * 4, (this.dirtyHi - this.dirtyLo + 1) * 4);
      a.needsUpdate = true;
    }
    this.dirtyLo = Infinity;
    this.dirtyHi = -1;
  }
}

/** A continuous emitter (beacon fire, embers, shade smoke, ledge dust): `rate` particles per second. */
export class Emitter {
  on = true;
  private acc = 0;
  constructor(private fx: Fx, public rate: number, public opts: EmitOpts) {}
  update(dt: number, at: THREE.Vector3): void {
    if (!this.on) return;
    this.acc += dt * this.rate;
    const n = Math.floor(this.acc);
    if (n > 0) {
      this.acc -= n;
      this.fx.emit(Math.min(n, 16), at, this.opts);
    }
  }
}

interface LightReq { x: number; y: number; z: number; color: THREE.Color; intensity: number; distance: number; score: number }
interface Flash { pos: THREE.Vector3; color: THREE.Color; intensity: number; distance: number; hold: number; fade: number; t: number }

export class LightPool {
  readonly lights: THREE.PointLight[] = [];
  private reqs: LightReq[] = [];
  private used = 0;
  private flashes: Flash[] = [];

  constructor(scene: THREE.Scene, count: number) {
    for (let i = 0; i < count; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 20, 2);
      l.name = 'pool-light-' + i;
      l.castShadow = false;
      l.position.set(0, -5000, 0);
      scene.add(l);
      this.lights.push(l);
    }
  }

  /** ask for a light this frame (Godot OmniLight energy ≈ intensity / 20 here) */
  request(p: THREE.Vector3, color: THREE.Color, intensity: number, distance: number): void {
    if (intensity <= 0.01) return;
    let r = this.reqs[this.used];
    if (!r) this.reqs.push((r = { x: 0, y: 0, z: 0, color: new THREE.Color(), intensity: 0, distance: 0, score: 0 }));
    this.used++;
    r.x = p.x; r.y = p.y; r.z = p.z;
    r.color.copy(color);
    r.intensity = intensity;
    r.distance = distance;
  }

  /** a short light (lightning, ignition): full for `hold` s, then fades over `fade` s (game time) */
  flash(pos: THREE.Vector3, color: THREE.Color, intensity: number, distance: number, hold: number, fade: number): void {
    this.flashes.push({ pos: pos.clone(), color: color.clone(), intensity, distance, hold, fade, t: 0 });
  }

  tick(dt: number): void {
    for (const f of this.flashes) f.t += dt;
    this.flashes = this.flashes.filter((f) => f.t < f.hold + f.fade);
  }

  update(view: THREE.Vector3): void {
    for (const f of this.flashes) {
      const k = f.t < f.hold ? 1 : 1 - (f.t - f.hold) / Math.max(1e-3, f.fade);
      this.request(f.pos, f.color, f.intensity * k, f.distance);
    }
    const n = this.used;
    for (let i = 0; i < n; i++) {
      const r = this.reqs[i];
      const d2 = (r.x - view.x) ** 2 + (r.y - view.y) ** 2 + (r.z - view.z) ** 2;
      r.score = r.intensity / (1 + d2 / (r.distance * r.distance * 4));
    }
    const live = this.reqs.slice(0, n).sort((a, b) => b.score - a.score);
    for (let i = 0; i < this.lights.length; i++) {
      const l = this.lights[i];
      const r = live[i];
      if (r) {
        l.position.set(r.x, r.y, r.z);
        l.color.copy(r.color);
        l.intensity = r.intensity;
        l.distance = r.distance;
      } else l.intensity = 0;
    }
    this.used = 0;
  }
}

export class Fx {
  readonly add: ParticleRing;
  readonly alpha: ParticleRing;
  readonly lights: LightPool;
  time = 0;
  private c0 = new THREE.Color();
  private c1 = new THREE.Color();
  private o = new THREE.Vector3();
  private v = new THREE.Vector3();
  private white = new THREE.Color(1, 1, 1);

  constructor(scene: THREE.Scene, phone: boolean) {
    this.add = new ParticleRing(phone ? 1024 : 2048, true);
    this.alpha = new ParticleRing(phone ? 512 : 1024, false);
    scene.add(this.add.points, this.alpha.points);
    this.lights = new LightPool(scene, phone ? 3 : 6);
  }

  emit(n: number, at: THREE.Vector3, o: EmitOpts): void {
    const ring = o.additive === false ? this.alpha : this.add;
    const dir = o.dir ?? UP;
    const spread = ((o.spread ?? 180) * Math.PI) / 180;
    tmpQ.setFromUnitVectors(UP, dir);
    const [smin, smax] = o.speed ?? [0.5, 1.5];
    const [lmin, lmax] = o.life ?? [0.8, 1.4];
    const [s0, s1] = o.size ?? [0.2, 0.05];
    const c0 = o.c0 ?? this.white, c1 = o.c1 ?? c0;
    for (let i = 0; i < n; i++) {
      // random point in the emission sphere
      const r = (o.radius ?? 0) * Math.cbrt(Math.random());
      const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, sq = Math.sqrt(1 - u * u);
      this.o.set(at.x + r * sq * Math.cos(th), at.y + r * u, at.z + r * sq * Math.sin(th));
      // random direction in the cone around dir
      const cz = 1 - Math.random() * (1 - Math.cos(spread));
      const ph = Math.random() * Math.PI * 2, sz = Math.sqrt(Math.max(0, 1 - cz * cz));
      tmpV.set(sz * Math.cos(ph), cz, sz * Math.sin(ph)).applyQuaternion(tmpQ);
      const sp = smin + Math.random() * (smax - smin);
      this.v.copy(tmpV).multiplyScalar(sp);
      if (o.drift) this.v.add(o.drift);
      const k = 0.8 + Math.random() * 0.45;
      ring.write(this.time, this.o, this.v, lmin + Math.random() * (lmax - lmin), s0 * k, s1 * k, o.gravity ?? 0, o.turbulence ?? 0,
        this.c0.copy(c0), o.a0 ?? 1, this.c1.copy(c1), o.a1 ?? 0);
    }
  }

  /** fx.gd Fx.burst replacements: 'holy' (ef_holy01: rising golden sparkles), 'hit' (ef_parts_hit01: dust
   *  and grit), 'sparks' (bright embers flung out). `scale` follows the Godot calls. */
  burst(kind: 'holy' | 'hit' | 'sparks', pos: THREE.Vector3, scale = 0.2): void {
    const s = Math.max(0.05, scale);
    if (kind === 'holy') {
      this.emit(Math.round(20 + 60 * Math.min(1, s)), pos, {
        radius: 0.4 + 2 * s, spread: 70, speed: [1, 3 + 4 * s], life: [0.9, 1.8], gravity: 0.8, size: [0.35 + s, 0.05],
        c0: new THREE.Color(1.6, 1.3, 0.8), c1: new THREE.Color(1.0, 0.6, 0.25), a0: 0.9, turbulence: 0.6,
      });
      this.lights.flash(pos, new THREE.Color(1, 0.85, 0.55), 60 * Math.min(1, s * 2), 18, 0.15, 1.2);
    } else if (kind === 'hit') {
      this.emit(Math.round(12 + 120 * s), pos, {
        radius: 0.5 + 6 * s, spread: 75, speed: [1, 2.5 + 10 * s], life: [0.8, 1.6], gravity: -4, size: [0.25 + 2 * s, 0.6 + 3 * s],
        c0: new THREE.Color(0.55, 0.5, 0.45), c1: new THREE.Color(0.35, 0.33, 0.32), a0: 0.55, additive: false, turbulence: 0.4,
      });
    } else {
      this.emit(Math.round(16 + 40 * s), pos, {
        radius: 0.3, spread: 90, speed: [2, 6], life: [0.4, 0.9], gravity: -6, size: [0.12, 0.03],
        c0: new THREE.Color(1.8, 1.5, 1.1), c1: new THREE.Color(1, 0.4, 0.1), a0: 1,
      });
    }
  }

  tick(dt: number): void {
    this.time += dt;
    this.lights.tick(dt);
  }

  update(view: THREE.Vector3, renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void {
    // world size → pixels at 1 m: drawing-buffer height / (2·tan(fov/2))
    const h = renderer.getDrawingBufferSize(tmpSize).y;
    const scale = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    this.add.flush(this.time, scale);
    this.alpha.flush(this.time, scale);
    this.lights.update(view);
  }
}
const tmpSize = new THREE.Vector2();
