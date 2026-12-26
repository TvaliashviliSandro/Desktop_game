// Port of shaders/mountain.gdshader onto three's MeshStandardMaterial (so lights, shadows, lantern
// point lights, fog and tone mapping all keep working): triplanar rock with strata, snow on flat high
// ground (relative to the rising valley ramp), moss low down, relief bump, snow glitter, worn trails,
// ground swallowed by the Hush. Plus the brush cursor ring (spirit.gd's Decal) drawn in the shader.
import * as THREE from 'three';
import { HUSH_SHADE, NOISE2, NOISE3 } from './glsl';
import { RISE_PER_METER } from '../world/constants';

const srgb = (r: number, g: number, b: number): THREE.Color => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

export interface MountainUniforms {
  rockColor: { value: THREE.Color };
  rockDark: { value: THREE.Color };
  snowColor: { value: THREE.Color };
  mossColor: { value: THREE.Color };
  snowRise: { value: number };
  snowLine: { value: number };
  snowScale: { value: number };
  hushLevel: { value: number };
  hushDeep: { value: THREE.Color };
  hushEdge: { value: THREE.Color };
  hushTime: { value: number };
  rockTex: { value: THREE.Texture | null };
  texScale: { value: number };
  cursor: { value: THREE.Vector4 }; // xyz, radius (0 = hidden)
  cursorColor: { value: THREE.Color };
  trailMap: { value: THREE.Texture | null };
  trailRect: { value: THREE.Vector4 };
}

