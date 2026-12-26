// The pilgrims' bodies: rigged, animated low-poly wizards from the KayKit Adventurers pack (CC0, Kay Lousberg;
// public/models/LICENSE-KayKit.txt). scripts/build-wizards.mjs packs the Mage rig, its clips and a few borrowed
// parts (the Rogue's hood, the Barbarian's bearded head) into public/models/wizards.glb with the palette texture
// baked into vertex colours; the colour alpha carries a REGION code that the shader below recolours per pilgrim
// with their LOOKS (robe, hood, trim) so the group has variety.
//
// Per role, the parts (plus procedural props: lanterns, walking sticks, a pack, a beanie, a bent or crooked
// hat) are merged into ONE skinned geometry on one skeleton, so a pilgrim is one draw call. The lantern hangs
// from an extra bone that the renderer swings as a pendulum.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Role } from '../Pilgrim';

// region codes (keep in sync with scripts/build-wizards.mjs)
export const enum Region { KEEP = 0, ROBE = 1, ROBE_DARK = 2, HOOD = 3, TRIM = 4, HAIR = 5, CAPE = 6, SKIN = 7, GLOW = 8, WOOD = 9, IRON = 10 }

/** Model units → metres at pilgrim scale 1 (the Mage's head top is ~2.45 units; ours should be ~1.75 m). */
export const MODEL_SCALE = 0.78;
/** Running_A: ground speed of the planted foot (model units / s at scale 1: the foot is down for only ~10 % of
 *  the cycle and sweeps back fast) and its left-foot-forward phase */
export const RUN_SPEED = 3.3;
export const RUN_PHASE0 = 0;

export interface RoleTemplate {
  role: Role;
  group: THREE.Group;
  mesh: THREE.SkinnedMesh;
  /** name of the lantern pendulum bone, its parent, and the glass centre in the bone's frame (model units) */
  lanternBone: string;
  glassOffset: THREE.Vector3;
  /** pendulum length in model units */
  lanternLen: number;
  idleClip: string;
  walkClip: string;
  /** ground speed of the walk clip at 1x (model units / s) */
  walkSpeed: number;
  /** normalized time of the walk clip where the left foot is furthest forward (walk ↔ run phase sync) */
  walkPhase0: number;
  singClip: string;
}

export interface WizardAssets {
  templates: RoleTemplate[];
  clips: Map<string, THREE.AnimationClip>;
}

// ------------------------------------------------------------------ geometry helpers

type Geo = THREE.BufferGeometry;

/** A plain (Float32, indexed) part with every attribute the merged body needs. */
function finish(g: Geo, region: Region, rgb: [number, number, number] = [0.5, 0.5, 0.5]): Geo {
  const ng = g;
  const n = ng.attributes.position.count;
  const col = new Float32Array(n * 4);
  // fixed colours are given in sRGB (vertex colours are linear); recoloured regions keep a neutral 0.5 shade
  const c = region === Region.KEEP || region >= Region.WOOD ? new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace) : new THREE.Color(rgb[0], rgb[1], rgb[2]);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b, (region + 0.5) / 16], i * 4);
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', ng.attributes.position.clone());
  out.setAttribute('normal', ng.attributes.normal.clone());
  out.setAttribute('color', new THREE.BufferAttribute(col, 4));
  if (ng.index) out.setIndex(ng.index.clone());
  else out.setIndex([...Array(n).keys()]);
  return out;
}

/** Copy attributes into fresh Float32 arrays, applying a matrix (positions + normals). */
function plain(g: Geo, m: THREE.Matrix4): Geo {
  const n = g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 4);
  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  const pa = g.attributes.position, na = g.attributes.normal, ca = g.attributes.color;
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pa, i).applyMatrix4(m);
    pos.set([v.x, v.y, v.z], i * 3);
    v.fromBufferAttribute(na, i).applyMatrix3(nm).normalize();
    nor.set([v.x, v.y, v.z], i * 3);
    if (ca) col.set([ca.getX(i), ca.getY(i), ca.getZ(i), ca.itemSize > 3 ? ca.getW(i) : 0.5 / 16], i * 4);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 4));
  out.setIndex(g.index ? Array.from(g.index.array) : [...Array(n).keys()]);
  return out;
}

