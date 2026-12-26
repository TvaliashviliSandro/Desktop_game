// The pilgrims' bodies: rigged, animated low-poly wizards (KayKit Adventurers, CC0; see model/WizardModel.ts).
// Each pilgrim is one skinned mesh (one draw call) cloned from its role's template, with its own skeleton,
// AnimationMixer and material (same shader program for all: per-pilgrim LOOKS colours are uniforms). Clips are
// shared by every mixer and cross-faded by state: idle, walk (speed-synced), flee (run), sing (arms raised
// toward the beacon), rest (sit down), stuck (look around), falling, stumble when hit, quieted (collapse, then
// sink and fade). The lantern hangs from a pendulum bone driven by the hand's acceleration.
//
// Each lantern glass also gets a soft additive glow sprite (THREE.Points, one draw call) with a minimum
// on-screen size so the group stays readable on a phone at any zoom.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { LOOKS, PState, Role, type Pilgrim } from './Pilgrim';
import { loadWizards, MODEL_SCALE, RUN_PHASE0, RUN_SPEED, newUniforms, wizardMaterial, type RoleTemplate, type WizardAssets, type WizardUniforms } from './model/WizardModel';

const srgb = (c: readonly number[]): THREE.Color => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
const HAIR = [[0.16, 0.1, 0.06], [0.06, 0.05, 0.05], [0.45, 0.2, 0.08], [0.62, 0.48, 0.26], [0.3, 0.18, 0.09], [0.22, 0.16, 0.12]];
const SKIN = [[0.93, 0.72, 0.58], [0.78, 0.55, 0.4], [0.6, 0.4, 0.28], [0.88, 0.64, 0.5], [0.45, 0.3, 0.2], [0.82, 0.6, 0.46]];
const MODEL_URL = `${import.meta.env.BASE_URL}models/wizards.glb`;

// ------------------------------------------------------------------ glow sprites

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,240,210,0.85)');
  grd.addColorStop(0.45, 'rgba(255,200,140,0.25)');
  grd.addColorStop(1, 'rgba(255,180,120,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Soft additive glows with a minimum pixel size (so lanterns read from far away on a phone). */
export class Glows {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  n = 0;

  constructor(readonly cap = 160) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 3);
    this.size = new Float32Array(cap);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('gsize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.PointsMaterial({
      size: 1, map: glowTexture(), vertexColors: true, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: true,
    });
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace('uniform float size;', 'uniform float size;\nattribute float gsize;')
        .replace('gl_PointSize = size;', 'gl_PointSize = size * gsize;')
        .replace('#include <fog_vertex>', '#include <fog_vertex>\n\tgl_PointSize = clamp(gl_PointSize, 7.0, 90.0);');
    };
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    g.setDrawRange(0, 1); // one invisible point so the program compiles up front
  }

  begin(): void {
    this.n = 0;
  }

  add(p: THREE.Vector3, c: THREE.Color, scale: number): void {
    if (this.n >= this.cap) return;
    const i = this.n++;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.col[i * 3] = c.r; this.col[i * 3 + 1] = c.g; this.col[i * 3 + 2] = c.b;
    this.size[i] = scale;
  }

  end(): void {
    const g = this.points.geometry;
    g.setDrawRange(0, Math.max(this.n, 1));
    if (!this.n) this.size[0] = 0;
    for (const k of ['position', 'color', 'gsize']) {
      const a = g.attributes[k] as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, Math.max(1, this.n) * a.itemSize);
      a.needsUpdate = true;
    }
    // projection uses gl_PointSize * (scale / -mvPosition.z): `size` is metres at the default scale
    (this.points.material as THREE.PointsMaterial).size = 1;
  }
}

// ------------------------------------------------------------------ renderer

/** fastest walk cadence (x the clip's own pace) before the gait becomes a run */
const WALK_MAX = 2.4;

type Anim = 'idle' | 'walk' | 'run' | 'sing' | 'sitdown' | 'sit' | 'stuck' | 'fall' | 'hit' | 'quiet';

