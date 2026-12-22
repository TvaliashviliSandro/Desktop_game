// The pilgrims' bodies: small robed, hooded lantern-carrying wizards built from a handful of procedural
// parts (robe, trim, sleeves, a hat or hood per role, face, eyes, boots, staff, hanging lantern, the elder's
// beard). Every part is ONE InstancedMesh shared by all pilgrims, coloured per instance (their LOOKS robe /
// hood / trim), so the whole group costs ~14 draw calls whatever its size. The pose is procedural (walk
// cycle, bob, lean, sleeve swing, swinging lantern, singing with the staff raised) like pilgrim.gd _animate,
// standing in for the baked ozz clips; quieted pilgrims sink into the ground (pilgrim.gd tween).
//
// Each lantern glass also gets a soft additive glow sprite (THREE.Points, one draw call) with a minimum
// on-screen size so the group stays readable on a phone at any zoom.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LOOKS, PState, Role, type Pilgrim } from './Pilgrim';

const MAX = 48;
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const srgb = (c: readonly number[]): THREE.Color => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);

// ------------------------------------------------------------------ geometry (model faces -Z, feet at y=0)

function lathe(profile: [number, number][], segs = 14): THREE.BufferGeometry {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segs);
}

function robeGeo(): THREE.BufferGeometry {
  const g = lathe([[0.0, 0.06], [0.36, 0.05], [0.37, 0.1], [0.33, 0.35], [0.28, 0.62], [0.22, 0.9], [0.2, 1.02], [0.12, 1.12], [0.0, 1.14]], 16);
  // gentle folds: push vertices in and out around the hem
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x);
    const k = 1 + 0.06 * Math.sin(a * 7) * (1 - Math.min(1, y / 0.9));
    p.setXYZ(i, x * k, y, z * k);
  }
  g.computeVertexNormals();
  return g;
}

function trimGeo(): THREE.BufferGeometry {
  const hem = new THREE.TorusGeometry(0.365, 0.028, 5, 18).rotateX(Math.PI / 2).translate(0, 0.08, 0);
  const belt = new THREE.TorusGeometry(0.275, 0.03, 5, 16).rotateX(Math.PI / 2).translate(0, 0.62, 0);
  const collar = new THREE.TorusGeometry(0.15, 0.035, 5, 14).rotateX(Math.PI / 2).translate(0, 1.1, 0);
  const sash = new THREE.BoxGeometry(0.06, 0.3, 0.03).translate(0.12, 0.47, -0.27).rotateY(0.1);
  return mergeGeometries([hem, belt, collar, sash])!;
}

/** a bell sleeve hanging from the shoulder pivot (origin), pointing down */
function sleeveGeo(): THREE.BufferGeometry {
  const g = lathe([[0.0, 0.0], [0.07, 0.0], [0.09, -0.2], [0.13, -0.42], [0.0, -0.4]], 10);
  const hand = new THREE.SphereGeometry(0.055, 8, 6).translate(0, -0.44, 0);
  // hands are skin-coloured: keep them in their own geometry group? simpler: a slightly darker cuff
  return mergeGeometries([g, hand])!;
}

