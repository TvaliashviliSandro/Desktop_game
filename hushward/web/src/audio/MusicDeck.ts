// The soundtrack (audio.gd MusicDeck): a shuffled playlist on its own Music bus with 5.5 s crossfades,
// on real time, playing through pauses. Normal play shuffles songs 05-17 with no track twice in a
// row; "Dawn at the Crown" (04) plays only when the Crown is lit. Songs 01-03 are retired (not synced).
//
// Two streaming <audio> elements (MediaElementSource → gain) take turns, so starting a song never
// decodes a whole file on the main thread; the next song is fetched ~20 s before its crossfade.
import type { Game } from '../core/Game';

const DIR = 'assets/music/';
export const TRACKS = [
  '01_lanterns_up_the_ridge', '02_pale_steps', '03_shades_in_the_snow', '04_dawn_at_the_crown',
  '05_the_lantern_road', '06_hollow_of_the_old_spells', '07_procession_to_the_peaks', '08_embers_under_snow',
  '09_the_slow_jig_of_mistfall_pass', '10_candlelight_waltz_at_the_waystation', '11_the_lamplighters_ballad',
  '12_smoke_over_the_old_shrine', '13_the_wheel_fiddler_of_greyhollow', '14_lanterns_in_two_voices',
  '15_lament_for_a_fallen_lantern', '16_hearthfire_at_the_last_inn', '17_round_of_the_seven_lanterns',
];
/** indices into TRACKS for the regular shuffle (05-17) */
export const PLAYLIST = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
export const VICTORY_TRACK = 3;
export const CROSSFADE = 5.5;
const BASE_DB = -6;
const PREFETCH = 20;

const gainOf = (lin: number): number => Math.max(0, lin) * Math.pow(10, BASE_DB / 20);

interface Player { el: HTMLAudioElement; gain: GainNode; track: number }

export class MusicDeck {
  hushCloseness = 0;
  hushInside = 0;
  victory = false;
  /** the track playing (mainly), -1 before the first */
  track = -1;
  private players: Player[] = [];
  private cur = 0;
  private queue: number[] = [];
  /** the next song, picked early so its file is fetched before the crossfade */
  private upNext = -1;
  private fadeFrom = -1;
  private victorySeen = false;
  private cutoff = 20000;
  private lastMs = performance.now();
  private userGain = 0.8;
  private bus: GainNode;
  private lp: BiquadFilterNode;
  private paused = false;
  /** test hook: every track started, in order */
  readonly history: number[] = [];

  constructor(private ctx: AudioContext, out: AudioNode, _game: Game) {
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = 20000;
    this.lp.Q.value = 0.5;
    this.bus = ctx.createGain();
    this.bus.gain.value = this.userGain;
    this.lp.connect(this.bus).connect(out);
    for (let i = 0; i < 2; i++) {
      const el = new window.Audio();
      el.preload = 'auto';
      el.loop = false; // the playlist decides what comes next
      const gain = ctx.createGain();
      gain.gain.value = 0;
      try {
        ctx.createMediaElementSource(el).connect(gain).connect(this.lp);
      } catch (e) {
        console.warn('music: no MediaElementSource', e);
      }
      this.players.push({ el, gain, track: -1 });
    }
  }

  private playing(p: Player): boolean {
    return !p.el.paused && !p.el.ended;
  }

  isPlaying(): boolean {
    return this.players.some((p) => this.playing(p));
  }

  begin(): void {
    if (this.isPlaying() || this.track >= 0) return;
    this.refill(-1);
    this.play(this.queue.shift()!, false);
  }

  playTrack(i: number): void {
    if (i === this.track && this.isPlaying()) return;
    this.play(i, true);
  }

  /** A fresh shuffle of the calm playlist that never starts with the song that just played. */
  private refill(avoid: number): void {
    const pool = [...PLAYLIST];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    if (pool.length > 1 && pool[0] === avoid) pool.push(pool.shift()!);
    this.queue = pool;
  }

