// Port of WorldTerrain._make_generator (scripts/world_terrain.gd): the voxel graph that shapes the range.
//
//   a: big ridged mountain spines   (OpenSimplex2, ridged, 4 octaves, period 380, seed s)
//   b: rolling detail               (OpenSimplex2, fbm,    3 octaves, period 70,  seed s+1)
//   c: 3D crags / overhangs         (OpenSimplex2, fbm,    3 octaves, period 14,  seed s+2)
//   d: valley mask                  (OpenSimplex2, fbm,    2 octaves, period 900, seed s+3)
//
//   r    = clamp(a*0.5 + 0.55, 0, 1)
//   base = r^3 * (80 + d*45) + d*20 + b*6 - z*RISE_PER_METER
//   H    = lerp(base, stepify(base, 7), 0.4)          (terraces)
//   sdf  = y - H + c*2.8
//
// 2D noises take (x, z); the 3D one takes (x, y, z), exactly like the Godot graph's inputs.
// godot_voxel's ZN_FastNoiseLite wraps the same FastNoiseLite code (period → frequency = 1/period,
// lacunarity 2, gain 0.5, weighted strength 0, no domain rotation), so the same seed gives the same
// mountain. (C++ evaluates in float32, JS in float64: differences are far below a voxel.)
import FastNoiseLite from 'fastnoise-lite';
import { CRAG_AMP, EXACT_BAND, RISE_PER_METER } from './constants';

/** Thin fast wrapper: FastNoiseLite.GetNoise allocates closures on every call, so we apply the
 *  frequency + OpenSimplex2 skew ourselves and call the fractal functions directly. */
class Noise {
  private n: any;
  private f: number;
  private fractal: number;
  constructor(period: number, fractal: 'fbm' | 'ridged', octaves: number, seed: number) {
    const n = new FastNoiseLite(seed | 0);
    n.SetNoiseType(FastNoiseLite.NoiseType.OpenSimplex2);
    n.SetFractalType(fractal === 'fbm' ? FastNoiseLite.FractalType.FBm : FastNoiseLite.FractalType.Ridged);
    n.SetFractalOctaves(octaves);
    n.SetFractalLacunarity(2.0);
    n.SetFractalGain(0.5);
    n.SetFractalWeightedStrength(0.0);
    this.f = 1.0 / period;
    n.SetFrequency(this.f);
    this.n = n;
    this.fractal = fractal === 'fbm' ? 1 : 2;
  }
  get2(x: number, y: number): number {
    x *= this.f;
    y *= this.f;
    // OpenSimplex2 2D skew (F2 = 0.5 * (sqrt(3) - 1))
    const t = (x + y) * 0.36602540378443864676;
    x += t;
    y += t;
    return this.fractal === 1 ? this.n._GenFractalFBmR2(x, y) : this.n._GenFractalRidgedR2(x, y);
  }
  get3(x: number, y: number, z: number): number {
    x *= this.f;
    y *= this.f;
    z *= this.f;
    // TransformType3D.DefaultOpenSimplex2
    const r = (x + y + z) * (2.0 / 3.0);
    x = r - x;
    y = r - y;
    z = r - z;
    return this.fractal === 1 ? this.n._GenFractalFBmR3(x, y, z) : this.n._GenFractalRidgedR3(x, y, z);
  }
}

const stepify = (v: number, step: number): number => Math.floor(v / step + 0.5) * step;

export class TerrainGenerator {
  readonly seed: number;
  private a: Noise;
  private b: Noise;
  private c: Noise;
  private d: Noise;

  constructor(seed: number) {
    this.seed = seed | 0;
    this.a = new Noise(380.0, 'ridged', 4, this.seed);
    this.b = new Noise(70.0, 'fbm', 3, this.seed + 1);
    this.c = new Noise(14.0, 'fbm', 3, this.seed + 2);
    this.d = new Noise(900.0, 'fbm', 2, this.seed + 3);
  }

  /** 2D surface height H(x, z), before the crags. */
  height2d(x: number, z: number): number {
    const a = this.a.get2(x, z);
    const b = this.b.get2(x, z);
    const d = this.d.get2(x, z);
    let r = a * 0.5 + 0.55;
    r = r < 0 ? 0 : r > 1 ? 1 : r;
    const base = r * r * r * (80 + d * 45) + d * 20 + b * 6 - z * RISE_PER_METER;
    return base + (stepify(base, 7.0) - base) * 0.4;
  }

  /** The crag noise c(x, y, z) in -1..1. */
  crag(x: number, y: number, z: number): number {
    return this.c.get3(x, y, z);
  }

  /** Exact SDF of the Godot graph. */
  sdf(x: number, y: number, z: number): number {
    return y - this.height2d(x, z) + this.c.get3(x, y, z) * CRAG_AMP;
  }

  /** SDF given a precomputed H: crags only near the surface (see EXACT_BAND). */
  sdfWithH(x: number, y: number, z: number, h: number): number {
    const dy = y - h;
    if (dy > EXACT_BAND || dy < -EXACT_BAND) return dy;
    return dy + this.c.get3(x, y, z) * CRAG_AMP;
  }

  /** Port of WorldTerrain.generated_height: the generated (unedited) ground height at (x, z),
   *  crags included: the highest solid point of the column. */
  generatedHeight(x: number, z: number): number {
    const h = this.height2d(x, z);
    // the surface is within H ± 2.8; scan down from above it (0.5 m), then refine
    let yPrev = h + CRAG_AMP + 0.6;
    let vPrev = this.sdf(x, yPrev, z);
    for (let y = yPrev - 0.5; y > h - CRAG_AMP - 1.0; y -= 0.5) {
      const v = this.sdf(x, y, z);
      if (v < 0 && vPrev >= 0) {
        let lo = y, hi = yPrev;
        for (let i = 0; i < 8; i++) {
          const m = (lo + hi) * 0.5;
          if (this.sdf(x, m, z) < 0) lo = m;
          else hi = m;
        }
        return (lo + hi) * 0.5;
      }
      yPrev = y;
      vPrev = v;
    }
    return h;
  }
}
