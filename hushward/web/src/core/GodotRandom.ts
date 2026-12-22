// Exact port of Godot 4's RandomNumberGenerator (RandomPCG: PCG32 XSH-RR, default increment), so a
// seeded run makes the same random choices as the Godot game (spawn site, beacon placement, props…)
// as long as the calls happen in the same order. 64-bit state in BigInt; fine for gameplay call rates.
const MASK64 = (1n << 64n) - 1n;
const MULT = 6364136223846793005n;
const DEFAULT_INC = 1442695040888963407n;

export class GodotRandom {
  private state = 0n;
  private inc = 0n;
  private _seed = 0n;

  constructor(seed: number | bigint = 12047754176567800795n) {
    this.seed = seed;
  }

  set seed(s: number | bigint) {
    this._seed = BigInt.asUintN(64, BigInt(s));
    // pcg32_srandom_r(rng, seed, DEFAULT_INC)
    this.state = 0n;
    this.inc = ((DEFAULT_INC << 1n) | 1n) & MASK64;
    this.next();
    this.state = (this.state + this._seed) & MASK64;
    this.next();
  }

  get seed(): bigint {
    return this._seed;
  }

  /** RandomNumberGenerator.state (to save/restore a run) */
  get stateValue(): bigint {
    return this.state;
  }
  set stateValue(v: bigint) {
    this.state = BigInt.asUintN(64, v);
  }

  /** pcg32_random_r */
  private next(): number {
    const old = this.state;
    this.state = (old * MULT + (this.inc | 1n)) & MASK64;
    const xorshifted = Number((((old >> 18n) ^ old) >> 27n) & 0xffffffffn);
    const rot = Number(old >> 59n);
    return ((xorshifted >>> rot) | (xorshifted << ((32 - rot) & 31))) >>> 0;
  }

  /** randi(): uint32 */
  randi(): number {
    return this.next();
  }

  /** randf(): float32 in [0, 1] (Godot's clz-based method) */
  randf(): number {
    const proto = this.next();
    if (proto === 0) return 0;
    const r = (this.next() | 0x80000001) >>> 0;
    return Math.fround(Math.fround(r) * Math.pow(2, -32 - Math.clz32(proto)));
  }

  /** randf_range (real_t = float) */
  randfRange(from: number, to: number): number {
    return Math.fround(Math.fround(this.randf() * Math.fround(to - from)) + from);
  }

  /** randi_range, inclusive */
  randiRange(from: number, to: number): number {
    if (from === to) return from;
    const min = Math.min(from, to), max = Math.max(from, to);
    const diff = max - min;
    if (diff >= 0xffffffff) return this.next() + min;
    return this.bounded(diff + 1) + min;
  }

  /** pcg32_boundedrand_r */
  private bounded(bound: number): number {
    const threshold = (0x100000000 - bound) % bound;
    for (;;) {
      const r = this.next();
      if (r >= threshold) return r % bound;
    }
  }
}
