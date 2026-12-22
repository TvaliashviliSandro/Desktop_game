// weather.gd: soft snowfall that follows the camera and slow mist wisps rising from the Hush.
// Both are animated entirely in the vertex shader (no per-frame CPU work, one draw call each):
// snow is a box of points that wraps around the view, mist is a set of instanced billboards.
// Phone: ~1/3 of the flakes and no mist (weather.gd set_quality). Blizzards (Dangers) bend and speed
// up the snow; regions scale the amount (main.gd: amount = 2600 * region snow).
import * as THREE from 'three';
import type { Game, System } from '../core/Game';
import { softTexture } from './props';

const BOX = new THREE.Vector3(48, 34, 48);

export class Weather implements System {
  readonly snow: THREE.Points;
  readonly mist: THREE.Mesh | null = null;
  private snowU = {
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector3() },
    uBox: { value: BOX.clone() },
    uVel: { value: new THREE.Vector3(0.3, -1.6, 0.1) },
    uSpeedVar: { value: 0.5 },
    uScale: { value: 400 },
    uColor: { value: new THREE.Color().setRGB(0.9, 0.94, 1.0, THREE.SRGBColorSpace) },
    uTex: { value: softTexture() },
  };
  private mistU = {
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector3() },
    uColor: { value: new THREE.Color().setRGB(0.25, 0.28, 0.38, THREE.SRGBColorSpace) },
    uTex: { value: softTexture() },
  };
  private maxFlakes: number;
  private regionScale = 0.6;
  storm = 0;
  private tmp = new THREE.Vector3();
  private size = new THREE.Vector2();

  constructor(private game: Game) {
    const phone = game.quality.level === 'phone';
    this.maxFlakes = Math.ceil((phone ? 900 : 2600) * 1.6);
    const n = this.maxFlakes;
    const p = new Float32Array(n * 3), r = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      p[i * 3] = Math.random(); p[i * 3 + 1] = Math.random(); p[i * 3 + 2] = Math.random();
      r[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('aRand', new THREE.BufferAttribute(r, 1));
    this.snow = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this.snowU,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aRand;
        uniform float uTime; uniform vec3 uCenter; uniform vec3 uBox; uniform vec3 uVel; uniform float uSpeedVar; uniform float uScale;
        varying float vA;
        void main() {
          vec3 v = uVel * (1.0 + (aRand - 0.5) * uSpeedVar);
          vec3 p = position * uBox + v * uTime;
          p += 0.35 * vec3(sin(uTime * 0.9 + aRand * 40.0), 0.0, cos(uTime * 0.7 + aRand * 31.0)); // turbulence
          vec3 w = uCenter + mod(p - uCenter + uBox * 0.5, uBox) - uBox * 0.5;
          vec4 mv = viewMatrix * vec4(w, 1.0);
          gl_Position = projectionMatrix * mv;
          float d = -mv.z;
          gl_PointSize = max(1.5, 0.07 * (0.6 + 0.8 * aRand) * uScale / max(d, 0.1));
          vec3 rel = abs(w - uCenter) / (uBox * 0.5);
          float edge = 1.0 - smoothstep(0.75, 1.0, max(rel.x, max(rel.y, rel.z)));
          vA = 0.95 * edge * smoothstep(1.5, 4.0, d) * (1.0 - smoothstep(30.0, 45.0, d));
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform sampler2D uTex;
        varying float vA;
        void main() {
          float a = texture2D(uTex, gl_PointCoord).a * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor, a);
          #include <colorspace_fragment>
        }`,
    }));
    this.snow.frustumCulled = false;
    this.snow.renderOrder = 30;
    this.snow.name = 'snow';
    game.renderer.scene.add(this.snow);
    this.setRegionSnow(0.6);

    if (!phone) {
      const m = 90;
      const base = new THREE.PlaneGeometry(1, 1);
      const ig = new THREE.InstancedBufferGeometry();
      ig.index = base.index;
      ig.setAttribute('position', base.getAttribute('position'));
      ig.setAttribute('uv', base.getAttribute('uv'));
      const s = new Float32Array(m * 4);
      for (let i = 0; i < m; i++) {
        s[i * 4] = Math.random() * 180 - 90; s[i * 4 + 1] = Math.random() * 180 - 90;
        s[i * 4 + 2] = Math.random(); s[i * 4 + 3] = 6 + Math.random() * 8;
      }
      ig.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4));
      ig.instanceCount = m;
      const mist = new THREE.Mesh(ig, new THREE.ShaderMaterial({
        uniforms: this.mistU,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          attribute vec4 aSeed;
          uniform float uTime; uniform vec3 uCenter;
          varying vec2 vUv; varying float vA;
          void main() {
            float k = fract(uTime / 14.0 + aSeed.z);
            vec3 p = vec3(uCenter.x + aSeed.x, uCenter.y + k * 14.0 * (0.2 + 0.4 * aSeed.z), uCenter.z + aSeed.y);
            p.x += k * 14.0 * 0.15 * k; // gentle drift
            vec4 mv = viewMatrix * vec4(p, 1.0);
            float size = aSeed.w;
            mv.xy += position.xy * size;
            gl_Position = projectionMatrix * mv;
            vUv = uv;
            vA = (k < 0.3 ? k / 0.3 : 1.0 - (k - 0.3) / 0.7) * 0.22 * (1.0 - smoothstep(90.0, 140.0, -mv.z));
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor; uniform sampler2D uTex;
          varying vec2 vUv; varying float vA;
          void main() {
            float a = texture2D(uTex, vUv).a * 0.8 * vA;
            if (a < 0.004) discard;
            gl_FragColor = vec4(uColor, a);
            #include <colorspace_fragment>
          }`,
      }));
      mist.frustumCulled = false;
      mist.renderOrder = 25;
      mist.name = 'mist';
      game.renderer.scene.add(mist);
      this.mist = mist;
    }
  }

  /** main.gd _update_region: snow.amount = 2600 * region snow (scaled down on phones) */
  setRegionSnow(scale: number): void {
    this.regionScale = scale;
    const per = this.game.quality.level === 'phone' ? 900 : 2600;
    this.snow.geometry.setDrawRange(0, Math.min(this.maxFlakes, Math.round(per * scale)));
  }

  /** dangers.gd _apply_storm_look: sideways, faster snow */
  setStorm(s: number): void {
    this.storm = s;
    // velocity ≈ direction·speed + the particle gravity over a flake's life
    const dir = this.tmp.set(0.3 + 2.6 * s, -1, 0.1 + 0.8 * s).normalize();
    const sp = 1.7 + 7.5 * s;
    this.snowU.uVel.value.copy(dir).multiplyScalar(sp).add(new THREE.Vector3((0.25 + 5 * s) * 1.5, -0.35 * 1.5, (0.1 + 1.5 * s) * 1.5));
  }

  update(dt: number): void {
    const cam = this.game.renderer.camera.position, f = this.game.rig.focusS;
    this.snowU.uTime.value += dt;
    // weather.gd: snow box around a point 40% of the way from the camera to the focus
    this.snowU.uCenter.value.copy(cam).lerp(f, 0.4);
    this.snowU.uScale.value = this.game.renderer.renderer.getDrawingBufferSize(this.size).y / (2 * Math.tan(THREE.MathUtils.degToRad(this.game.renderer.camera.fov) / 2));
    if (this.mist) {
      this.mistU.uTime.value += dt;
      this.mistU.uCenter.value.set(Math.round(f.x / 8) * 8, this.game.hushLevel + 0.5, Math.round(f.z / 8) * 8);
    }
  }
}
