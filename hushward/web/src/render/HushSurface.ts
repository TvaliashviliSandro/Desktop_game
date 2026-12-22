// The Hush (hush.gdshader + hush.gd's surface): a huge dark, breathing fog sheet that follows the camera
// and rises. Ground below its level is shaded by the mountain material (it already looks "seen through
// the Hush"), so this plane only fills what no terrain covers: it is drawn just in front of the far
// plane, after the terrain and before the sky. No depth texture pass needed (cheap on phones).
import * as THREE from 'three';
import { HUSH_SHADE, NOISE2 } from './glsl';
import type { Sky } from './Sky';
import type { MountainUniforms } from './MountainMaterial';

export class HushSurface {
  readonly mesh: THREE.Mesh;
  level = -30;

  constructor(phone: boolean, sky: Sky, mountain: MountainUniforms) {
    const uniforms = {
      ...THREE.UniformsLib.fog,
      hushDeep: mountain.hushDeep,
      hushEdge: mountain.hushEdge,
      hushTime: mountain.hushTime,
      horizon: sky.uniforms.horizon,
      ground: sky.uniforms.ground,
    };
    const mat = new THREE.ShaderMaterial({
      uniforms,
      defines: { HUSH_OCT: phone ? 3 : 5 },
      fog: true,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        varying vec3 vW;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vW = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          gl_Position.z = gl_Position.w * 0.99999; // behind everything but the sky
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <fog_pars_fragment>
        uniform vec3 horizon; uniform vec3 ground;
        varying vec3 vW;
        ${NOISE2}
        ${HUSH_SHADE}
        void main() {
          vec3 col = hushShade(vW.xz, 1.0);
          vec3 d = normalize(vW - cameraPosition);
          vec3 skyc = mix(horizon * 0.6, ground, smoothstep(0.0, 0.2, -d.y)) + horizon * 0.35 * exp(-abs(d.y) * 14.0);
          float edge = 1.0 - smoothstep(700.0, 1900.0, length(vW.xz - cameraPosition.xz));
          col = mix(skyc, col, 0.97 * edge);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 999;
    this.mesh.name = 'hush';
  }

  /** Follow the camera on a 50 m grid (hush.gd), at the current level. */
  update(cameraPos: THREE.Vector3): void {
    this.mesh.position.set(Math.round(cameraPos.x / 50) * 50, this.level, Math.round(cameraPos.z / 50) * 50);
  }
}
