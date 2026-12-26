// Procedural props shared by the systems: props/rock_mesh.gd (sculpted rocks), props/prop_meshes.gd
// (soft puff texture, lathe, shade cloak), shaders/props/rock.gdshader (on MeshStandardMaterial so it
// gets lanterns, fog and shadows), and canvas textures for the crack / scorch "decals".
// Everything here is built once, during loading (see Systems.warm), and cached.
import * as THREE from 'three';
import { loadTexture } from '../render/textures';
import FastNoiseLite from 'fastnoise-lite';
import { GodotRandom } from '../core/GodotRandom';
import type { World } from '../world/World';

const srgb = (r: number, g: number, b: number): THREE.Color => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

// ------------------------------------------------------------------------------------------ rocks
export const ROCK_VARIANTS = 6;
const rockCache: THREE.BufferGeometry[] = [];

function makeNoise(seed: number, freq: number, octaves: number, gain: number): any {
  const n = new FastNoiseLite(seed | 0);
  n.SetNoiseType(FastNoiseLite.NoiseType.OpenSimplex2S); // Godot TYPE_SIMPLEX_SMOOTH
  n.SetFrequency(freq);
  n.SetFractalType(FastNoiseLite.FractalType.FBm);
  n.SetFractalOctaves(octaves);
  n.SetFractalGain(gain);
  return n;
}

/** A cached unit-radius rock. `flat` (rock_mesh.gd) only scales Y, so apply it as object scale.y. */
export function rockGeometry(variant: number): THREE.BufferGeometry {
  const v = ((variant % ROCK_VARIANTS) + ROCK_VARIANTS) % ROCK_VARIANTS;
  if (!rockCache[v]) rockCache[v] = buildRock(v * 7717 + 131);
  return rockCache[v];
}

function icosphere(subdiv: number): { verts: number[][]; tris: number[] } {
  const t = (1 + Math.sqrt(5)) / 2;
  const verts: number[][] = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]
    .map((p) => { const l = Math.hypot(p[0], p[1], p[2]); return [p[0] / l, p[1] / l, p[2] / l]; });
  let faces = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
    3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  for (let s = 0; s < subdiv; s++) {
    const mid = new Map<number, number>();
    const m = (a: number, b: number): number => {
      const k = Math.min(a, b) * 100000 + Math.max(a, b);
      let i = mid.get(k);
      if (i === undefined) {
        const p = [(verts[a][0] + verts[b][0]) / 2, (verts[a][1] + verts[b][1]) / 2, (verts[a][2] + verts[b][2]) / 2];
        const l = Math.hypot(p[0], p[1], p[2]);
        verts.push([p[0] / l, p[1] / l, p[2] / l]);
        i = verts.length - 1;
        mid.set(k, i);
      }
      return i;
    };
    const nf: number[] = [];
    for (let i = 0; i < faces.length; i += 3) {
      const a = faces[i], b = faces[i + 1], c = faces[i + 2];
      const ab = m(a, b), bc = m(b, c), ca = m(c, a);
      nf.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    faces = nf;
  }
  return { verts, tris: faces }; // counter-clockwise = three.js front faces
}