interface Body {
  p: Pilgrim;
  t: RoleTemplate;
  group: THREE.Group;
  mesh: THREE.SkinnedMesh;
  mixer: THREE.AnimationMixer;
  actions: Partial<Record<Anim, THREE.AnimationAction>>;
  cur: Anim | null;
  curT: number;
  u: WizardUniforms;
  opaque: THREE.MeshStandardMaterial;
  fade: THREE.MeshStandardMaterial | null;
  lantern: THREE.Bone;
  hookPrev: THREE.Vector3;
  hookVel: THREE.Vector3;
  swing: THREE.Vector4; // ax, az, vx, vz
  seen: boolean;
  wasHit: number;
  /** every object under the group, parents first (we update their matrices ourselves, once per frame) */
  nodes: THREE.Object3D[];
}

export class PilgrimRenderer {
  readonly root = new THREE.Group();
  readonly glows = new Glows();
  /** resolves when the model is loaded and the role templates (+ their shader variants) are in the scene */
  readonly ready: Promise<void>;
  private assets: WizardAssets | null = null;
  private bodies = new Map<number, Body>();
  private warm: THREE.Object3D[] = [];
  private lastTime = -1;
  private col = new THREE.Color();
  private v = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v3 = new THREE.Vector3();
  private sv = new THREE.Vector3();
  private interp = new THREE.Vector3();

  constructor() {
    this.root.add(this.glows.points);
    this.ready = loadWizards(MODEL_URL).then((a) => {
      this.assets = a;
      // one opaque + one fading copy of a template stay in the scene until the first pilgrim shows, so
      // Renderer.precompile builds both program variants behind the loading screen
      for (const transparent of [false, true]) {
        const t = a.templates[Role.WANDERER];
        const g = cloneSkinned(t.group) as THREE.Group;
        g.scale.setScalar(1e-4);
        g.traverse((o) => {
          if ((o as THREE.SkinnedMesh).isSkinnedMesh) (o as THREE.Mesh).material = wizardMaterial(newUniforms(), transparent);
        });
        this.root.add(g);
        this.warm.push(g);
      }
    }).catch((e) => console.error('pilgrim model failed to load', e));
  }

  /** Height scale like pilgrim.gd: (0.72 + look.h * 0.18) of a 1.75 m figure, children 0.6. The model is
   *  ~1.75 m to the head top at scale 1 (hats rise above). A touch larger overall so they read on a phone. */
  static scaleOf(p: Pilgrim): number {
    const h = LOOKS[p.look % LOOKS.length][3];
    return (p.role === Role.CHILD ? 0.66 : p.role === Role.SCOUT ? 0.72 + h * 0.14 : 0.76 + h * 0.18) * 1.1;
  }

