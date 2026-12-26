// Renderer: three.js scene, camera, lights (cold moon + sky fill + sky ambient), sky, Hush, fog.
// Port of main.gd _build_environment. Two quality levels (see core/Quality.ts).
import * as THREE from 'three';
import type { Quality } from '../core/Quality';
import { patchFogChunks } from './Fog';
import { createMountainMaterial, type MountainUniforms } from './MountainMaterial';
import { Sky } from './Sky';
import { uploadTextures } from './textures';
import { HushSurface } from './HushSurface';

/** Direction the moonlight comes FROM: Godot sun rotation (-32°, 150°, 0). */
export const MOON_DIR = new THREE.Vector3(0.424, 0.53, -0.734).normalize();

export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly sun: THREE.DirectionalLight;
  readonly fill: THREE.DirectionalLight;
  readonly ambient: THREE.HemisphereLight;
  readonly sky: Sky;
  readonly hush: HushSurface;
  readonly mountain: THREE.MeshStandardMaterial;
  readonly mountainUniforms: MountainUniforms;
  readonly fog: THREE.FogExp2;
  private time = 0;

  constructor(readonly canvas: HTMLCanvasElement, readonly quality: Quality, rockTex: THREE.Texture | null) {
    patchFogChunks({ edge: quality.viewDistance * 0.92, heightBoost: 1.6, heightBase: 6, heightFalloff: 0.06, lightFactor: 1.4 });
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: quality.antialias,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality.maxPixelRatio) * quality.renderScale);
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.25;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.camera = new THREE.PerspectiveCamera(55, 1, 0.3, Math.max(2000, quality.viewDistance * 2.5));
    this.scene.add(this.camera);

    // fog colour = the sky's horizon colour (see Fog.ts); keep them in step when regions change
    this.fog = new THREE.FogExp2(new THREE.Color().setRGB(0.2, 0.23, 0.33, THREE.SRGBColorSpace), 0.0035);
    this.scene.fog = this.fog;

    // Cold, low moon: long shadows, blue light. Lanterns are the only warmth in the world.
    this.sun = new THREE.DirectionalLight(new THREE.Color().setRGB(0.62, 0.7, 0.95, THREE.SRGBColorSpace), 1.35 * 2.2);
    this.sun.position.copy(MOON_DIR).multiplyScalar(200);
    this.scene.add(this.sun, this.sun.target);
    if (quality.shadows) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
      const c = this.sun.shadow.camera;
      c.left = c.bottom = -110;
      c.right = c.top = 110;
      c.near = 1;
      c.far = 600;
      this.sun.shadow.bias = -0.0008;
      this.sun.shadow.normalBias = 0.6;
    }
    // faint, shadowless sky fill from the other side: shadowed rock stays readable
    this.fill = new THREE.DirectionalLight(new THREE.Color().setRGB(0.45, 0.52, 0.75, THREE.SRGBColorSpace), 0.4 * 2.2);
    this.fill.position.set(-0.413, 0.766, 0.4925).multiplyScalar(200);
    this.scene.add(this.fill, this.fill.target);
    // ambient from the night sky (Godot: ambient source sky, energy 1.3)
    this.ambient = new THREE.HemisphereLight(
      new THREE.Color().setRGB(0.1, 0.13, 0.23, THREE.SRGBColorSpace),
      new THREE.Color().setRGB(0.04, 0.045, 0.06, THREE.SRGBColorSpace),
      1.6,
    );
    this.scene.add(this.ambient);

    const m = createMountainMaterial(quality.level === 'phone', rockTex);
    this.mountain = m.material;
    this.mountainUniforms = m.uniforms;

    this.sky = new Sky(quality.level === 'phone');
    this.sky.uniforms.moonDir.value.copy(MOON_DIR);
    this.sky.uniforms.horizon.value = this.fog.color; // shared: one colour for horizon and fog
    this.scene.add(this.sky.mesh);
    this.hush = new HushSurface(quality.level === 'phone', this.sky, this.mountainUniforms);
    this.scene.add(this.hush.mesh);
  }

  /** current dynamic resolution factor (1 = quality.renderScale) */
  dynScale = 1;

  setDynamicScale(f: number): void {
    this.dynScale = f;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality.maxPixelRatio) * this.quality.renderScale * f);
  }

  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  /** Per frame: time-based uniforms, Hush level, shadow camera follows the focus. */
  update(dt: number, focus: THREE.Vector3, hushLevel: number): void {
    this.time += dt;
    this.sky.update(this.time);
    this.mountainUniforms.hushTime.value = this.time;
    this.mountainUniforms.hushLevel.value = hushLevel;
    this.hush.level = hushLevel;
    this.hush.update(this.camera.position);
    if (this.quality.shadows) {
      // snap to texels to avoid shimmering
      const step = 220 / this.quality.shadowMapSize;
      const fx = Math.round(focus.x / step) * step, fz = Math.round(focus.z / step) * step;
      this.sun.target.position.set(fx, focus.y, fz);
      this.sun.position.set(fx, focus.y, fz).addScaledVector(MOON_DIR, 300);
    }
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  /** Compile every shader up front (avoids first-use hitches, e.g. when a beacon lights up). */
  async precompile(): Promise<void> {
    // without KHR_parallel_shader_compile three's compileAsync compiles synchronously anyway (and warns)
    if (this.renderer.extensions.has('KHR_parallel_shader_compile')) await this.renderer.compileAsync(this.scene, this.camera);
    else this.renderer.compile(this.scene, this.camera);
    // three checks a program's link status (and reads its logs) the first time it draws with it, and that
    // query waits for the driver to finish linking: 10-15 ms on the throttled phone profile the first time
    // a boulder or a beacon drew mid-game. Ask now, behind the loading screen.
    for (const p of this.renderer.info.programs ?? []) (p as unknown as { getUniforms(): unknown }).getUniforms();
    await uploadTextures(this.renderer);
  }
}
