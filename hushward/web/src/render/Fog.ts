// Height fog for every material: three's fog chunks are patched once at startup, so later gameplay
// materials (pilgrims, beacons, props) get the same fog for free by setting `fog: true` (the default).
//
//  - exponential distance fog like Godot's Environment fog: 1 - exp(-density * distance)
//  - denser low down, relative to the rising valley ramp (y + z * RISE_PER_METER), like the valley mist
//  - fades fully into the fog colour near the streaming edge (FOG_EDGE), so the world never ends hard
import * as THREE from 'three';
import { RISE_PER_METER } from '../world/constants';

let patched = false;

export interface FogSettings {
  /** distance where everything has become fog (keep ≤ view distance) */
  edge: number;
  /** extra density factor at the valley floor */
  heightBoost: number;
  /** metres above the ramp where the extra fog starts thinning */
  heightBase: number;
  /** 1/m thinning rate above heightBase */
  heightFalloff: number;
  /** fog light colour relative to the horizon colour (Godot fog_light_color vs sky horizon) */
  lightFactor: number;
}

/** sky.gdshader mid / ground colours, linear */
const lin = (v: number): number => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const MID = [0.05, 0.075, 0.15].map(lin);
const GROUND = [0.03, 0.035, 0.05].map(lin);

export function patchFogChunks(s: FogSettings): void {
  if (patched) return;
  patched = true;
  const f = (v: number): string => v.toFixed(6);
  THREE.ShaderChunk.fog_pars_vertex = `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
#endif`;
  THREE.ShaderChunk.fog_vertex = `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogWorldPos = transpose(mat3(viewMatrix)) * (mvPosition.xyz - viewMatrix[3].xyz);
#endif`;
  THREE.ShaderChunk.fog_pars_fragment = `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  float hwFogFactor(vec3 wp) {
    float dist = length(wp - cameraPosition);
    #ifdef FOG_EXP2
      float relH = 0.5 * (wp.y + cameraPosition.y) + 0.5 * (wp.z + cameraPosition.z) * ${f(RISE_PER_METER)};
      float hf = 1.0 + ${f(s.heightBoost)} * exp(-max(relH - ${f(s.heightBase)}, 0.0) * ${f(s.heightFalloff)});
      return 1.0 - exp(-fogDensity * dist * hf);
    #else
      return smoothstep(fogNear, fogFar, vFogDepth);
    #endif
  }
#endif`;
  THREE.ShaderChunk.fog_fragment = `
#ifdef USE_FOG
  {
    // fog colour = the night sky in this direction (Godot fog aerial perspective), so distant ground and
    // the streaming edge melt into the sky. fogColor holds the sky's horizon colour.
    // three hands fogColor over in the output colour space (sRGB): back to linear
    vec3 fogLin = sRGBTransferEOTF(vec4(fogColor, 1.0)).rgb;
    vec3 fdir = normalize(vFogWorldPos - cameraPosition);
    vec3 skyc = fdir.y > 0.0
      ? mix(fogLin, vec3(${f(MID[0])}, ${f(MID[1])}, ${f(MID[2])}), smoothstep(0.0, 0.25, fdir.y))
      : mix(fogLin, vec3(${f(GROUND[0])}, ${f(GROUND[1])}, ${f(GROUND[2])}), smoothstep(0.0, 0.2, -fdir.y));
    skyc += fogLin * 0.35 * exp(-abs(fdir.y) * 14.0);
    vec3 fc = mix(fogLin * ${f(s.lightFactor)}, skyc, 0.6);
    #ifdef TONE_MAPPING
      skyc = toneMapping(skyc);
      fc = toneMapping(fc);
    #endif
    skyc = linearToOutputTexel(vec4(skyc, 1.0)).rgb;
    fc = linearToOutputTexel(vec4(fc, 1.0)).rgb;
    float dist = length(vFogWorldPos - cameraPosition);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fc, hwFogFactor(vFogWorldPos));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, skyc, smoothstep(${f(s.edge * 0.55)}, ${f(s.edge)}, dist));
  }
#endif`;
}