/** Rigidly bind a (world rest-space) geometry to one bone. */
function rigid(g: Geo, bone: number): Geo {
  const n = g.attributes.position.count;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { si[i * 4] = bone; sw[i * 4] = 1; }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  return g;
}

const cyl = (rt: number, rb: number, h: number, seg = 6): Geo => new THREE.CylinderGeometry(rt, rb, h, seg, 1);

// ------------------------------------------------------------------ procedural props (model units, upright)

/** A hanging lantern, hook at the origin, hanging down -Y. Returns the geometry and the glass centre. */
function lanternGeo(size: number): { geo: Geo; glass: THREE.Vector3; len: number } {
  const s = size;
  const iron: [number, number, number] = [0.09, 0.08, 0.075];
  const brass: [number, number, number] = [0.42, 0.3, 0.14];
  const parts: Geo[] = [];
  parts.push(finish(new THREE.TorusGeometry(0.05 * s, 0.012 * s, 4, 8).translate(0, -0.05 * s, 0), Region.KEEP, iron));
  parts.push(finish(new THREE.ConeGeometry(0.13 * s, 0.1 * s, 6).translate(0, -0.14 * s, 0), Region.KEEP, brass));
  parts.push(finish(cyl(0.1 * s, 0.1 * s, 0.03 * s).translate(0, -0.2 * s, 0), Region.KEEP, iron));
  parts.push(finish(cyl(0.085 * s, 0.1 * s, 0.22 * s, 6).translate(0, -0.32 * s, 0), Region.GLOW));
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.5;
    parts.push(finish(new THREE.BoxGeometry(0.02 * s, 0.24 * s, 0.02 * s).translate(Math.cos(a) * 0.1 * s, -0.32 * s, Math.sin(a) * 0.1 * s), Region.KEEP, iron));
  }
  parts.push(finish(cyl(0.11 * s, 0.09 * s, 0.05 * s).translate(0, -0.455 * s, 0), Region.KEEP, brass));
  return { geo: mergeGeometries(parts.map((p) => p.toNonIndexed()))!, glass: new THREE.Vector3(0, -0.32 * s, 0), len: 0.32 * s };
}

/** A gnarled walking stick (grip at the origin, along +Y), optionally with a crook at the top. */
function stickGeo(len: number, below: number, r: number, crook: boolean): Geo {
  const wood: [number, number, number] = [0.33, 0.22, 0.13];
  const parts: Geo[] = [];
  const segs = 4;
  let y = -below, x = 0;
  const step = len / segs;
  for (let i = 0; i < segs; i++) {
    const nx = (i % 2 ? 0.02 : -0.02) * len * 0.1;
    const g = cyl(r * (1 - i * 0.08), r * (1.05 - i * 0.08), step * 1.04, 6);
    const dx = nx - x;
    g.rotateZ(-Math.atan2(dx, step)).translate((x + nx) / 2, y + step / 2, 0);
    parts.push(finish(g, Region.WOOD, wood));
    x = nx; y += step;
  }
  parts.push(finish(new THREE.SphereGeometry(r * 1.5, 6, 4).translate(x, y, 0), Region.WOOD, wood));
  if (crook) {
    const t = new THREE.TorusGeometry(0.16, r * 0.9, 4, 8, Math.PI * 1.15).rotateY(Math.PI / 2).translate(x, y, 0.16);
    parts.push(finish(t, Region.WOOD, wood));
  }
  return mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
}

/** Bedroll + pack for the wanderer, centred on the back (origin = chest, back is -Z in model space). */
function packGeo(): Geo {
  const leather: [number, number, number] = [0.36, 0.24, 0.14];
  const roll: [number, number, number] = [0.55, 0.47, 0.36];
  const strap: [number, number, number] = [0.2, 0.13, 0.08];
  const parts: Geo[] = [];
  parts.push(finish(new THREE.BoxGeometry(0.5, 0.55, 0.28, 1, 1, 1).translate(0, 0.0, -0.42), Region.KEEP, leather));
  parts.push(finish(new THREE.BoxGeometry(0.52, 0.14, 0.3).translate(0, 0.28, -0.42), Region.TRIM));
  parts.push(finish(cyl(0.13, 0.13, 0.7, 8).rotateZ(Math.PI / 2).translate(0, 0.4, -0.42), Region.KEEP, roll));
  parts.push(finish(new THREE.BoxGeometry(0.06, 0.6, 0.05).translate(-0.18, 0.05, -0.27), Region.KEEP, strap));
  parts.push(finish(new THREE.BoxGeometry(0.06, 0.6, 0.05).translate(0.18, 0.05, -0.27), Region.KEEP, strap));
  parts.push(finish(cyl(0.05, 0.05, 0.12, 6).translate(0.29, -0.12, -0.4), Region.KEEP, [0.5, 0.45, 0.4])); // tin cup
  return mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
}

