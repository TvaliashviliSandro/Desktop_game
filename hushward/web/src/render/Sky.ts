// Port of shaders/sky.gdshader: deep blue gradient, twinkling stars, a moon with a halo where the moon
// light comes from, a drifting veil of cold light, a pale horizon glow. Drawn last at the far plane
// (depth trick) so it only shades pixels nothing else covered: cheap on phones.
import * as THREE from 'three';
import { NOISE3 } from './glsl';

const srgb = (r: number, g: number, b: number): THREE.Color => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

export class Sky {
  readonly mesh: THREE.Mesh;
  readonly uniforms = {
    zenith: { value: srgb(0.012, 0.02, 0.055) },
    mid: { value: srgb(0.05, 0.075, 0.15) },
    horizon: { value: srgb(0.2, 0.23, 0.33) },
    ground: { value: srgb(0.03, 0.035, 0.05) },
    moonColor: { value: srgb(0.92, 0.95, 1.0) },
    veilColor: { value: srgb(0.25, 0.45, 0.6) },
    moonDir: { value: new THREE.Vector3(0.424, 0.53, -0.734) },
    time: { value: 0 },
  };

  constructor(phone: boolean) {
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      defines: { FBM_OCT: phone ? 3 : 5 },
      depthWrite: false,
      side: THREE.BackSide,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
          gl_Position = p.xyww; // at the far plane
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 zenith; uniform vec3 mid; uniform vec3 horizon; uniform vec3 ground;
        uniform vec3 moonColor; uniform vec3 veilColor; uniform vec3 moonDir; uniform float time;
        varying vec3 vDir;
        ${NOISE3}
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col;
          if (h > 0.0) {
            col = mix(horizon, mid, smoothstep(0.0, 0.25, h));
            col = mix(col, zenith, smoothstep(0.25, 0.9, h));
          } else {
            col = mix(horizon * 0.6, ground, smoothstep(0.0, 0.2, -h));
          }
          vec3 sp = d * 420.0;
          float s = hw_hash(floor(sp));
          float star = smoothstep(0.9965, 1.0, s) * (0.6 + 0.4 * sin(time * (1.0 + s * 4.0) + s * 60.0));
          float faint = smoothstep(0.985, 1.0, hw_hash(floor(d * 900.0))) * 0.25;
          float star_fade = smoothstep(0.02, 0.25, h);
          col += vec3(0.85, 0.9, 1.0) * (star * 1.4 + faint) * star_fade;
          float band = exp(-pow((dot(d, normalize(vec3(0.35, 0.55, -0.75))) - 0.15) * 3.2, 2.0));
          float wisps = hw_fbm(d * 3.0 + vec3(time * 0.004, 0.0, time * 0.002));
          col += veilColor * band * smoothstep(0.35, 0.85, wisps) * 0.22 * star_fade;
          vec3 m = normalize(moonDir);
          float a = dot(d, m);
          float disc = smoothstep(0.99955, 0.9997, a);
          float craters = 0.82 + 0.18 * hw_fbm(d * 380.0);
          col = mix(col, moonColor * craters * 2.2, disc);
          col += moonColor * pow(max(a, 0.0), 900.0) * 0.6;
          col += moonColor * pow(max(a, 0.0), 40.0) * 0.12;
          col += horizon * 0.35 * exp(-abs(h) * 14.0);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    mat.toneMapped = true;
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1000; // after opaque geometry: only uncovered pixels pay for the sky
    this.mesh.name = 'sky';
  }

  update(time: number): void {
    this.uniforms.time.value = time;
  }
}