  private nextTrack(): number {
    if (this.queue.length === 0) this.refill(this.track);
    let nxt = this.queue.shift()!;
    if (nxt === this.track && this.queue.length) {
      // e.g. right after the victory song
      this.queue.push(nxt);
      nxt = this.queue.shift()!;
    }
    return nxt;
  }

  private load(p: Player, i: number): void {
    if (p.track === i && p.el.src) return;
    p.track = i;
    p.el.src = DIR + TRACKS[i] + '.ogg';
    p.el.load();
  }

  private play(i: number, crossfade: boolean): void {
    this.track = i;
    this.history.push(i);
    const cur = this.players[this.cur];
    const nxtI = crossfade && this.playing(cur) ? 1 - this.cur : this.cur;
    if (nxtI === this.cur) {
      const other = this.players[1 - this.cur];
      other.el.pause();
      other.gain.gain.value = 0;
    }
    const p = this.players[nxtI];
    this.load(p, i);
    try {
      p.el.currentTime = 0;
    } catch {
      /* not loaded yet */
    }
    p.gain.gain.value = crossfade ? 0 : gainOf(1);
    if (!this.paused) void p.el.play().catch(() => {});
    if (nxtI !== this.cur) {
      this.fadeFrom = performance.now();
      this.cur = nxtI;
    } else this.fadeFrom = -1;
  }

  setUserVolume(lin: number): void {
    this.userGain = Math.max(0, lin);
  }

  pauseAll(): void {
    this.paused = true;
    for (const p of this.players) p.el.pause();
  }

  resumeAll(): void {
    if (!this.paused) return;
    this.paused = false;
    const p = this.players[this.cur];
    if (this.track >= 0 && !p.el.ended) void p.el.play().catch(() => {});
    if (this.fadeFrom >= 0) void this.players[1 - this.cur].el.play().catch(() => {});
  }

  /** per frame: real time (performance.now), never game time */
  update(): void {
    if (this.paused) return;
    const now = performance.now();
    const realDt = Math.min(0.25, Math.max(0, (now - this.lastMs) / 1000));
    this.lastMs = now;
    if (this.victory && !this.victorySeen) {
      this.victorySeen = true;
      this.queue = [];
      this.upNext = -1;
      this.playTrack(VICTORY_TRACK);
    }
    const p = this.players[this.cur];
    if (this.fadeFrom >= 0) {
      const k = Math.min(1, Math.max(0, (now - this.fadeFrom) / 1000 / CROSSFADE));
      p.gain.gain.value = gainOf(k);
      const o = this.players[1 - this.cur];
      o.gain.gain.value = gainOf(1 - k);
      if (k >= 1) {
        o.el.pause();
        this.fadeFrom = -1;
      }
    } else if (this.playing(p) && isFinite(p.el.duration) && p.el.duration > 0) {
      const remaining = p.el.duration - p.el.currentTime;
      if (remaining < PREFETCH && this.upNext < 0) {
        // fetch the next song into the idle player now, so the crossfade starts without a hitch
        this.upNext = this.nextTrack();
        this.load(this.players[1 - this.cur], this.upNext);
      }
      if (remaining < CROSSFADE) {
        const n = this.upNext >= 0 ? this.upNext : this.nextTrack();
        this.upNext = -1;
        this.play(n, true);
      }
    } else if ((p.el.ended || (p.el.paused && p.el.error)) && this.track >= 0) {
      const n = this.upNext >= 0 ? this.upNext : this.nextTrack();
      this.upNext = -1;
      this.play(n, false); // finished without a crossfade (e.g. after a long hitch)
    }
    // The Hush muffles the music, gently: never below ~1500 Hz, at most 7 dB quieter.
    const target = 20000 + (1500 - 20000) * Math.pow(this.hushCloseness, 1.5);
    this.cutoff += (target - this.cutoff) * Math.min(1, realDt * 1.5);
    this.lp.frequency.value = this.cutoff;
    this.bus.gain.value = this.userGain * Math.pow(10, (-3 * this.hushCloseness - 4 * this.hushInside) / 20);
  }
}
