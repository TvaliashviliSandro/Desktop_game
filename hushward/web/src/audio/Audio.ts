// Sound (audio.gd) on WebAudio. Sound is health: each living pilgrim adds a faint voice to a choir under
// the music; when the Hush comes close the music is muffled (never silenced) and the choir fades into it.
//
//   master ── volume (Settings: everything)
//     ├─ music bus ── low-pass (Hush muffle) ── gain (music volume, −3/−4 dB near/inside the Hush)
//     │     └─ two streaming <audio> players (crossfades)  … MusicDeck
//     ├─ song bus (choir) ── low-pass 12 kHz → 350 Hz near the Hush ── gain (−30 dB inside)
//     │     └─ 8 looped voices, started together so the chord stays in step
//     ├─ wind (looped)
//     └─ sfx (bell, grind, quiet, rumble), at most 6 at once
//
// Everything here runs on real time (UI.update's dt), never on game time: game speed never touches it.
// Music streams through <audio> elements, so a new track never decodes a whole file on the main thread;
// the short wavs (voices, wind, sfx) are decoded with decodeAudioData (off-thread) after the world is up.
import type { Game } from '../core/Game';
import { ext, onExt } from '../meta/contract';
import { MusicDeck } from './MusicDeck';

const DIR = 'assets/audio/';
const VOICES = 8;
const CHOIR_DB = -31;
const WIND_QUIET = 6;
const SFX_NAMES = ['bell', 'grind', 'quiet', 'rumble'];

export const dbToGain = (db: number): number => Math.pow(10, db / 20);
const moveToward = (a: number, b: number, d: number): number => (Math.abs(b - a) <= d ? b : a + Math.sign(b - a) * d);

export class Audio {
  readonly ctx: AudioContext | null;
  readonly master: GainNode | null = null;
  readonly music: MusicDeck | null = null;
  private songBus: GainNode | null = null;
  private songLP: BiquadFilterNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private voices: { src: AudioBufferSourceNode; gain: GainNode; db: number }[] = [];
  private wind: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private windBase = -14 - WIND_QUIET;
  private pitch = 1;
  private pitchFrom = 1;
  private pitchTo = 1;
  private pitchT = 1;
  private sfxPlaying = 0;
  private started = false;
  private unlocked = false;
  private songCut = 12000;
  private loading: Promise<void> | null = null;
  private hidden = false;

  constructor(private game: Game) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    this.ctx = AC ? new AC({ latencyHint: 'playback' }) : null;
    if (!this.ctx) return;
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.songLP = ctx.createBiquadFilter();
    this.songLP.type = 'lowpass';
    this.songLP.frequency.value = 12000;
    this.songBus = ctx.createGain();
    this.songBus.connect(this.songLP).connect(this.master);
    this.music = new MusicDeck(ctx, this.master, game);

    // Autoplay rules: the context starts suspended until a gesture (Android WebView allows it at once).
    const unlock = (): void => this.unlock();
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
    window.addEventListener('touchend', unlock, { capture: true });
    void ctx.resume().then(() => {
      if (ctx.state === 'running') this.unlock();
    });

