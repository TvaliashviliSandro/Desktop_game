// UI layer (hud.gd + ui/* + pause_menu.gd + extras/buttons.gd, game_speed.gd, tutorial.gd): an HTML/CSS/SVG
// overlay on top of the canvas. Sizes follow the Godot design space (1600 × 720 on phones) through one
// scale, --k (CSS px per design px), with floors for readable text and ≥ 48 px touch targets; safe-area
// insets come from env(safe-area-inset-*). Everything animates with transforms / opacity, and DOM writes
// happen only when a value changes.
//
// The UI also owns the meta systems (section C of CONTRACT.md): settings, feature switches, game speed,
// save & continue, audio, and the phone hooks (Android back button, pause in the background).
import * as THREE from 'three';
import type { Game } from '../core/Game';
import { ext, onExt } from '../meta/contract';
import { ensureStubs } from '../meta/stubs';
import { Settings } from '../meta/Settings';
import { Features } from '../meta/Features';
import { GameSpeed } from '../meta/GameSpeed';
import { SaveGame, saveBest } from '../meta/SaveGame';
import { exitApp, installPhone, isNative } from '../meta/Phone';
import { Audio } from '../audio/Audio';
import { Status } from './Status';
import { Compass } from './Compass';
import { Indicators } from './Indicators';
import { ToolBar } from './ToolBar';
import { Caption, regionCard, TipCard } from './Messages';
import { GameOver, Title } from './Screens';
import { PauseMenu } from './PauseMenu';
import { Dock, SpeedPill } from './Dock';
import { Tutorial } from './Tutorial';
import { PhoneHud } from './PhoneHud';
import { el, isTouch, toggle } from './dom';
import './ui.css';

export class UI {
  readonly root: HTMLDivElement;
  readonly touch = isTouch();
  readonly settings: Settings;
  readonly features: Features;
  readonly speed: GameSpeed;
  readonly save: SaveGame;
  readonly audio: Audio;
  /** desktop HUD (null on touch layouts, which use `phone`) */
  readonly status: Status | null;
  readonly compass: Compass | null;
  readonly indicators: Indicators;
  readonly toolbar: ToolBar | null;
  readonly phone: PhoneHud | null;
  readonly dock: Dock | null;
  readonly pill: SpeedPill;
  readonly caption: Caption;
  readonly tips: TipCard;
  readonly title: Title;
  readonly over: GameOver;
  readonly pause: PauseMenu;
  readonly tutorial: Tutorial;
  private play: HTMLDivElement;
  private label: HTMLDivElement;
  private debug: HTMLDivElement | null = null;
  private loading: HTMLDivElement;
  private loadingBar: HTMLDivElement;
  private loaded = false;
  private debugT = 0;
  private layoutT = 0;
  private playA = 0;
  private tmp = new THREE.Vector3();
  private k = 1;
  private wasStarted = false;
  private overShown = false;

