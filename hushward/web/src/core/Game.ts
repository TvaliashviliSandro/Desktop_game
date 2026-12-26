// Game: owns the modules and runs the loop.
//
//   requestAnimationFrame → input → fixed-step simulation (systems.fixedUpdate, 60 Hz) →
//   frame update (systems.update) → camera → terrain streaming (time-sliced) → render → UI
//
// Gameplay ports plug in as Systems (see ARCHITECTURE.md): game.addSystem(new Pilgrims(game)).
import * as THREE from 'three';
import { loadTexture } from '../render/textures';
import { EventBus } from './EventBus';
import { Profiler } from './Profiler';
import { detectQuality, isTouchDevice, type Quality } from './Quality';
import { Renderer } from '../render/Renderer';
import { World } from '../world/World';
import { CameraRig } from '../camera/CameraRig';
import { Tools } from '../game/Tools';
import { Economy } from '../game/Economy';
import { Input } from '../input/Input';
import { UI } from '../ui/UI';
import { GodotRandom } from './GodotRandom';

export interface System {
  /** called once after the world is ready */
  start?(game: Game): void | Promise<void>;
  /** fixed simulation step (game.fixedDt seconds; scaled by game.timeScale) */
  fixedUpdate?(dt: number): void;
  /** once per rendered frame (real seconds); alpha = fraction to the next fixed step */
  update?(dt: number, alpha: number): void;
  dispose?(): void;
}

export interface GameOptions {
  seed?: number;
  saveId?: string;
}

export class Game {
  readonly quality: Quality;
  readonly events = new EventBus();
  readonly profiler = new Profiler();
  readonly renderer: Renderer;
  readonly world: World;
  readonly rig: CameraRig;
  readonly economy: Economy;
  readonly tools: Tools;
  readonly input: Input;
  readonly ui: UI;
  readonly seed: number;
  /** the run's RandomNumberGenerator (main.gd rng), seeded like Godot */
  readonly rng: GodotRandom;
  private systems: System[] = [];

  /** fixed simulation step (Godot physics ticks at 60 Hz) */
  readonly fixedDt = 1 / 60;
  /** game speed (1x / 2x / 3x in the dock) */
  timeScale = 1;
  /** fixed steps per frame at most (tests raise it to run the simulation faster than the renderer) */
  maxSteps = 5;
  paused = false;
  /** world time in simulated seconds */
  time = 0;
  /** the Hush surface height (hush.gd port will drive this) */
  hushLevel = -1000;
  spawn = new THREE.Vector3();
  ready = false;

  private acc = 0;
  private lastT = 0;
  private raf = 0;
  private frameEma = 16.7;
  private scaleT = 0;
  /** test/debug autopilot: fly the focus toward -Z at this many m/s */
  autopilot = 0;

  constructor(canvas: HTMLCanvasElement, uiParent: HTMLElement, opts: GameOptions = {}) {
    this.quality = detectQuality();
    const params = new URLSearchParams(location.search);
    this.seed = opts.seed ?? (Number(params.get('seed')) || 20261220);
    this.rng = new GodotRandom(this.seed);
    this.renderer = new Renderer(canvas, this.quality, null);
    const q = this.quality;
    this.world = new World(this.seed, this.renderer.mountain, {
      viewDistance: q.viewDistance, lodFactor: q.lodFactor, maxLevel: q.maxLevel, budgetMs: q.streamBudgetMs,
      maxUploads: q.maxUploadsPerFrame, workers: q.workers, shadows: q.shadows,
    }, opts.saveId ?? params.get('save') ?? 'run');
    this.renderer.scene.add(this.world.object3d);
    this.world.onEdited((box) => this.events.emit('terrain:edited', { box }));
    this.rig = new CameraRig(this.renderer.camera, this.world);
    this.economy = new Economy(this.events);
    this.tools = new Tools(this.world, this.renderer.camera, canvas, this.events, this.economy, this.renderer.mountainUniforms);
    this.renderer.scene.add(this.tools.preview);
    this.input = new Input(canvas, this.rig, this.tools, this.world, this.events);
    this.ui = new UI(this, uiParent);
    this.tools.setMoveMode(isTouchDevice());
    this.autopilot = Number(params.get('fly')) || 0;

    const resize = (): void => this.renderer.resize(canvas.clientWidth, canvas.clientHeight);
    window.addEventListener('resize', resize);
    resize();
  }