    game.events.on('sfx', ({ name, db, pitch }) => this.sfx(name, db, pitch));
    game.events.once('world:ready', () => setTimeout(() => void this.preload(), 600));
    onExt(game, 'region:changed', ({ index }) => this.setRegion(index));
  }

  /** first user gesture: resume the context and start the title music */
  unlock(): void {
    if (!this.ctx || this.hidden) return;
    if (this.ctx.state !== 'running') void this.ctx.resume();
    if (this.unlocked) return;
    this.unlocked = true;
    this.music?.begin();
  }

  /** decode the short wavs one after another, off the critical path */
  preload(): Promise<void> {
    if (!this.ctx) return Promise.resolve();
    if (this.loading) return this.loading;
    const names = [...SFX_NAMES, 'wind', ...Array.from({ length: VOICES }, (_, i) => `voice_${i}`)];
    this.loading = (async () => {
      for (const n of names) {
        try {
          const r = await fetch(DIR + n + '.wav');
          const buf = await this.ctx!.decodeAudioData(await r.arrayBuffer());
          this.buffers.set(n, buf);
        } catch (e) {
          console.warn('audio missing', n, e);
        }
      }
      if (this.started) this.startLoops();
    })();
    return this.loading;
  }

  /** the journey begins: choir + wind (audio.gd start) */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.music?.begin();
    if (this.buffers.has('wind')) this.startLoops();
    else void this.preload();
  }

  private startLoops(): void {
    const ctx = this.ctx;
    if (!ctx || this.voices.length || !this.songBus) return;
    const when = ctx.currentTime + 0.05; // all at once, so the chord stays in step
    for (let i = 0; i < VOICES; i++) {
      const b = this.buffers.get(`voice_${i}`);
      if (!b) continue;
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.loop = true;
      src.playbackRate.value = this.pitch;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain).connect(this.songBus);
      src.start(when);
      this.voices.push({ src, gain, db: -60 });
    }
    const wb = this.buffers.get('wind');
    if (wb && this.master) {
      const src = ctx.createBufferSource();
      src.buffer = wb;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = dbToGain(this.windBase);
      src.connect(gain).connect(this.master);
      src.start(when);
      this.wind = { src, gain };
    }
  }

  sfx(name: string, db = -6, pitch = 1): void {
    const ctx = this.ctx;
    const b = this.buffers.get(name);
    if (!ctx || !b || !this.master || this.sfxPlaying >= 6 || ctx.state !== 'running') return;
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.playbackRate.value = pitch;
    const g = ctx.createGain();
    g.gain.value = dbToGain(db);
    src.connect(g).connect(this.master);
    this.sfxPlaying++;
    src.onended = () => {
      this.sfxPlaying--;
      g.disconnect();
    };
    src.start();
  }

  /** Each region sings in its own key and has its own wind. */
  setRegion(i: number): void {
    const pitches = [1.0, 0.8909, 1.1225, 0.9439];
    const winds = [-14, -11, -8, -10];
    this.pitchFrom = this.pitch;
    this.pitchTo = pitches[i % pitches.length];
    this.pitchT = 0;
    this.windBase = winds[i % winds.length] - WIND_QUIET;
  }

  /** 0..1 linear, everything */
  setVolume(v: number): void {
    if (this.master) this.master.gain.value = Math.max(0, v);
  }

  setMusicVolume(v: number): void {
    this.music?.setUserVolume(v);
  }

  background(): void {
    this.hidden = true;
    this.music?.pauseAll();
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  foreground(): void {
    this.hidden = false;
    if (!this.unlocked) return;
    if (this.ctx) void this.ctx.resume();
    this.music?.resumeAll();
  }

  /** per frame, real seconds */
  update(dt: number): void {
    if (!this.ctx || this.hidden) return;
    const g = ext(this.game);
    const st = g.state;
    if (st?.started && !this.started) this.start();
    let alive = 0;
    let gap = 99;
    const pl = g.pilgrims;
    if (pl) {
      alive = pl.alive().length;
      if (alive > 0) gap = pl.centroid().y - this.game.hushLevel;
    }
    const closeness = Math.min(1, Math.max(0, 1 - gap / 10));
    const inside = Math.min(1, Math.max(0, 1 - gap / 2));
    if (this.music) {
      this.music.hushCloseness = this.started ? closeness : 0;
      this.music.hushInside = this.started ? inside : 0;
      this.music.victory = !!st?.victory;
      this.music.update();
    }
    if (!this.started) return;
    // region key change, 6 s
    if (this.pitchT < 1) {
      this.pitchT = Math.min(1, this.pitchT + dt / 6);
      this.pitch = this.pitchFrom + (this.pitchTo - this.pitchFrom) * this.pitchT;
      for (const v of this.voices) v.src.playbackRate.value = this.pitch;
    }
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      const target = i < alive ? CHOIR_DB - i * 0.8 : -60;
      const db = moveToward(v.db, target, dt * 12);
      if (db !== v.db) {
        v.db = db;
        v.gain.gain.value = db <= -59.9 ? 0 : dbToGain(db);
      }
    }
    this.songCut += (12000 + (350 - 12000) * closeness - this.songCut) * Math.min(1, dt * 2);
    if (this.songLP) this.songLP.frequency.value = this.songCut;
    if (this.songBus) this.songBus.gain.value = dbToGain(-30 * inside);
    if (this.wind) this.wind.gain.gain.value = dbToGain(this.windBase + (-30 - this.windBase) * closeness);
  }
}