  constructor(private game: Game, parent: HTMLElement) {
    this.root = el('div', '', parent);
    this.root.id = 'ui';
    toggle(this.root, 'touch', this.touch);
    toggle(document.documentElement, 'touch', this.touch);

    this.settings = new Settings(game.quality.level);
    this.features = new Features();
    ext(game).features = this.features;
    this.speed = new GameSpeed(game, this.features.enabled('game_speed'));
    this.save = new SaveGame(game);
    this.audio = new Audio(game);
    ext(game).audio = this.audio;
    ext(game).hud = this;
    game.rig.sensitivity = this.settings.data.sensitivity;
    this.audio.setVolume(this.settings.data.volume);
    this.audio.setMusicVolume(this.settings.data.music);

    // ---- playing HUD (fades in when the journey begins)
    this.play = el('div', 'play', this.root);
    this.indicators = new Indicators(game, this.play);
    this.indicators.jumpEnabled = this.features.enabled('click_to_jump');
    const message = (t: string, s: number): void => this.message(t, s);
    if (this.touch) {
      // phones: one compact HUD around the edges, the mountain fills the screen (PhoneHud.ts)
      this.status = null;
      this.compass = null;
      this.toolbar = null;
      this.dock = null;
      this.phone = new PhoneHud(game, this.play, this.speed, { menu: () => this.togglePause(), message });
    } else {
      this.phone = null;
      this.status = new Status(game, this.play);
      this.compass = this.features.enabled('compass') ? new Compass(game, this.play) : null;
      this.toolbar = new ToolBar(game, this.play, this.touch);
      this.dock = this.features.enabled('buttons') ? new Dock(game, this.play, this.touch, this.speed, { menu: () => this.togglePause(), message }) : null;
    }
    this.pill = new SpeedPill(this.play, this.speed);
    this.label = el('div', 'cost-label', this.play);

    // ---- words
    this.caption = new Caption(this.root, this.touch);
    this.tips = new TipCard(this.root, this.touch);
    this.tutorial = new Tutorial(game, this.root, this.touch, this.features.enabled('tutorial'), message);

    // ---- screens
    this.title = new Title(this.root, this.touch, { begin: () => this.begin(), continueRun: () => this.continueRun() });
    this.over = new GameOver(this.root, this.touch, {
      continueEndless: () => {
        ext(game).state?.continueEndless();
        this.over.hide();
        this.overShown = false;
      },
      restart: () => this.restart(),
    });
    this.pause = new PauseMenu(game, this.root, this.touch, this.settings, this.features, {
      resume: () => this.setPaused(false),
      restart: () => this.restart(),
      quit: () => this.quit(),
      setVolume: (v) => this.audio.setVolume(v),
      setMusic: (v) => this.audio.setMusicVolume(v),
      toggleFullscreen: () => this.toggleFullscreen(),
    });

    this.loading = el('div', 'loading', this.root, '<div class="title">HUSHWARD</div><div class="sub">The mountain wakes…</div><div class="bar"><div></div></div>');
    this.loadingBar = this.loading.querySelector('.bar > div')!;
    if (new URLSearchParams(location.search).has('debug')) this.debug = el('div', 'debug', this.root);

    // ---- events
    const ev = game.events;
    ev.on('hud:message', ({ text, seconds }) => this.message(text, seconds));
    onExt(game, 'tip', ({ key, text }) => this.tips.tip(key, text));
    onExt(game, 'story', ({ text }) => this.message(text, 7));
    onExt(game, 'region:changed', ({ index, name, line }) => {
      if (index > 0) regionCard(this.root, name, line); // main.gd: no card for the first region
    });
    onExt(game, 'game:over', ({ victory }) => this.showOver(victory));
    ev.once('world:ready', () => this.onReady());
    window.addEventListener('keydown', (e) => this.key(e));
    window.addEventListener('resize', () => this.layout());
    void installPhone({
      back: () => this.back(),
      background: () => this.background(),
      foreground: () => this.audio.foreground(),
    });
    this.layout();
    (window as unknown as { hushUI: UI }).hushUI = this;
  }

  // ------------------------------------------------------------------ flow

  private onReady(): void {
    const stubs = ensureStubs(this.game);
    void stubs;
    const st = ext(this.game).state!;
    st.difficulty = this.settings.data.difficulty;
    const q = new URLSearchParams(location.search);
    if (q.has('continue') && SaveGame.exists()) this.continueRun();
    else if (q.has('autostart') || q.has('fresh')) this.begin();
    else this.title.show();
  }

  begin(): void {
    const st = ext(this.game).state;
    if (!st || st.started || !this.game.ready) return;
    this.audio.unlock();
    st.begin();
    this.title.hide();
  }

  continueRun(): void {
    const st = ext(this.game).state;
    if (!st || st.started || !this.game.ready) return;
    this.audio.unlock();
    if (this.save.continueRun()) this.title.hide();
  }

  private restarting = false;

  async restart(): Promise<void> {
    if (this.restarting) return;
    this.restarting = true;
    this.setPaused(false);
    const st = ext(this.game).state;
    // Restart = a clean mountain: drop the checkpoint and every dug hole / bridge. Saving stops first, so
    // neither the 3 s autosave nor the flush when the page unloads can write the edits back, and the
    // reload waits for the wipe (it used to keep the edits whenever a checkpoint existed).
    const pers = this.game.world.persistence;
    pers.stop();
    SaveGame.erase();
    try {
      await pers.clear();
    } catch {
      /* reload anyway */
    }
    SaveGame.erase();
    if (st && !(st as { isStub?: boolean }).isStub) {
      st.restart();
      this.over.hide();
      this.overShown = false;
    } else location.reload();
  }

  private quit(): void {
    if (isNative()) void exitApp();
    else {
      window.close();
      location.reload();
    }
  }