/** Bend (and optionally stretch) a cone: points above y0 lean back (-Z) and droop. */
function bendPoint(v: THREE.Vector3, y0: number, h: number, cx: number, cz: number, stretch: number, bend: number, droop: number): void {
  if (v.y <= y0) return;
  const t = Math.min(1.2, (v.y - y0) / h);
  const t2 = t * t;
  // narrow the stretched cone a little so it stays elegant, then curl the tip back and down
  const shrink = 1 - 0.12 * t * (stretch - 1);
  v.x = cx + (v.x - cx) * shrink;
  v.z = cz + (v.z - cz) * shrink - bend * t2 * t * h;
  v.y = y0 + (v.y - y0) * stretch - droop * t2 * t2 * h * stretch;
}

function bendGeo(g: Geo, y0: number, h: number, cx: number, cz: number, stretch: number, bend: number, droop: number): void {
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    bendPoint(v.fromBufferAttribute(p, i), y0, h, cx, cz, stretch, bend, droop);
    p.setXYZ(i, v.x, v.y, v.z);
  }
}

/** The Mage hat with its cone stretched / bent / drooping (the brim stays). */
function bendHat(g: Geo, stretch: number, bend: number, droop: number): void {
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  const y0 = bb.min.y + (bb.max.y - bb.min.y) * 0.32;
  bendGeo(g, y0, bb.max.y - y0, (bb.min.x + bb.max.x) / 2, (bb.min.z + bb.max.z) / 2, stretch, bend, droop);
  g.computeVertexNormals();
}

/** The child's floppy knitted cap: a soft cone curling back, a rolled brim and a pompom (origin = cap base). */
function childCapGeo(r: number, h: number): Geo {
  const prof: THREE.Vector2[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    prof.push(new THREE.Vector2(r * (1 - t) ** 1.25 * (1 + 0.08 * Math.sin(t * Math.PI)), t * h));
  }
  const cone = new THREE.LatheGeometry(prof, 10);
  bendGeo(cone, h * 0.15, h * 0.85, 0, 0, 1, 0.75, 0.55);
  cone.computeVertexNormals();
  const tip = new THREE.Vector3(0, h, 0);
  bendPoint(tip, h * 0.15, h * 0.85, 0, 0, 1, 0.75, 0.55);
  return mergeGeometries([
    finish(cone, Region.HOOD).toNonIndexed(),
    finish(new THREE.TorusGeometry(r * 1.0, r * 0.16, 5, 14).rotateX(Math.PI / 2).translate(0, r * 0.05, 0), Region.TRIM).toNonIndexed(),
    finish(new THREE.IcosahedronGeometry(r * 0.26, 1).translate(tip.x, tip.y, tip.z), Region.TRIM).toNonIndexed(),
  ])!;
}

/** A flared robe skirt below the tunic's hem, skinned so the hem follows the legs (lathe, open at the bottom). */
function skirtGeo(yTop: number, yBot: number, rTop: number, rBot: number, hips: number, legL: number, legR: number): Geo {
  const prof: THREE.Vector2[] = [];
  const n = 5;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    prof.push(new THREE.Vector2(rTop + (rBot - rTop) * t ** 1.4, yTop + (yBot - yTop) * t));
  }
  const robe = new THREE.LatheGeometry(prof.slice().reverse(), 16);
  // a hem band (trim colour) and an inner face so the open bottom never shows a hole
  const band = new THREE.LatheGeometry([new THREE.Vector2(rBot * 1.02, yBot + 0.07), new THREE.Vector2(rBot * 1.05, yBot), new THREE.Vector2(rBot * 0.97, yBot - 0.005)].reverse(), 16);
  const g = mergeGeometries([finish(robe, Region.ROBE).toNonIndexed(), finish(band, Region.TRIM).toNonIndexed()])!;
  // folds
  const p = g.attributes.position as THREE.BufferAttribute;
  const cnt = p.count;
  const si = new Uint16Array(cnt * 4), sw = new Float32Array(cnt * 4);
  for (let i = 0; i < cnt; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x);
    const t = THREE.MathUtils.clamp((yTop - y) / (yTop - yBot), 0, 1);
    const k = 1 + 0.07 * Math.sin(a * 8) * t;
    p.setXYZ(i, x * k, y, z * k);
    // weight: hips at the waist; towards the hem the legs take over (by side)
    const side = THREE.MathUtils.clamp(x / (rBot * 0.7), -1, 1);
    const legW = t * t * 0.75;
    si[i * 4] = hips; sw[i * 4] = 1 - legW;
    si[i * 4 + 1] = legL; sw[i * 4 + 1] = legW * (0.5 + side * 0.5);
    si[i * 4 + 2] = legR; sw[i * 4 + 2] = legW * (0.5 - side * 0.5);
  }
  g.computeVertexNormals();
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  return g;
}

