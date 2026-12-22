// GLSL snippets shared by the ported Godot shaders.

/** hash / value noise / fbm from mountain.gdshader and sky.gdshader. FBM_OCT is defined per quality. */
export const NOISE3 = /* glsl */ `
float hw_hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float hw_vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hw_hash(i + vec3(0, 0, 0)), hw_hash(i + vec3(1, 0, 0)), f.x),
                 mix(hw_hash(i + vec3(0, 1, 0)), hw_hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hw_hash(i + vec3(0, 0, 1)), hw_hash(i + vec3(1, 0, 1)), f.x),
                 mix(hw_hash(i + vec3(0, 1, 1)), hw_hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float hw_fbm(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < FBM_OCT; i++) {
    s += a * hw_vnoise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}
`;

/** 2D noise from hush.gdshader */
export const NOISE2 = /* glsl */ `
float hw_hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hw_noise2(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hw_hash2(i), hw_hash2(i + vec2(1, 0)), f.x), mix(hw_hash2(i + vec2(0, 1)), hw_hash2(i + vec2(1, 1)), f.x), f.y);
}
float hw_fbm2(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < HUSH_OCT; i++) { s += a * hw_noise2(p); p *= 2.1; a *= 0.5; } return s; }
`;

/** The Hush surface colour at a point of its plane (hush.gdshader), `under` = 0 shore .. 1 deep. */
export const HUSH_SHADE = /* glsl */ `
uniform vec3 hushDeep;
uniform vec3 hushEdge;
uniform float hushTime;
vec3 hushShade(vec2 xz, float under) {
  float t = hushTime * 0.05;
  float n = hw_fbm2(xz * 0.04 + vec2(t, -t * 0.7)) * 0.6 + hw_fbm2(xz * 0.15 - vec2(t * 2.0, t)) * 0.4;
  vec3 col = mix(hushEdge, hushDeep, smoothstep(0.0, 1.0, under * 0.8 + n * 0.5));
  col += vec3(0.25, 0.3, 0.45) * pow(n, 6.0) * 0.6;
  return col;
}
`;