  private showOver(victory: boolean): void {
    if (this.overShown) return;
    this.overShown = true;
    const st = ext(this.game).state;
    const lit = st?.beaconsLit ?? 0;
    const climb = st?.maxClimb ?? 0;
    const best = saveBest(lit, climb);
    this.tips.hold = true;
    setTimeout(() => this.over.show(victory, { climb, lit, lost: st?.lost ?? 0, best }), victory ? 400 : 1200);
  }

  message(text: string, seconds: number): void {
    this.caption.show(text, seconds);
  }

  // ------------------------------------------------------------------ pause

  setPaused(on: boolean): void {
    if (on === this.pause.visible) return;
    if (on) {
      this.game.tools.cancelStroke();
      this.phone?.closeAll();
      this.pause.open();
    } else this.pause.close();
    this.game.paused = on;
    this.speed.menuOpen = on;
    this.dock && toggle(this.dock.root, 'hidden', on);
  }

  togglePause(): void {
    this.setPaused(!this.pause.visible);
  }

  private back(): void {
    if (this.pause.visible) this.setPaused(false);
    else if (!this.title.visible) this.setPaused(true);
  }

  private background(): void {
    const st = ext(this.game).state;
    if (st?.started && !st.gameOver && !this.pause.visible) this.setPaused(true);
    this.audio.background();
    void this.game.world.persistence.flush();
  }

  private toggleFullscreen(): void {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
    this.settings.set('fullscreen', !document.fullscreenElement);
  }