// ------------------------------------------------------------------ material

export interface WizardUniforms {
  uRobe: { value: THREE.Color };
  uHood: { value: THREE.Color };
  uTrim: { value: THREE.Color };
  uHair: { value: THREE.Color };
  uCape: { value: THREE.Color };
  uSkin: { value: THREE.Color };
  uGlow: { value: THREE.Color };
  uDim: { value: number };
}

export function newUniforms(): WizardUniforms {
  return {
    uRobe: { value: new THREE.Color(0.3, 0.2, 0.4) }, uHood: { value: new THREE.Color(0.3, 0.2, 0.4) },
    uTrim: { value: new THREE.Color(0.7, 0.5, 0.2) }, uHair: { value: new THREE.Color(0.1, 0.07, 0.05) },
    uCape: { value: new THREE.Color(0.3, 0.1, 0.2) }, uSkin: { value: new THREE.Color(0.8, 0.55, 0.42) },
    uGlow: { value: new THREE.Color(1, 0.7, 0.3) }, uDim: { value: 1 },
  };
}

function wizardCompile(this: THREE.Material, sh: THREE.WebGLProgramParametersWithUniforms): void {
  const u = (this.userData as { u: WizardUniforms }).u;
  Object.assign(sh.uniforms, u);
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform vec3 uRobe, uHood, uTrim, uHair, uCape, uSkin, uGlow;
      uniform float uDim;`)
    .replace('#include <color_fragment>', `
      float region = floor(vColor.a * 16.0);
      vec3 base = vColor.rgb;
      if (region > 0.5 && region < 8.5) {
        vec3 tint = region < 1.5 ? uRobe : region < 2.5 ? uRobe * 0.42 : region < 3.5 ? uHood : region < 4.5 ? uTrim
          : region < 5.5 ? uHair : region < 6.5 ? uCape : region < 7.5 ? uSkin : vec3(0.05);
        base = tint * vColor.rgb * 2.0;
      }
      diffuseColor.rgb *= base * uDim;`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      // pilgrim.gd cloth: a soft cool rim keeps dark robes readable at night
      float rimF = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 2.5);
      totalEmissiveRadiance += mix(diffuseColor.rgb, vec3(0.55, 0.6, 0.75), 0.35) * (0.05 + rimF * 0.45);
      if (region > 7.5 && region < 8.5) totalEmissiveRadiance += uGlow;`);
}

export function wizardMaterial(u: WizardUniforms, transparent: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0, vertexColors: true, transparent });
  m.userData.u = u;
  m.onBeforeCompile = wizardCompile;
  return m;
}

// ------------------------------------------------------------------ loading + role assembly

const sane = (s: string): string => THREE.PropertyBinding.sanitizeNodeName(s);