function buildRock(seed: number): THREE.BufferGeometry {
  const rng = new GodotRandom(seed);
  const { verts, tris } = icosphere(3);
  const noise = makeNoise(seed, 0.9, 3, 0.45);
  const detail = makeNoise(seed + 1, 3.2, 5, 0.5);
  const facets: number[][] = [];
  const nf = rng.randiRange(4, 7);
  for (let i = 0; i < nf; i++) {
    const x = rng.randfRange(-1, 1), y = rng.randfRange(-0.6, 1), z = rng.randfRange(-1, 1);
    const l = Math.hypot(x, y, z) || 1;
    facets.push([x / l, y / l, z / l, rng.randfRange(0.72, 0.86)]);
  }
  facets.push([0, -1, 0, 0.62]);
  const stretch = [rng.randfRange(0.95, 1.2), rng.randfRange(0.78, 0.92), rng.randfRange(0.85, 1.1)];
  const n = verts.length;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const cav = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [dx, dy, dz] = verts[i];
    const r = 1 + noise.GetNoise(dx * 1.3, dy * 1.3, dz * 1.3) * 0.22 + detail.GetNoise(dx * 2, dy * 2, dz * 2) * 0.035;
    cav[i] = THREE.MathUtils.clamp((r - 0.84) / 0.26, 0, 1);
    let px = dx * r, py = dy * r, pz = dz * r;
    for (const f of facets) {
      const h = px * f[0] + py * f[1] + pz * f[2];
      const k = 0.2;
      const hh = Math.max(k - Math.abs(h - f[3]), 0) / k;
      const target = Math.min(h, f[3]) - hh * hh * k * 0.25;
      const d = h - target;
      px -= f[0] * d; py -= f[1] * d; pz -= f[2] * d;
    }
    pos[i * 3] = px * stretch[0];
    pos[i * 3 + 1] = py * stretch[1];
    pos[i * 3 + 2] = pz * stretch[2];
  }
  for (let i = 0; i < n; i++) {
    col[i * 3] = 0.5 + detail.GetNoise(pos[i * 3] * 1.7, pos[i * 3 + 1] * 1.7, pos[i * 3 + 2] * 1.7) * 0.5;
    col[i * 3 + 1] = cav[i];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(tris);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Merge transformed copies of indexed geometries (position, normal, optional color) straight into one
 *  set of arrays: no per-part clones (cheaper than BufferGeometryUtils on a phone). A generator that yields
 *  after each part: a cairn is ~16 rocks of 642 vertices, one frame-spread job step per rock (the whole merge
 *  in one go was a 15 ms job on the throttled phone profile, its code cold by then). */
export function* mergeSteps(parts: { geo: THREE.BufferGeometry; m: THREE.Matrix4 }[]): Generator<void, THREE.BufferGeometry> {
  let nv = 0, ni = 0;
  const withColor = parts.every((p) => !!p.geo.getAttribute('color'));
  for (const p of parts) { nv += p.geo.getAttribute('position').count; ni += p.geo.getIndex()!.count; }
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), col = withColor ? new Float32Array(nv * 3) : null;
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const nm = new THREE.Matrix3();
  let vo = 0, io = 0;
  for (const { geo, m } of parts) {
    const e = m.elements;
    nm.getNormalMatrix(m);
    const n = nm.elements;
    const P = (geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const N = (geo.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
    const C = withColor ? (geo.getAttribute('color') as THREE.BufferAttribute).array as Float32Array : null;
    const cnt = P.length / 3;
    for (let i = 0; i < cnt; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], o = (vo + i) * 3;
      pos[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
      pos[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      pos[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      const a = N[i * 3], b = N[i * 3 + 1], c = N[i * 3 + 2];
      const nx = n[0] * a + n[3] * b + n[6] * c, ny = n[1] * a + n[4] * b + n[7] * c, nz = n[2] * a + n[5] * b + n[8] * c;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; // not Math.hypot: 3x slower per vertex in V8
      nrm[o] = nx / l; nrm[o + 1] = ny / l; nrm[o + 2] = nz / l;
      if (C && col) { col[o] = C[i * 3]; col[o + 1] = C[i * 3 + 1]; col[o + 2] = C[i * 3 + 2]; }
    }
    const I = geo.getIndex()!.array;
    for (let i = 0; i < I.length; i++) idx[io + i] = I[i] + vo;
    vo += cnt;
    io += I.length;
    yield;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

let rockMat: THREE.MeshStandardMaterial | null = null;

/** shaders/props/rock.gdshader: triplanar rock texture (raw values, contrast-stretched), cold grey,
 *  darker in dips, moss and frost on upward faces. */
export function rockMaterial(phone: boolean): THREE.MeshStandardMaterial {
  if (rockMat) return rockMat;
  const { tex } = loadTexture('assets/textures/mm_rock_albedo.png', (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.NoColorSpace; // sampled as raw values on purpose
  });
  const u = {
    rAlbedo: { value: tex },
    rTint: { value: srgb(0.46, 0.48, 0.53) },
    rDark: { value: srgb(0.17, 0.18, 0.21) },
    rSnowC: { value: srgb(0.8, 0.85, 0.94) },
    rMoss: { value: srgb(0.2, 0.26, 0.2) },
  };
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRW;\nvarying vec3 vRN;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 rwp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          rwp = instanceMatrix * rwp;
        #endif
        vRW = (modelMatrix * rwp).xyz;
        vRN = normalize(inverse(transpose(mat3(modelMatrix))) * objectNormal);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vRW; varying vec3 vRN;
        uniform sampler2D rAlbedo; uniform vec3 rTint; uniform vec3 rDark; uniform vec3 rSnowC; uniform vec3 rMoss;
        float rTri(vec3 p, vec3 n, float s) {
          vec3 w = pow(abs(n), vec3(4.0)); w /= (w.x + w.y + w.z);
          return dot(texture2D(rAlbedo, p.zy * s).rgb, vec3(0.333)) * w.x
               + dot(texture2D(rAlbedo, p.xz * s).rgb, vec3(0.333)) * w.y
               + dot(texture2D(rAlbedo, p.xy * s).rgb, vec3(0.333)) * w.z;
        }`)
      .replace('#include <color_fragment>', `
        vec3 rn = normalize(vRN);
        float rd = clamp((rTri(vRW, rn, 0.3) - 0.36) / 0.07, -1.0, 1.0);
        ${phone ? 'float rd2 = rd;' : 'float rd2 = clamp((rTri(vRW * 2.7 + 13.0, rn, 0.3) - 0.36) / 0.07, -1.0, 1.0);'}
        float rdet = rd * 0.65 + rd2 * 0.35;
        float rTone = vColor.r; float rCav = vColor.g;
        vec3 rBase = mix(rDark, rTint, clamp(0.55 + rdet * 0.28 + (rTone - 0.5) * 0.5, 0.0, 1.0));
        rBase *= mix(0.55, 1.05, rCav);
        float rUp = rn.y;
        float rMossK = smoothstep(0.2, 0.5, rUp) * (1.0 - smoothstep(0.55, 0.8, rUp)) * smoothstep(0.1, 0.6, -rdet + 0.4) * 0.45;
        rBase = mix(rBase, rMoss * (0.8 + rdet * 0.2), rMossK);
        float rSnow = smoothstep(0.55, 0.8, rUp + rdet * 0.18 + (rCav - 0.5) * 0.2);
        rBase = mix(rBase, rSnowC, rSnow);
        diffuseColor.rgb = rBase;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.9, 0.55, rSnow);');
  };
  m.customProgramCacheKey = () => 'hw-rock' + (phone ? 'p' : 'h');
  rockMat = m;
  return m;
}

// ------------------------------------------------------------------------------------------ textures
let softTex: THREE.Texture | null = null;
/** PropMeshes.soft_texture(): a soft round puff (white centre fading to transparent) */
export function softTexture(): THREE.Texture {
  if (softTex) return softTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  gr.addColorStop(0.7, 'rgba(255,255,255,0.12)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  softTex = new THREE.CanvasTexture(c);
  return softTex;
}

let crackTex: THREE.Texture | null = null;
/** dangers.gd _crack_texture: jagged cracks radiating from the centre */
export function crackTexture(): THREE.Texture {
  if (crackTex) return crackTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  const r = new GodotRandom(77);
  for (let k = 0; k < 9; k++) {
    let x = size / 2, y = size / 2;
    let ang = (Math.PI * 2 * k) / 9 + r.randfRange(-0.3, 0.3);
    for (let step = 0; step < 60; step++) {
      ang += r.randfRange(-0.45, 0.45);
      x += Math.cos(ang);
      y += Math.sin(ang);
      const w = step < 20 ? 2 : 1;
      for (let dx = -w; dx <= w; dx++)
        for (let dy = -w; dy <= w; dy++) {
          const px = Math.floor(x) + dx, py = Math.floor(y) + dy;
          if (px < 0 || py < 0 || px >= size || py >= size) continue;
          const o = (py * size + px) * 4;
          img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
          img.data[o + 3] = Math.round(255 * 0.9 * (1 - step / 60));
        }
    }
  }
  g.putImageData(img, 0, 0);
  crackTex = new THREE.CanvasTexture(c);
  return crackTex;
}

let scorchTex: THREE.Texture | null = null;
/** dangers.gd _scorch_texture: a burn mark with streaks (value noise instead of FastNoiseLite) */
export function scorchTexture(): THREE.Texture {
  if (scorchTex) return scorchTex;
  const size = 96;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  const n = makeNoise(31, 0.09, 5, 0.5);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const vx = x - size / 2, vy = y - size / 2;
      const d = Math.hypot(vx, vy) / (size / 2);
      const nn = n.GetNoise(x, y) * 0.35;
      let a = THREE.MathUtils.clamp(1 - (d + nn) * 1.2, 0, 1);
      a = Math.max(a, THREE.MathUtils.clamp(0.6 - d, 0, 1) * Math.pow(Math.abs(Math.sin(Math.atan2(vy, vx) * 7 + nn * 6)), 6));
      const o = (y * size + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
      img.data[o + 3] = Math.round(a * 255);
    }
  g.putImageData(img, 0, 0);
  scorchTex = new THREE.CanvasTexture(c);
  return scorchTex;
}

// ------------------------------------------------------------------------------------------ meshes
/** PropMeshes.lathe: surface of revolution around Y; profile = [radius, y] bottom to top */
export function lathe(profile: number[][], segments = 24): THREE.BufferGeometry {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);
}

/** PropMeshes.cloak: a ragged, hunched hooded cloak leaning forward (-Z); UV.y 0 at the hem. */
export function cloakGeometry(seed = 1, segments = 28): THREE.BufferGeometry {
  const noise = new FastNoiseLite(seed);
  noise.SetNoiseType(FastNoiseLite.NoiseType.OpenSimplex2S);
  noise.SetFrequency(1.6);
  noise.SetFractalType(FastNoiseLite.FractalType.FBm);
  noise.SetFractalOctaves(5);
  const n2 = (x: number, y: number): number => noise.GetNoise(x, y);
  const prof = [
    [0.0, 0.62, 0.05], [0.25, 0.52, 0.02], [0.55, 0.42, -0.02], [0.85, 0.4, -0.08], [1.08, 0.44, -0.16],
    [1.25, 0.4, -0.25], [1.4, 0.31, -0.33], [1.52, 0.22, -0.4], [1.61, 0.12, -0.44], [1.66, 0.02, -0.44],
  ];
  const rows = prof.length;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j < rows; j++) {
    const [ph, pr, pl] = prof[j];
    for (let i = 0; i <= segments; i++) {
      const a = (Math.PI * 2 * (i % segments)) / segments;
      const dx = Math.sin(a), dz = Math.cos(a);
      const r = pr * (1 + n2(a * 1.5, ph * 2) * 0.18);
      let ox = dx * r * 1.08, oy = ph, oz = dz * r * 0.92 + pl;
      if (j === 0) {
        const tongue = Math.abs(Math.sin(a * 5 + n2(a * 3, 0) * 2));
        oy = tongue * 0.18 + n2(a * 7 + 3, 0) * 0.06;
        ox *= 1 + (1 - tongue) * 0.12;
        oz = dz * r * 0.92 * (1 + (1 - tongue) * 0.12) + pl;
      }
      if (j >= 5) {
        const front = Math.max(-dz, 0);
        oz += front * 0.08 * (1 - Math.abs(j - 6.5) / 3);
      }
      pos.push(ox, oy, oz);
      uv.push(i / segments, j / (rows - 1));
    }
  }
  for (let j = 0; j < rows - 1; j++)
    for (let i = 0; i < segments; i++) {
      const a = j * (segments + 1) + i, b = a + segments + 1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A ground-hugging "decal": an n×n grid draped over the live terrain (cheap stand-in for Godot's
 *  Decal node; ~n² surface queries, built once). */
export function drapedGrid(world: World, cx: number, cz: number, size: number, n = 9, lift = 0.06, fromY = NaN): THREE.BufferGeometry {
  const pos = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1), v = j / (n - 1);
      const x = cx + (u - 0.5) * size, z = cz + (v - 0.5) * size;
      const y = world.surfaceY(x, z, fromY) + lift;
      const k = j * n + i;
      pos[k * 3] = x - cx; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z - cz;
      uv[k * 2] = u; uv[k * 2 + 1] = v;
    }
  const idx: number[] = [];
  for (let j = 0; j < n - 1; j++)
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