/** Headwear per role, origin at the neck (head centre at y≈0.14). */
function hoodGeo(role: Role): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  switch (role) {
    case Role.WANDERER: {
      // deep pointed cowl, tip falling back
      parts.push(new THREE.SphereGeometry(0.2, 14, 10).scale(1, 1.1, 1.05).translate(0, 0.15, 0.01));
      parts.push(new THREE.ConeGeometry(0.13, 0.36, 10).rotateX(-1.1).translate(0, 0.3, 0.2));
      parts.push(new THREE.CylinderGeometry(0.17, 0.24, 0.12, 14).translate(0, -0.02, 0)); // mantle
      break;
    }
    case Role.LAMPBEARER: {
      // tall wizard hat with a wide brim over a small hood
      parts.push(new THREE.SphereGeometry(0.18, 14, 10).translate(0, 0.14, 0.01));
      parts.push(new THREE.CylinderGeometry(0.36, 0.36, 0.03, 20).translate(0, 0.27, 0));
      parts.push(new THREE.ConeGeometry(0.17, 0.52, 14).translate(0, 0.54, 0.02).rotateX(0.12));
      parts.push(new THREE.ConeGeometry(0.07, 0.2, 8).rotateX(0.9).translate(0, 0.84, 0.13)); // bent tip
      break;
    }
    case Role.SCOUT: {
      // short hood + a wide, low ranger's hat with a feather
      parts.push(new THREE.SphereGeometry(0.18, 14, 10).translate(0, 0.14, 0.01));
      parts.push(new THREE.CylinderGeometry(0.31, 0.33, 0.04, 16).translate(0, 0.25, 0).rotateX(-0.12));
      parts.push(new THREE.CylinderGeometry(0.12, 0.17, 0.17, 12).translate(0, 0.34, 0).rotateX(-0.12));
      parts.push(new THREE.ConeGeometry(0.03, 0.34, 5).rotateZ(-0.9).translate(0.22, 0.42, 0.04)); // feather
      break;
    }
    case Role.ELDER: {
      // very tall crooked hat (two bends)
      parts.push(new THREE.SphereGeometry(0.18, 14, 10).translate(0, 0.14, 0.01));
      parts.push(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 18).translate(0, 0.26, 0));
      parts.push(new THREE.CylinderGeometry(0.1, 0.17, 0.34, 12).translate(0, 0.44, 0));
      parts.push(new THREE.CylinderGeometry(0.05, 0.1, 0.28, 10).rotateX(0.45).translate(0, 0.72, 0.06));
      parts.push(new THREE.ConeGeometry(0.05, 0.24, 8).rotateX(1.2).translate(0, 0.86, 0.23));
      break;
    }
    case Role.CHILD: {
      // big round hood with a pompom (reads as small and young)
      parts.push(new THREE.SphereGeometry(0.22, 14, 10).scale(1, 1, 1.02).translate(0, 0.15, 0.01));
      parts.push(new THREE.SphereGeometry(0.075, 8, 6).translate(0, 0.39, 0.05));
      parts.push(new THREE.SphereGeometry(0.06, 8, 6).translate(-0.15, 0.31, 0.02)); // ears
      parts.push(new THREE.SphereGeometry(0.06, 8, 6).translate(0.15, 0.31, 0.02));
      break;
    }
  }
  return mergeGeometries(parts.map((g) => g.index ? g.toNonIndexed() : g))!;
}

function faceGeo(): THREE.BufferGeometry {
  return new THREE.SphereGeometry(0.13, 12, 8).scale(1, 1.05, 0.6).translate(0, 0.12, -0.12);
}

function eyesGeo(): THREE.BufferGeometry {
  const l = new THREE.SphereGeometry(0.022, 6, 4).translate(-0.05, 0.14, -0.19);
  const r = new THREE.SphereGeometry(0.022, 6, 4).translate(0.05, 0.14, -0.19);
  return mergeGeometries([l, r])!;
}

function beardGeo(): THREE.BufferGeometry {
  return new THREE.ConeGeometry(0.1, 0.34, 10).rotateX(Math.PI).translate(0, -0.06, -0.16).rotateX(-0.15);
}

function footGeo(): THREE.BufferGeometry {
  return new THREE.BoxGeometry(0.12, 0.09, 0.22).translate(0, 0.045, -0.03);
}

/** staff with a crook at the top; origin at the hand grip (y = 0), base at y = -0.95 */
function staffGeo(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.022, 0.028, 1.75, 6).translate(0, -0.075, 0);
  const crook = new THREE.TorusGeometry(0.09, 0.022, 5, 10, Math.PI * 1.2).rotateY(Math.PI / 2).translate(0, 0.86, -0.09);
  return mergeGeometries([pole.toNonIndexed(), crook.toNonIndexed()])!;
}

/** lantern hanging from its ring, origin at the hook */
function glassGeo(): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(0.07, 0.085, 0.17, 6).translate(0, -0.15, 0);
}