  private create(p: Pilgrim): Body {
    const a = this.assets!;
    const t = a.templates[p.role] ?? a.templates[Role.WANDERER];
    const group = cloneSkinned(t.group) as THREE.Group;
    let mesh: THREE.SkinnedMesh | null = null;
    group.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; });
    const sm = mesh as unknown as THREE.SkinnedMesh;
    // three sorts objects by their bounding sphere and computes a skinned mesh's by skinning every vertex on
    // the CPU the first time it draws (a stray joining mid-game): the bind-pose sphere, grown, is enough
    if (!sm.geometry.boundingSphere) sm.geometry.computeBoundingSphere();
    sm.boundingSphere = sm.geometry.boundingSphere!.clone();
    sm.boundingSphere.radius *= 1.3;
    const look = LOOKS[p.look % LOOKS.length];
    const u = newUniforms();
    u.uRobe.value.copy(srgb(look[0]));
    u.uHood.value.copy(srgb(look[1]));
    u.uTrim.value.copy(srgb(look[2]));
    u.uCape.value.copy(srgb(look[1])).lerp(srgb(look[0]), 0.35).multiplyScalar(0.85);
    const hi = (p.look * 7 + p.id * 3) % HAIR.length;
    u.uHair.value.copy(p.role === Role.ELDER ? srgb([0.86, 0.85, 0.82]) : srgb(HAIR[hi]));
    u.uSkin.value.copy(srgb(SKIN[(p.look * 5 + p.id) % SKIN.length]));
    const opaque = wizardMaterial(u, false);
    sm.material = opaque;
    sm.frustumCulled = false;
    const lantern = group.getObjectByName(t.lanternBone) as THREE.Bone;
    const mixer = new THREE.AnimationMixer(group);
    const clip = (n: string): THREE.AnimationAction => mixer.clipAction(a.clips.get(n)!);
    const actions: Body['actions'] = {
      idle: clip(t.idleClip), walk: clip(t.walkClip), run: clip('Running_A'), sing: clip(t.singClip),
      sitdown: clip('Sit_Floor_Down'), sit: clip('Sit_Floor_Idle'), stuck: clip('Interact'), fall: clip('Jump_Idle'),
      hit: clip('Hit_B'), quiet: clip('Death_A'),
    };
    for (const k of ['sitdown', 'hit', 'quiet'] as Anim[]) {
      actions[k]!.setLoop(THREE.LoopOnce, 1);
      actions[k]!.clampWhenFinished = true;
    }
    this.root.add(group);
    // matrices: updated once in pose() (the lantern needs them before the render), not again by the scene
    const nodes: THREE.Object3D[] = [];
    group.traverse((o) => {
      o.matrixAutoUpdate = false;
      o.matrixWorldAutoUpdate = false;
      if (o !== group) nodes.push(o);
    });
    const b: Body = {
      p, t, group, mesh: sm, mixer, actions, cur: null, curT: 0, u, opaque, fade: null, lantern,
      hookPrev: new THREE.Vector3(), hookVel: new THREE.Vector3(), swing: new THREE.Vector4(), seen: true, wasHit: 0, nodes,
    };
    // desynchronise the group's steps
    mixer.setTime((p.id * 0.37) % 1);
    return b;
  }

  private dispose(b: Body): void {
    this.root.remove(b.group);
    b.mixer.stopAllAction();
    b.mixer.uncacheRoot(b.group);
    b.opaque.dispose();
    b.fade?.dispose();
  }

  private play(b: Body, anim: Anim, fade: number): void {
    if (b.cur === anim) return;
    const next = b.actions[anim]!;
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
    // walk ↔ run: start the new gait at the same point of the stride (left foot forward together), so the
    // cross-fade blends matching leg poses instead of scissoring
    if ((anim === 'run' && b.cur === 'walk') || (anim === 'walk' && b.cur === 'run')) {
      const from = b.actions[b.cur]!, fc = from.getClip().duration, nc = next.getClip().duration;
      const [p0, p1] = anim === 'run' ? [b.t.walkPhase0, RUN_PHASE0] : [RUN_PHASE0, b.t.walkPhase0];
      next.time = ((((from.time / fc - p0 + p1) % 1) + 1) % 1) * nc;
    }
    if (b.cur) b.actions[b.cur]!.fadeOut(fade);
    b.cur = anim;
    b.curT = 0;
  }

  /** Which clip a pilgrim's state calls for. */
  private want(b: Body): Anim {
    const p = b.p;
    const spd = p.anim.speed;
    if (p.state === PState.QUIETED) return 'quiet';
    if (b.wasHit > 0) return 'hit';
    if (!p.onFloor && p.velocity.y < -3) return 'fall';
    if (p.state === PState.SING) return 'sing';
    if (p.state === PState.REST && spd < 0.2) return b.cur === 'sitdown' && b.curT < 0.9 ? 'sitdown' : b.cur === 'sit' || b.cur === 'sitdown' ? 'sit' : 'sitdown';
    if (spd > 0.2) {
      // gait by speed: these short legs walk up to WALK_MAX x their clip's pace, faster is a jog (hysteresis 15 %)
      const sc = PilgrimRenderer.scaleOf(p) * MODEL_SCALE;
      const toRun = b.t.walkSpeed * sc * WALK_MAX * (b.cur === 'run' ? 0.85 : 1);
      return p.state === PState.FLEE || spd > toRun ? 'run' : 'walk';
    }
    if (p.state === PState.STUCK || p.stuck) return 'stuck';
    return 'idle';
  }

  /** Build a pilgrim's body ahead of its first frame (no-op before the model has loaded). */
  prepare(p: Pilgrim): void {
    if (!this.assets) return;
    const b = this.bodies.get(p.id);
    if (b && b.p === p) return;
    if (b) this.dispose(b);
    this.bodies.set(p.id, this.create(p));
  }

  /** Pose and draw every pilgrim (alpha interpolates between fixed steps). Also fills p.lanternPos. */
  update(pilgrims: Pilgrim[], alpha: number, time: number): void {
    this.glows.begin();
    const dt = this.lastTime < 0 ? 0 : Math.min(0.1, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    if (!this.assets) {
      for (const p of pilgrims) p.renderPos.lerpVectors(p.prevPosition, p.position, alpha);
      return;
    }
    if (pilgrims.length && this.warm.length) {
      for (const w of this.warm) this.root.remove(w);
      this.warm.length = 0;
    }
    for (const b of this.bodies.values()) b.seen = false;
    for (const p of pilgrims) {
      let b = this.bodies.get(p.id);
      if (!b || b.p !== p) {
        if (b) this.dispose(b);
        b = this.create(p);
        this.bodies.set(p.id, b);
      }
      b.seen = true;
      this.pose(b, alpha, time, dt);
    }
    for (const [id, b] of this.bodies) if (!b.seen) { this.dispose(b); this.bodies.delete(id); }
    // (glows.end() is called by the owner once guide lanterns and ghosts have added theirs)
  }

  private pose(b: Body, alpha: number, time: number, dt: number): void {
    const p = b.p;
    const a = p.anim;
    const pos = this.interp.lerpVectors(p.prevPosition, p.position, alpha);
    p.renderPos.copy(pos);
    const sc = PilgrimRenderer.scaleOf(p) * MODEL_SCALE;
    const g = b.group;

    // ---- state → clip
    if (p.fear > 0.95 && b.cur !== 'hit' && b.cur !== 'quiet' && !p.onFloor && b.wasHit <= 0 && p.velocity.lengthSq() > 4) b.wasHit = 0.7;
    b.wasHit -= dt;
    const want = this.want(b);
    this.play(b, want, want === 'quiet' || want === 'hit' ? 0.15 : want === 'fall' ? 0.2 : 0.35);
    b.curT += dt;
    const spd = a.speed;
    // speed-synced steps: the clips' own ground speed (planted foot, model units/s) times the body scale, so
    // the planted foot stays put; past WALK_MAX (~1.3 m/s) the gait is a run (want()): the pilgrims' usual
    // 2.2-3 m/s is the run clip at about its own pace
    b.actions.walk!.timeScale = THREE.MathUtils.clamp(spd / (b.t.walkSpeed * sc), 0.6, WALK_MAX);
    b.actions.run!.timeScale = THREE.MathUtils.clamp(spd / (RUN_SPEED * sc), 0.55, 2.5);
    b.mixer.update(dt);

    // ---- root transform: position, facing (model faces +Z, pilgrims face -Z), lean
    let sink = 0;
    let dim = 1;
    if (p.state === PState.QUIETED) {
      // pilgrim.gd: the light fades over 1.5 s; the body collapses, then sinks and fades away
      const q = p.quietT;
      sink = Math.max(0, q - 1.0) * 0.45;
      dim = Math.max(0, 1 - q / 2.6);
      if (q > 2.6) { g.visible = false; return; }
      if (!b.fade) {
        b.fade = wizardMaterial(b.u, true);
        b.fade.depthWrite = true;
      }
      b.mesh.material = b.fade;
      b.fade.opacity = Math.min(1, dim * 1.6);
    } else if (b.mesh.material !== b.opaque) b.mesh.material = b.opaque;
    g.visible = true;
    b.u.uDim.value = 0.35 + 0.65 * dim;
    const lean = b.cur === 'walk' || b.cur === 'run' ? a.lean * 0.5 : b.cur === 'sing' ? -0.08 : 0;
    g.position.set(pos.x, pos.y - sink, pos.z);
    g.quaternion.setFromEuler(this.e.set(lean, p.yaw + Math.PI, 0, 'YXZ'));
    // breathing: a slight swell when standing
    const breathe = b.cur === 'idle' || b.cur === 'stuck' ? 1 + Math.sin(time * 1.7 + p.id) * 0.012 : 1;
    g.scale.set(sc, sc * breathe, sc);
    g.updateMatrix();
    g.matrixWorld.multiplyMatrices(this.root.matrixWorld, g.matrix);
    for (const o of b.nodes) {
      o.updateMatrix();
      o.matrixWorld.multiplyMatrices(o.parent!.matrixWorld, o.matrix);
    }
    b.mesh.bindMatrixInverse.copy(b.mesh.matrixWorld).invert();

    // ---- lantern pendulum: hangs straight down from its hook whatever the arm does; the hook's
    // acceleration swings it (a damped pendulum per world axis)
    const lb = b.lantern;
    const hook = this.v.setFromMatrixPosition(lb.matrixWorld);
    if (dt > 0) {
      const vel = this.v2.copy(hook).sub(b.hookPrev).divideScalar(dt);
      if (b.hookPrev.lengthSq() === 0 || vel.lengthSq() > 400) vel.set(0, 0, 0);
      const acc = this.v3.copy(vel).sub(b.hookVel).divideScalar(dt);
      b.hookVel.copy(vel);
      const L = Math.max(0.08, b.t.lanternLen * sc);
      const s = b.swing;
      const steps = 2, h = dt / steps;
      for (let i = 0; i < steps; i++) {
        s.z += (-(9.8 / L) * Math.sin(s.x) - 2.2 * s.z + THREE.MathUtils.clamp(acc.z, -30, 30) / L) * h;
        s.w += (-(9.8 / L) * Math.sin(s.y) - 2.2 * s.w - THREE.MathUtils.clamp(acc.x, -30, 30) / L) * h;
        s.x = THREE.MathUtils.clamp(s.x + s.z * h, -0.9, 0.9);
        s.y = THREE.MathUtils.clamp(s.y + s.w * h, -0.9, 0.9);
      }
    }
    b.hookPrev.copy(hook);
    // world orientation = facing yaw + swing; local = parent⁻¹ · world
    const parent = lb.parent!;
    this.q.setFromEuler(this.e.set(b.swing.x, 0, b.swing.y));
    this.q.multiply(this.q2.setFromEuler(this.e.set(0, p.yaw + Math.PI, 0)));
    parent.matrixWorld.decompose(this.v2, this.q2, this.sv);
    lb.quaternion.copy(this.q2.invert().multiply(this.q));
    lb.updateMatrix();
    lb.matrixWorld.multiplyMatrices(parent.matrixWorld, lb.matrix);
    p.lanternPos.copy(b.t.glassOffset).applyMatrix4(lb.matrixWorld);
    // never through the ground (the lampbearer's pole lies down when they sit): rest it on the ground
    const minY = g.position.y + (b.t.lanternLen * 0.55) * sc;
    if (p.lanternPos.y < minY) {
      const d = minY - p.lanternPos.y;
      lb.matrixWorld.elements[13] += d;
      p.lanternPos.y += d;
    }

    // ---- lantern glass + glow
    const e = Math.max(0, a.lightEnergy);
    const ge = p.state === PState.QUIETED ? Math.max(0, 1 - p.quietT / 1.5) : 1;
    // glass: a deeper, more saturated flame colour than the light itself (AgX tone mapping bleaches bright
    // emissive toward white; this keeps the glass reading as warm amber)
    const gl = b.u.uGlow.value.setRGB(p.lantern[0], p.lantern[1], p.lantern[2], THREE.SRGBColorSpace);
    gl.setRGB(gl.r, gl.g * 0.62, gl.b * 0.2).multiplyScalar((0.3 + e * 0.32) * ge);
    this.col.setRGB(p.lantern[0], p.lantern[1], p.lantern[2], THREE.SRGBColorSpace).multiplyScalar(0.55 * ge * (0.4 + e * 0.35));
    this.glows.add(p.lanternPos, this.col, p.role === Role.LAMPBEARER ? 1.6 : 1.15);
  }
}