  addSystem<T extends System>(s: T): T {
    this.systems.push(s);
    if (this.ready) void s.start?.(this);
    return s;
  }

  async init(): Promise<void> {
    // rock detail texture made with Material Maker (assets/textures/mm_rock_albedo.png)
    try {
      const { ready } = loadTexture('assets/textures/mm_rock_albedo.png', (t) => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = this.quality.level === 'phone' ? 2 : 8;
      });
      const t = await ready;
      this.renderer.mountainUniforms.rockTex.value = t;
      this.renderer.mountain.defines!.HAS_ROCK_TEX = '';
      this.renderer.mountain.needsUpdate = true;
    } catch (e) {
      console.warn('rock texture missing (procedural rock only)', e);
    }
    try {
      const n = await this.world.loadEdits();
      if (n) console.info(`restored ${n} edited chunks`);
    } catch (e) {
      console.warn('edits not restored', e);
    }
    // Find a flat starting meadow at the foot of the range (main.gd _ready).
    this.spawn.copy(this.world.findFlatSite({ x: 0, y: 0, z: 0 }, 60, 40, this.rng));
    const sy = this.spawn.y;
    this.rig.focus.copy(this.spawn);
    this.rig.distance = 40;
    this.rig.snap();
    this.hushLevel = sy - 26;
    this.economy.add(0);
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private async onWorldReady(): Promise<void> {
    this.ready = true;
    await this.renderer.precompile().catch(() => {});
    for (const s of this.systems) await s.start?.(this);
    // systems add objects in start() (and the rules port builds the camp): compile what they brought now,
    // still behind the loading screen, instead of on the first frame that draws it
    await this.renderer.precompile().catch(() => {});
    this.events.emit('world:ready', {});
  }

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const t0 = performance.now();
    const dtMs = now - this.lastT;
    this.lastT = now;
    const dt = Math.min(0.1, Math.max(0, dtMs / 1000));

    this.input.update();
    if (this.autopilot) {
      this.rig.stopFollowing();
      this.rig.focus.z -= this.autopilot * dt;
    }
    // fixed-step simulation
    if (!this.paused && this.ready) {
      this.acc += dt * this.timeScale;
      let steps = 0;
      while (this.acc >= this.fixedDt && steps < this.maxSteps) {
        this.acc -= this.fixedDt;
        this.time += this.fixedDt;
        this.economy.fixedUpdate(this.fixedDt);
        for (const s of this.systems) s.fixedUpdate?.(this.fixedDt);
        steps++;
      }
      if (steps === this.maxSteps) this.acc = 0; // never spiral
    }
    const alpha = this.acc / this.fixedDt;
    for (const s of this.systems) s.update?.(dt, alpha);

    this.rig.update(dt);
    if (this.ready) this.tools.update(dt);
    const ts = performance.now();
    this.world.update(this.rig.focusS, this.renderer.camera);
    const stream = performance.now() - ts;
    this.renderer.update(dt, this.rig.focusS, this.hushLevel);
    this.renderer.render();
    this.ui.update(dt);

    if (!this.ready) {
      const st = this.world.streamer;
      const near = st.nearReady(this.rig.focusS, 40);
      this.ui.setLoading(st.progress(), near);
      if (near) void this.onWorldReady();
    }
    this.profiler.push({ t: t0, dt: dtMs, js: performance.now() - t0, stream });
    if (this.ready && this.quality.adaptiveResolution) this.adaptResolution(dtMs);
  };

  /** Dynamic resolution (phones): hold the target frame rate by trading pixels, a step every 1.5 s. */
  private adaptResolution(dtMs: number): void {
    if (dtMs > 250) return; // tab was hidden / paused
    this.frameEma += (dtMs - this.frameEma) * 0.05;
    this.scaleT += dtMs;
    if (this.scaleT < 3000) return; // slow steps: frequent resolution changes look like jitter
    this.scaleT = 0;
    const target = 1000 / this.quality.targetFps;
    const r = this.renderer;
    if (this.frameEma > target * 1.3 && r.dynScale > this.quality.minRenderScale) {
      r.setDynamicScale(Math.max(this.quality.minRenderScale, r.dynScale * 0.9));
    } else if (this.frameEma < target * 0.8 && r.dynScale < 1) {
      r.setDynamicScale(Math.min(1, r.dynScale * 1.05));
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    for (const s of this.systems) s.dispose?.();
    this.world.dispose();
  }
}