export async function loadWizards(url: string): Promise<WizardAssets> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  const scene = gltf.scene;
  const clips = new Map(gltf.animations.map((c) => [c.name, c]));
  // 'StaffIdle': the KayKit idles hold a staff sideways or upside down; keep Idle's body and breathing but
  // let the right arm hold the staff upright, planted like the first frame of Walking_A
  {
    const arm = ['upperarm.r', 'lowerarm.r', 'wrist.r', 'hand.r', 'handslot.r'].map((n) => THREE.PropertyBinding.sanitizeNodeName(n) + '.');
    const isArm = (t: THREE.KeyframeTrack): boolean => arm.some((a) => t.name.startsWith(a));
    const idle = clips.get('Idle')!, walk = clips.get('Walking_A')!;
    const hold = walk.tracks.filter(isArm).map((t) => {
      const T = t.constructor as new (name: string, times: number[], values: number[]) => THREE.KeyframeTrack;
      const n = t.getValueSize();
      return new T(t.name, [0], Array.from(t.values.slice(0, n)));
    });
    clips.set('StaffIdle', new THREE.AnimationClip('StaffIdle', idle.duration, [...idle.tracks.filter((t) => !isArm(t)), ...hold]));
  }

  let skeleton: THREE.Skeleton | null = null;
  scene.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh && !skeleton) skeleton = (o as THREE.SkinnedMesh).skeleton;
  });
  const skel = skeleton as unknown as THREE.Skeleton;
  // (no skel.pose(): gltfpack folds the dequantisation into the inverse bind matrices; the nodes hold the rest pose)
  scene.updateMatrixWorld(true);
  const boneIndex = new Map(skel.bones.map((b, i) => [b.name, i]));
  const bone = (name: string): THREE.Bone => skel.bones[boneIndex.get(sane(name))!];

  /** world rest-space geometry of a named part (the named node's mesh child), skin indices remapped */
  const partCache = new Map<string, Geo>();
  const part = (name: string): Geo => {
    const cached = partCache.get(name);
    if (cached) return cached.clone();
    const node = scene.getObjectByName(sane(name))!;
    let mesh: THREE.Mesh | null = null;
    node.traverse((o) => { if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh; });
    const m = mesh as unknown as THREE.Mesh;
    let g: Geo;
    if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
      const sm = m as THREE.SkinnedMesh;
      // CPU-skin at the rest pose → world space (exactly what three draws)
      const src = sm.geometry;
      const n = src.attributes.position.count;
      const tmp = new THREE.BufferGeometry();
      const pos = new Float32Array(n * 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        v.fromBufferAttribute(src.attributes.position, i);
        sm.applyBoneTransform(i, v);
        v.applyMatrix4(sm.matrixWorld);
        pos.set([v.x, v.y, v.z], i * 3);
      }
      tmp.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      tmp.setAttribute('normal', src.attributes.normal);
      tmp.setAttribute('color', src.attributes.color);
      tmp.setIndex(src.index);
      const nm = new THREE.Matrix4().extractRotation(sm.matrixWorld);
      g = plain(tmp, new THREE.Matrix4());
      // normals: rotate only (rest pose skinning is the identity)
      const na = g.attributes.normal as THREE.BufferAttribute;
      const nv = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        nv.fromBufferAttribute(src.attributes.normal, i).applyMatrix4(nm).normalize();
        na.setXYZ(i, nv.x, nv.y, nv.z);
      }
      const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      const ia = src.attributes.skinIndex, wa = src.attributes.skinWeight;
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 4; k++) {
          const j = ia.getComponent(i, k);
          si[i * 4 + k] = boneIndex.get(sm.skeleton.bones[j].name) ?? 0;
          sw[i * 4 + k] = wa.getComponent(i, k);
        }
      }
      g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    } else {
      g = plain(m.geometry, m.matrixWorld);
      let p: THREE.Object3D | null = m.parent;
      while (p && !(p as THREE.Bone).isBone) p = p.parent;
      rigid(g, boneIndex.get(p!.name)!);
    }
    partCache.set(name, g);
    return g.clone();
  };

  // world rest-space frames of a few bones
  const posOf = (name: string): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition(bone(name).matrixWorld);
  const headTop = (() => {
    const g = part('Mage_Head');
    g.computeBoundingBox();
    return g.boundingBox!.max.y;
  })();
  const headBox = (() => {
    const g = part('Mage_Head');
    g.computeBoundingBox();
    return g.boundingBox!;
  })();

  // the staff's axis in the rest pose (sticks and poles are built along it), orb end = up
  const staff = (() => {
    const g = part('2H_Staff');
    const p = g.attributes.position as THREE.BufferAttribute;
    const c = g.attributes.color as THREE.BufferAttribute;
    let a = new THREE.Vector3(), b = new THREE.Vector3();
    const v = new THREE.Vector3(), w = new THREE.Vector3();
    let best = -1;
    for (let i = 0; i < p.count; i += 3) {
      v.fromBufferAttribute(p, i);
      for (let j = i + 3; j < p.count; j += 7) {
        const d = v.distanceToSquared(w.fromBufferAttribute(p, j));
        if (d > best) { best = d; a.copy(v); b.copy(w); }
      }
    }
    const glow = new THREE.Vector3();
    let ng = 0;
    for (let i = 0; i < p.count; i++) if (Math.floor(c.getW(i) * 16) === Region.GLOW) { glow.add(v.fromBufferAttribute(p, i)); ng++; }
    glow.divideScalar(Math.max(1, ng));
    if (glow.distanceTo(a) < glow.distanceTo(b)) [a, b] = [b, a];
    const axis = b.clone().sub(a).normalize();
    const hand = new THREE.Vector3().setFromMatrixPosition(bone('handslot.r').matrixWorld);
    return { axis, below: hand.clone().sub(a).dot(axis), above: b.clone().sub(hand).dot(axis), q: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis) };
  })();
  /** a stick from stickGeo, rotated onto the staff axis and gripped in the right hand */
  const placeStick = (g: Geo, at: THREE.Vector3): Geo => g.applyQuaternion(staff.q).translate(at.x, at.y, at.z);

  // the tunic's hem: height and mean radius (robes continue from it)
  const hem = (() => {
    const g = part('Mage_Body');
    g.computeBoundingBox();
    const y = g.boundingBox!.min.y;
    const p = g.attributes.position as THREE.BufferAttribute;
    let r = 0, k = 0;
    for (let i = 0; i < p.count; i++) if (p.getY(i) < y + 0.06) { r += Math.hypot(p.getX(i), p.getZ(i)); k++; }
    return { y, r: r / Math.max(1, k) };
  })();

  const templates: RoleTemplate[] = [];
  const rigRoot = bone('root');

  for (const role of [Role.WANDERER, Role.LAMPBEARER, Role.SCOUT, Role.ELDER, Role.CHILD]) {
    const geos: Geo[] = [];
    const add = (g: Geo): void => { geos.push(g); };
    for (const p of ['Mage_Body', 'Mage_ArmLeft', 'Mage_ArmRight', 'Mage_LegLeft', 'Mage_LegRight']) add(part(p));

    // the template's own bone hierarchy (clone the rig's bones only) + a lantern pendulum bone
    const group = new THREE.Group();
    const holder = new THREE.Object3D();
    rigRoot.parent!.matrixWorld.decompose(holder.position, holder.quaternion, holder.scale);
    const root = cloneBones(rigRoot);
    holder.add(root);
    group.add(holder);
    group.updateMatrixWorld(true);
    const bones: THREE.Bone[] = [];
    root.traverse((o) => { if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone); });
    const order = new Map(bones.map((b) => [b.name, b]));
    const sortedBones = skel.bones.map((b) => order.get(b.name)!);
    const lanternParentName = role === Role.LAMPBEARER ? 'handslot.r' : 'handslot.l';
    const lanternParent = order.get(sane(lanternParentName))!;
    const lb = new THREE.Bone();
    lb.name = 'lanternPivot';
    const lanternSize = role === Role.LAMPBEARER ? 1.6 : role === Role.CHILD ? 1.05 : 1.15;
    // hook position (world rest space): below the fist, or at the crook of the lampbearer's pole
    const hand = posOf(lanternParentName);
    const POLE = 2.55, POLE_BELOW = 0.6;
    const hook = role === Role.LAMPBEARER
      ? new THREE.Vector3(0, POLE - POLE_BELOW, 0.32).applyQuaternion(staff.q).add(hand)
      : hand.clone().add(new THREE.Vector3(0, -0.06, 0.02));
    const parentInv = lanternParent.matrixWorld.clone().invert();
    new THREE.Matrix4().makeTranslation(hook.x, hook.y, hook.z).premultiply(parentInv).decompose(lb.position, lb.quaternion, lb.scale);
    lanternParent.add(lb);
    sortedBones.push(lb);
    const lanternIdx = sortedBones.length - 1;
    const lan = lanternGeo(lanternSize);
    add(rigid(lan.geo.translate(hook.x, hook.y, hook.z), lanternIdx));

    const handR = posOf('handslot.r');
    const handRIdx = boneIndex.get(sane('handslot.r'))!;
    const chestIdx = boneIndex.get('chest')!;
    const headIdx = boneIndex.get('head')!;
    const chest = posOf('chest');
    let idleClip = 'StaffIdle', walkClip = 'Walking_A', singClip = 'Cheer';
    const hipsIdx = boneIndex.get('hips')!, legL = boneIndex.get(sane('upperleg.l'))!, legR = boneIndex.get(sane('upperleg.r'))!;
    const robeLen = role === Role.ELDER ? 0.03 : role === Role.LAMPBEARER || role === Role.WANDERER ? 0.12 : -1;
    if (robeLen >= 0) add(skirtGeo(hem.y + 0.1, robeLen, hem.r * 0.95, hem.r * (role === Role.ELDER ? 1.3 : 1.2), hipsIdx, legL, legR));
    switch (role) {
      case Role.ELDER: {
        add(part('Barbarian_Head'));
        const hat = part('Mage_Hat');
        bendHat(hat, 1.75, 0.55, 0.35);
        add(hat);
        add(part('Mage_Cape'));
        add(part('2H_Staff'));
        singClip = 'Spellcast_Long';
        break;
      }
      case Role.LAMPBEARER: {
        add(part('Mage_Head'));
        const hat = part('Mage_Hat');
        bendHat(hat, 1.15, 0.35, 0.25);
        add(hat);
        add(part('Mage_Cape'));
        // a tall pole with a crook from which the big lantern hangs
        add(rigid(placeStick(stickGeo(POLE, POLE_BELOW, 0.045, true), handR), handRIdx));
        singClip = 'Spellcast_Long'; // raises the lantern toward the beacon
        break;
      }
      case Role.SCOUT: {
        add(part('Rogue_Head_Hooded'));
        add(part('Rogue_Cape'));
        add(rigid(placeStick(stickGeo(staff.below + staff.above * 0.75, staff.below, 0.035, false), handR), handRIdx));
        break;
      }
      case Role.CHILD: {
        add(part('Mage_Head'));
        const cx = (headBox.min.x + headBox.max.x) / 2, cz = (headBox.min.z + headBox.max.z) / 2 - 0.04;
        add(rigid(childCapGeo(0.6, 0.95).translate(cx, headTop - 0.36, cz), headIdx));
        idleClip = 'Idle';
        walkClip = 'Walking_C';
        break;
      }
      default: {
        add(part('Mage_Head'));
        const hat = part('Mage_Hat');
        bendHat(hat, 1.0, 0.6, 0.45);
        add(hat);
        add(rigid(packGeo().translate(chest.x, chest.y, chest.z), chestIdx));
        add(rigid(placeStick(stickGeo(staff.below + staff.above * 1.1, staff.below, 0.04, true), handR), handRIdx));
        break;
      }
    }
    for (const g of geos) if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    const geo = mergeGeometries(geos)!;
    geo.computeBoundingSphere();
    const mesh = new THREE.SkinnedMesh(geo, wizardMaterial(newUniforms(), false));
    mesh.frustumCulled = false;
    group.add(mesh);
    group.updateMatrixWorld(true);
    const inverses = sortedBones.map((b) => b.matrixWorld.clone().invert());
    mesh.bind(new THREE.Skeleton(sortedBones, inverses), new THREE.Matrix4());
    templates[role] = {
      role, group, mesh, lanternBone: lb.name, glassOffset: lan.glass, lanternLen: lan.len + 0.05,
      idleClip, walkClip, singClip,
      // ground speed: how fast the planted foot sweeps back while it is down (scale 1); left foot forward at
      // 87.5 % (Walking_A) / 92.7 % (Walking_C, the elder's shuffle) of the cycle
      walkSpeed: walkClip === 'Walking_C' ? 0.49 : 0.75, walkPhase0: walkClip === 'Walking_C' ? 0.927 : 0.875,
    };
  }
  return { templates, clips };
}

/** Clone a bone subtree, bones only (props parented to bones in the glTF stay behind). */
function cloneBones(b: THREE.Bone): THREE.Bone {
  const c = new THREE.Bone();
  c.name = b.name;
  c.position.copy(b.position);
  c.quaternion.copy(b.quaternion);
  c.scale.copy(b.scale);
  for (const ch of b.children) if ((ch as THREE.Bone).isBone) c.add(cloneBones(ch as THREE.Bone));
  return c;
}