  private key(e: KeyboardEvent): void {
    if ((e.target as HTMLElement)?.tagName === 'INPUT' && e.code !== 'Escape') return;
    if (e.repeat) return;
    const st = ext(this.game).state;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (!this.title.visible || this.pause.visible) this.togglePause();
      return;
    }
    if (e.code === 'F11' && !isNative()) {
      e.preventDefault();
      this.toggleFullscreen();
      return;
    }
    if (this.pause.visible || !st) return;
    switch (e.code) {
      case 'Enter':
      case 'NumpadEnter':
        if (!st.started) this.begin();
        break;
      case 'Space':
        e.preventDefault();
        if (!st.started) this.begin();
        else if (!st.gameOver) st.toggleHalt();
        break;
      case 'KeyL':
        if (!st.started && this.title.hasContinue) this.continueRun();
        break;
      case 'KeyC':
        if (st.victory && st.gameOver) {
          st.continueEndless();
          this.over.hide();
          this.overShown = false;
        }
        break;
      case 'KeyR':
        if (st.gameOver) void this.restart();
        break;
    }
  }

  // ------------------------------------------------------------------ layout

  /** --k: CSS px per Godot design px (min of height/720 and width/1600), floored for phones. */
  private layout(): void {
    const w = window.innerWidth, h = window.innerHeight;
    let k = Math.min(h / 720, w / 1600);
    k = Math.max(this.touch ? 0.56 : 0.5, Math.min(1.35, k));
    this.k = k;
    this.root.style.setProperty('--k', `${k}px`);
    toggle(this.root, 'small', h < 520);
    this.compass?.setScale(k);
    this.indicators.resize(w, h);
    this.indicators.textScale = Math.max(11, 12 * k) / 12;
    this.layoutT = 0;
    requestAnimationFrame(() => this.toolbar?.placeHint());
  }

  /** Where edge markers may sit: clear of the status panel, the dock and the tool bar. */
  private measure(): void {
    const w = window.innerWidth, h = window.innerHeight;
    if (this.phone) {
      const p = this.phone;
      const s = p.status.getBoundingClientRect(), more = p.more.getBoundingClientRect();
      const fab = p.fab.getBoundingClientRect(), halt = p.halt.getBoundingClientRect(), undo = p.undo.getBoundingClientRect();
      const avoid = [s, more, fab, halt, undo, p.hush.getBoundingClientRect()];
      if (p.recenter.classList.contains('show')) avoid.push(p.recenter.getBoundingClientRect());
      const tip = this.tips.root.getBoundingClientRect();
      if (tip.width) avoid.push(tip);
      this.indicators.avoid = avoid;
      this.indicators.safe = { x0: s.left + 30, y0: s.bottom + 30, x1: w - 40, y1: h - 40 };
      return;
    }
    const s = this.status!.root.getBoundingClientRect();
    const tb = this.toolbar!.bar.getBoundingClientRect();
    const halt = this.toolbar!.halt.getBoundingClientRect();
    const avoid = [s, tb, halt];
    let x0 = 70 * this.k + 10;
    if (this.dock && !this.dock.folded) {
      const d = this.dock.root.getBoundingClientRect();
      avoid.push(d);
      x0 = Math.max(x0, d.right + 34);
    }
    const tip = this.tips.root.getBoundingClientRect();
    if (tip.width) avoid.push(tip);
    this.indicators.avoid = avoid;
    const m = this.touch ? 30 : 34;
    this.indicators.safe = { x0, y0: s.bottom + m, x1: w - Math.max(44, 70 * this.k) - (this.touch ? 0 : 10), y1: tb.top - (this.touch ? 52 : 50) };
    void h;
  }

  setLoading(progress: number, done: boolean): void {
    this.loadingBar.style.width = `${Math.round(progress * 100)}%`;
    if (done && !this.loaded) {
      this.loaded = true;
      this.loading.classList.add('hidden');
    }
  }

  // ------------------------------------------------------------------ per frame (real seconds)

  update(dt: number): void {
    const g = ext(this.game);
    const st = g.state;
    const playing = !!st?.started && !st.gameOver;
    if (st?.started && !this.wasStarted) {
      this.wasStarted = true;
      this.title.hide();
    } else if (st && !st.started && this.wasStarted) {
      // an in-place restart (rules port): back to the title
      this.wasStarted = false;
      if (this.game.ready) this.title.show();
    }
    if (st?.gameOver && !this.overShown && !st.victory && (g.pilgrims?.count() ?? 1) === 0) this.showOver(false);
    // the playing HUD fades in / out (hud.gd play.modulate)
    const want = playing ? 1 : 0;
    const a = this.playA + Math.sign(want - this.playA) * Math.min(Math.abs(want - this.playA), dt * (want > 0.5 ? 1.2 : 2));
    if (a !== this.playA) {
      this.playA = a;
      this.play.style.opacity = a.toFixed(3);
      this.play.style.visibility = a > 0.01 ? 'visible' : 'hidden';
    }
    this.tips.hold = !playing;

    this.speed.update(dt);
    this.save.update(dt);
    this.audio.update(dt);
    this.caption.update(dt);
    this.tips.update(dt);
    this.tutorial.update(dt);
    toggle(this.tutorial.root, 'yield', this.tips.showing);
    if (a > 0.01) {
      this.status?.update(dt);
      this.compass?.update();
      this.pill.update();
      this.toolbar?.update(dt);
      this.phone?.update(dt);
      this.dock?.update(dt);
      this.layoutT -= dt;
      if (this.layoutT <= 0) {
        this.layoutT = 0.5;
        this.measure();
      }
      this.indicators.update(dt);
      this.costLabel();
    }
    if (this.debug) this.debugInfo(dt);
  }

  /** cost label above the cursor (Label3D in Godot) */
  private costLabel(): void {
    const l = this.game.tools.label;
    if (l.visible) {
      const p = this.tmp.copy(l.pos).project(this.game.renderer.camera);
      if (p.z < 1) {
        // (the canvas fills the window: innerWidth/Height never force a layout, clientWidth can)
        this.label.style.transform = `translate3d(${(((p.x + 1) / 2) * innerWidth).toFixed(1)}px,${(((1 - p.y) / 2) * innerHeight).toFixed(1)}px,0) translate(-50%,-100%)`;
        if (this.label.textContent !== l.text) this.label.textContent = l.text;
        this.label.style.color = l.color;
        this.label.style.display = 'block';
        return;
      }
    }
    if (this.label.style.display !== 'none') this.label.style.display = 'none';
  }

  private debugInfo(dt: number): void {
    this.debugT -= dt;
    if (this.debugT > 0 || !this.debug) return;
    this.debugT = 0.25;
    const s = this.game.profiler.summary();
    const st = this.game.world.streamer;
    const info = this.game.renderer.renderer.info;
    this.debug.textContent =
      `${s.fps} fps · main ${s.jsAvg.toFixed(1)}/${s.jsMax.toFixed(1)} ms · stream ${s.streamMax.toFixed(1)} ms\n` +
      `workers ${st.pool.size} · queue ${st.queueLength} · jobs ${st.pool.jobsDone} · avg ${(st.pool.workerMs / Math.max(1, st.pool.jobsDone)).toFixed(0)} ms\n` +
      `cols ${st.nodes.size} · meshes ${st.visibleMeshes()} · draws ${info.render.calls} · tris ${(info.render.triangles / 1000).toFixed(0)}k · ${this.game.quality.level} · res ${(this.game.renderer.dynScale * 100).toFixed(0)}% · ${this.game.timeScale}×`;
  }
}