function capGeo(): THREE.BufferGeometry {
  const top = new THREE.ConeGeometry(0.1, 0.07, 6).translate(0, -0.035, 0);
  const base = new THREE.CylinderGeometry(0.09, 0.08, 0.03, 6).translate(0, -0.25, 0);
  const ring = new THREE.TorusGeometry(0.03, 0.008, 4, 8).translate(0, 0.01, 0);
  return mergeGeometries([top.toNonIndexed(), base.toNonIndexed(), ring.toNonIndexed()])!;
}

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

type PartName = 'robe' | 'trim' | 'sleeve' | 'face' | 'eyes' | 'feet' | 'staff' | 'glass' | 'cap' | 'beard' | 'hood0' | 'hood1' | 'hood2' | 'hood3' | 'hood4';

export class PilgrimRenderer {
  readonly root = new THREE.Group();
  readonly glows = new Glows();
  private parts = new Map<PartName, THREE.InstancedMesh>();
  private counts = new Map<PartName, number>();
  private m = new THREE.Matrix4();
  private rootM = new THREE.Matrix4();
  private bodyM = new THREE.Matrix4();
  private headM = new THREE.Matrix4();
  private handM = new THREE.Matrix4();
  private tmpM = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private col = new THREE.Color();
  private robeCols: THREE.Color[];
  private hoodCols: THREE.Color[];
  private trimCols: THREE.Color[];
  private skinCols: THREE.Color[];
  private interp = new THREE.Vector3();