export function createMountainMaterial(phone: boolean, rockTex: THREE.Texture | null): { material: THREE.MeshStandardMaterial; uniforms: MountainUniforms } {
  const uniforms: MountainUniforms = {
    rockColor: { value: srgb(0.3, 0.31, 0.34) },
    rockDark: { value: srgb(0.14, 0.14, 0.17) },
    snowColor: { value: srgb(0.86, 0.9, 0.97) },
    mossColor: { value: srgb(0.17, 0.24, 0.16) },
    snowRise: { value: RISE_PER_METER },
    snowLine: { value: 34.0 },
    snowScale: { value: 1.0 },
    hushLevel: { value: -1000 },
    hushDeep: { value: srgb(0.015, 0.018, 0.03) },
    hushEdge: { value: srgb(0.16, 0.18, 0.26) },
    hushTime: { value: 0 },
    rockTex: { value: rockTex },
    texScale: { value: 0.09 },
    cursor: { value: new THREE.Vector4(0, 0, 0, 0) },
    cursorColor: { value: new THREE.Color(1, 0.55, 0.35) },
    trailMap: { value: null },
    trailRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  };
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.0 });
  material.defines = {
    FBM_OCT: phone ? 2 : 4,
    HUSH_OCT: phone ? 3 : 5,
    ...(rockTex ? { HAS_ROCK_TEX: '' } : {}),
    ...(phone ? { HW_PHONE: '' } : {}),
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNorm;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNorm = normalize(mat3(modelMatrix) * objectNormal);',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWPos;
varying vec3 vWNorm;
uniform vec3 rockColor; uniform vec3 rockDark; uniform vec3 snowColor; uniform vec3 mossColor;
uniform float snowRise; uniform float snowLine; uniform float snowScale; uniform float hushLevel;
uniform sampler2D rockTex; uniform float texScale;
uniform vec4 cursor; uniform vec3 cursorColor;
uniform sampler2D trailMap; uniform vec4 trailRect;
${NOISE3}
${NOISE2}
${HUSH_SHADE}
float hw_relief(vec3 p) {
#ifdef HW_PHONE
  return hw_fbm(p * 0.45) * 0.9 + hw_fbm(p * 1.9) * 0.28;
#else
  return hw_fbm(p * 0.45) * 0.9 + hw_fbm(p * 1.9) * 0.28 + hw_fbm(p * 6.0) * 0.06;
#endif
}
float hw_cursorA = 0.0;
float hw_snow = 0.0;
float hw_grain = 0.0;
`,
      )
      .replace(
        '#include <map_fragment>',
        `
  vec3 n0 = normalize(vWNorm);
  vec3 tw = pow(abs(n0), vec3(4.0));
  tw /= (tw.x + tw.y + tw.z);
  float flat0 = smoothstep(0.45, 0.97, n0.y);
  float rel_h = vWPos.y + vWPos.z * snowRise;
  float drift = hw_fbm(vWPos * 0.35 + vec3(0.0, 0.0, vWPos.x * 0.05));
  // snow settles on the flatter ground with a crisp edge (bright ledges against dark steep rock: the
  // landform reads at a glance on a small screen, where soft-edged patches looked like smudges)
  float flatS = smoothstep(0.6, 0.84, n0.y);
  float snow_amt = flatS * smoothstep(snowLine - 14.0, snowLine + 10.0, rel_h + hw_fbm(vWPos * 0.12) * 16.0);
  snow_amt *= smoothstep(0.36, 0.54, drift + flat0 * 0.35);
  snow_amt = clamp(snow_amt * snowScale, 0.0, 1.0);
  hw_snow = snow_amt;
  float h0 = hw_relief(vWPos);
  float detail_tex = 0.5;
#ifdef HAS_ROCK_TEX
  detail_tex = dot(texture2D(rockTex, vWPos.zy * texScale).rgb * tw.x + texture2D(rockTex, vWPos.xz * texScale).rgb * tw.y + texture2D(rockTex, vWPos.xy * texScale).rgb * tw.z, vec3(0.333));
#endif
  float strata = sin(vWPos.y * 1.3 + hw_fbm(vWPos * 0.12) * 7.0) * 0.5 + 0.5;
  float grain = hw_fbm(vWPos * 1.3);
  hw_grain = grain;
  vec3 rock = mix(rockDark, rockColor, clamp(strata * 0.45 + h0 * 0.6 + grain * 0.25, 0.0, 1.0));
  rock *= mix(0.65, 1.35, smoothstep(0.2, 0.6, detail_tex));
  rock *= mix(0.75, 1.15, smoothstep(0.3, 0.75, h0));
  rock = mix(rock * vec3(0.92, 0.95, 1.08), rock * vec3(1.05, 1.0, 0.95), flat0);
  // bump: perturb the normal by the relief's surface gradient (screen-space derivatives)
  vec3 dpdx = dFdx(vWPos), dpdy = dFdy(vWPos);
  float hb = h0 + detail_tex * 0.35;
  float dhx = dFdx(hb), dhy = dFdy(hb);
  vec3 r1 = cross(dpdy, n0), r2 = cross(n0, dpdx);
  float det = dot(dpdx, r1);
  vec3 sgrad = sign(det) * (dhx * r1 + dhy * r2) / max(abs(det), 1e-6);
  float bump = mix(0.55, 0.12, snow_amt);
  vec3 nb = normalize(n0 - sgrad * bump);
  float flatness = smoothstep(0.45, 0.97, nb.y);
  float moss_amt = flatness * (1.0 - smoothstep(4.0, 18.0, rel_h + hw_fbm(vWPos * 0.3) * 8.0));
  moss_amt *= smoothstep(0.3, 0.6, hw_fbm(vWPos * 0.5 + 3.0));
  vec3 col = rock;
  col = mix(col, mossColor * (0.75 + grain * 0.5), moss_amt);
  col = mix(col, snowColor * (0.92 + grain * 0.1), snow_amt);
  vec2 tuv = (vWPos.xz - trailRect.xy) / trailRect.zw;
  if (tuv.x > 0.0 && tuv.y > 0.0 && tuv.x < 1.0 && tuv.y < 1.0) {
    float tr = texture2D(trailMap, tuv).r * flatness;
    col = mix(col, vec3(0.2, 0.15, 0.11), clamp(tr, 0.0, 0.8));
  }
  float hushed = 1.0 - smoothstep(hushLevel - 0.5, hushLevel + 1.5, vWPos.y);
  col = mix(col, vec3(dot(col, vec3(0.33))) * 0.35, hushed);
  // brush cursor: a soft ring projected down onto the ground (spirit.gd _ring_texture)
  if (cursor.w > 0.0) {
    float cr = length(vWPos.xz - cursor.xz) / (cursor.w * 1.1);
    float vy = abs(vWPos.y - cursor.y) / (cursor.w + 1.0);
    float ring = cr < 0.72 ? mix(0.06, 0.1, cr / 0.72)
               : cr < 0.86 ? mix(0.1, 0.9, (cr - 0.72) / 0.14)
               : cr < 0.93 ? mix(0.9, 0.25, (cr - 0.86) / 0.07)
               : cr < 1.0 ? mix(0.25, 0.0, (cr - 0.93) / 0.07) : 0.0;
    hw_cursorA = ring * (1.0 - smoothstep(0.7, 1.0, vy));
    col = mix(col, cursorColor, hw_cursorA);
  }
  diffuseColor.rgb = col;
`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.9, 0.45, hw_snow);')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(nb, 0.0)).xyz);')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
#ifndef HW_PHONE
  totalEmissiveRadiance += vec3(0.6, 0.7, 1.0) * hw_snow * pow(max(0.0, hw_fbm(vWPos * 9.0) - 0.62) * 2.6, 6.0) * 0.6;
#endif
  totalEmissiveRadiance += cursorColor * hw_cursorA * 0.5;
`,
      )
      .replace(
        '#include <opaque_fragment>',
        `
  // the Hush: ground under its surface is seen through it (hush.gdshader's depth fade, done here)
  if (vWPos.y < hushLevel) {
    vec3 ro = cameraPosition;
    vec3 hp = vWPos;
    if (ro.y > hushLevel) hp = ro + (vWPos - ro) * ((ro.y - hushLevel) / max(ro.y - vWPos.y, 1e-3));
    float under = clamp((hushLevel - vWPos.y) / 6.0, 0.0, 1.0);
    vec3 hc = hushShade(hp.xz, under);
    outgoingLight = mix(outgoingLight, hc, clamp(under * 1.4 + 0.15, 0.0, 0.97));
  }
#include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `mountain-${phone ? 'p' : 'h'}-${rockTex ? 't' : 'n'}`;
  return { material, uniforms };
}