  constructor() {
    const cloth = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
    // pilgrim.gd cloth: rim 0.4, rim_tint 0.25 — a lit edge keeps dark robes and hoods readable at night
    cloth.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float rimF = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 2.5);
        totalEmissiveRadiance += mix(diffuseColor.rgb, vec3(0.55, 0.6, 0.75), 0.35) * (0.05 + rimF * 0.5);`);
    };
    const dark = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.02, 0.02, 0.03, THREE.SRGBColorSpace), roughness: 1 });
    const boots = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.12, 0.1, 0.09, THREE.SRGBColorSpace), roughness: 0.9 });
    const wood = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.3, 0.2, 0.12, THREE.SRGBColorSpace), roughness: 0.85 });
    const iron = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.12, 0.11, 0.1, THREE.SRGBColorSpace), roughness: 0.5, metalness: 0.5 });
    const glow = new THREE.MeshBasicMaterial({ color: 0xffffff }); // lantern glass: instance colour × 1.6 (hdr-ish)
    const eyes = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.95, 0.85, 0.6, THREE.SRGBColorSpace) });
    const beard = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.82, 0.8, 0.76, THREE.SRGBColorSpace), roughness: 1 });
    const add = (name: PartName, geo: THREE.BufferGeometry, mat: THREE.Material, perPilgrim: number, colored: boolean): void => {
      const im = new THREE.InstancedMesh(geo, mat, MAX * perPilgrim);
      if (colored) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * perPilgrim * 3).fill(1), 3);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.count = 1; // one hidden instance: the program compiles with the scene, not when the first pilgrim spawns
      im.setMatrixAt(0, HIDDEN);
      this.parts.set(name, im);
      this.root.add(im);
    };
    add('robe', robeGeo(), cloth, 1, true);
    add('trim', trimGeo(), cloth, 1, true);
    add('sleeve', sleeveGeo(), cloth, 2, true);
    for (let r = 0; r < 5; r++) add(`hood${r}` as PartName, hoodGeo(r as Role), cloth, 1, true);
    add('face', faceGeo(), dark, 1, false);
    add('eyes', eyesGeo(), eyes, 1, false);
    add('beard', beardGeo(), beard, 1, false);
    add('feet', footGeo(), boots, 2, false);
    add('staff', staffGeo(), wood, 1, false);
    add('glass', glassGeo(), glow, 1, true);
    add('cap', capGeo(), iron, 1, false);
    this.root.add(this.glows.points);
    this.robeCols = LOOKS.map((l) => srgb(l[0]));
    this.hoodCols = LOOKS.map((l) => srgb(l[1]));
    this.trimCols = LOOKS.map((l) => srgb(l[2]));
    this.skinCols = LOOKS.map((l) => srgb([0.55, 0.45, 0.38]).lerp(srgb([0.38, 0.27, 0.2]), l[3]));
    void this.skinCols;
  }

  private put(name: PartName, m: THREE.Matrix4, c?: THREE.Color): void {
    const im = this.parts.get(name)!;
    const i = this.counts.get(name) ?? 0;
    if (i >= im.instanceMatrix.count) return;
    im.setMatrixAt(i, m);
    if (c && im.instanceColor) im.setColorAt(i, c);
    this.counts.set(name, i + 1);
  }

  /** Height scale like pilgrim.gd: (0.72 + look.h * 0.18) of a 1.75 m figure, children 0.6. Our model is
   *  ~1.75 m to the hood top at scale 1. A touch larger overall so they read on a phone. */
  static scaleOf(p: Pilgrim): number {
    const h = LOOKS[p.look % LOOKS.length][3];
    return (p.role === Role.CHILD ? 0.62 : 0.74 + h * 0.18) * 1.1;
  }

  /** Pose and draw every pilgrim (alpha interpolates between fixed steps). Also fills p.lanternPos. */
  update(pilgrims: Pilgrim[], alpha: number, time: number): void {
    this.counts.clear();
    this.glows.begin();
    for (const p of pilgrims) this.pose(p, alpha, time);
    for (const [name, im] of this.parts) {
      const n = this.counts.get(name) ?? 0;
      if (n === 0) {
        im.setMatrixAt(0, HIDDEN);
        im.count = 1;
      } else im.count = n;
      im.instanceMatrix.clearUpdateRanges();
      im.instanceMatrix.addUpdateRange(0, Math.max(1, n) * 16);
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) {
        im.instanceColor.clearUpdateRanges();
        im.instanceColor.addUpdateRange(0, Math.max(1, n) * 3);
        im.instanceColor.needsUpdate = true;
      }
    }
    // (glows.end() is called by the owner once guide lanterns and ghosts have added theirs)
  }

  private pose(p: Pilgrim, alpha: number, time: number): void {
    const look = p.look % LOOKS.length;
    const a = p.anim;
    const pos = this.interp.lerpVectors(p.prevPosition, p.position, alpha);
    p.renderPos.copy(pos);
    let sc = PilgrimRenderer.scaleOf(p);
    let squash = 1;
    if (p.state === PState.QUIETED) {
      // pilgrim.gd: light fades over 1.5 s, the body sinks flat over 2 s
      const t = Math.min(1, p.quietT / 2);
      squash = 1 - 0.95 * t;
      if (p.quietT > 2.2) return;
    }
    const moving = a.speed > 0.2;
    const ph = p.walkPhase;
    const s = Math.sin(ph);
    const amp = moving ? 1 : 0;
    const singing = p.state === PState.SING;
    const breathe = Math.sin(time * 1.7 + p.id) * 0.008;

    this.q.setFromEuler(this.e.set(0, p.yaw, 0));
    this.rootM.compose(pos, this.q, this.s.set(sc, sc * squash, sc));
    // body: bob + lean (cloak.rotation.x)
    const bob = Math.abs(Math.cos(ph)) * 0.03 * amp + breathe;
    this.tmpM.compose(this.v.set(0, bob, 0), this.q.setFromEuler(this.e.set(a.lean, 0, Math.sin(ph) * 0.03 * amp)), this.s.set(1, 1, 1));
    this.bodyM.multiplyMatrices(this.rootM, this.tmpM);
    this.put('robe', this.bodyM, this.robeCols[look]);
    this.put('trim', this.bodyM, this.trimCols[look]);
    // head: on the shoulders, looks up and sways while singing
    const hy = 1.08 + Math.abs(Math.cos(ph)) * 0.008 * amp;
    const tilt = singing ? 0.28 + Math.sin(time * 2 + p.targetOffset.x) * 0.05 : a.lean * 0.4;
    const sway = singing ? Math.sin(time * 1.4 + p.id) * 0.12 : 0;
    this.tmpM.compose(this.v.set(0, hy, 0), this.q.setFromEuler(this.e.set(tilt, sway, sway * 0.4)), this.s.set(1, 1, 1));
    this.headM.multiplyMatrices(this.bodyM, this.tmpM);
    this.put(`hood${p.role}` as PartName, this.headM, this.hoodCols[look]);
    this.put('face', this.headM);
    this.put('eyes', this.headM);
    if (p.role === Role.ELDER) this.put('beard', this.headM);
    // sleeves: the left swings with the walk, the right holds the staff forward
    this.tmpM.compose(this.v.set(-0.2, 0.98, 0), this.q.setFromEuler(this.e.set(-s * 0.45 * amp + (singing ? -0.3 : 0), 0, -0.18)), this.s.set(1, 1, 1));
    this.m.multiplyMatrices(this.bodyM, this.tmpM);
    this.put('sleeve', this.m, this.robeCols[look]);
    const armX = -0.55 + a.staffX * 1.4;
    this.tmpM.compose(this.v.set(0.2, 0.98, 0), this.q.setFromEuler(this.e.set(armX + s * 0.08 * amp, 0, 0.22)), this.s.set(1, 1, 1));
    this.m.multiplyMatrices(this.bodyM, this.tmpM);
    this.put('sleeve', this.m, this.robeCols[look]);
    // hand position = end of the right sleeve; the staff stands upright from it (staff.rotation like Godot)
    this.handM.multiplyMatrices(this.m, this.tmpM.makeTranslation(0, -0.44, 0));
    // undo the arm's rotation so the staff stays near vertical, then apply the staff's own tilt
    this.v.setFromMatrixPosition(this.handM);
    this.q.setFromEuler(this.e.set(a.staffX + Math.sin(ph * 0.5) * 0.03 * amp, p.yaw, Math.sin(ph * 0.5) * 0.06 * amp, 'YXZ'));
    this.handM.compose(this.v, this.q, this.s.set(sc, sc * squash, sc));
    this.put('staff', this.handM);
    // lantern hanging from the crook: a pendulum swinging with the walk
    this.tmpM.makeTranslation(0, 0.86, -0.2);
    this.m.multiplyMatrices(this.handM, this.tmpM);
    const swingX = Math.sin(ph) * 0.35 * amp + Math.sin(time * 2.3 + p.id) * 0.05 - a.staffX * 0.9;
    const swingZ = Math.cos(ph * 0.5) * 0.12 * amp;
    this.tmpM.makeRotationFromEuler(this.e.set(swingX, 0, swingZ));
    this.m.multiply(this.tmpM);
    const e = Math.max(0, a.lightEnergy);
    const lc = this.col.setRGB(p.lantern[0], p.lantern[1], p.lantern[2], THREE.SRGBColorSpace).multiplyScalar(0.5 + e * 0.5);
    this.put('glass', this.m, lc);
    this.put('cap', this.m);
    // glass centre in world space
    p.lanternPos.set(0, -0.15, 0).applyMatrix4(this.m);
    const ge = p.state === PState.QUIETED ? Math.max(0, 1 - p.quietT / 1.5) : 1;
    this.col.setRGB(p.lantern[0], p.lantern[1], p.lantern[2], THREE.SRGBColorSpace).multiplyScalar(0.55 * ge * (0.4 + e * 0.35));
    this.glows.add(p.lanternPos, this.col, p.role === Role.LAMPBEARER ? 1.6 : 1.15);
    // boots
    for (const side of [-1, 1]) {
      const fs = side < 0 ? s : -s;
      this.tmpM.compose(this.v.set(0.11 * side, 0.0 + Math.max(0, fs) * 0.07 * amp, fs * 0.16 * amp), this.q.identity(), this.s.set(1, 1, 1));
      this.m.multiplyMatrices(this.rootM, this.tmpM);
      this.put('feet', this.m);
    }
  }
}
