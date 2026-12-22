/** Shared voxel constants (main thread + workers). 1 voxel = 1 m, like the Godot game. */

/** Cells per chunk edge, at every LOD level. A level-L chunk spans CHUNK * 2^L metres. */
export const CHUNK = 32;
/** Extra samples around a chunk in a padded grid (for neighbour cells + smooth normals). */
export const PAD = 2;
/** Samples per edge of a padded grid: indices -PAD .. CHUNK+PAD. */
export const P = CHUNK + 2 * PAD + 1;
export const P2 = P * P;
export const P3 = P * P * P;
/** Samples per stored level-0 chunk (inner, no padding). */
export const N3 = CHUNK * CHUNK * CHUNK;

/** SDF quantization, same as godot_voxel: snorm16 of (sdf * 0.002) → ±500 m range, ~1.5 cm steps. */
export const SDF_Q = 0.002 * 32767;
export const SDF_Q_INV = 1 / SDF_Q;
/** Marker in an assembled padded grid: "no data here, let the worker generate it". */
export const MISSING = -32768;

/** WorldTerrain.RISE_PER_METER: the range climbs toward -Z. */
export const RISE_PER_METER = 0.1;
/** Crag (3D noise) amplitude in the SDF expression: + c * 2.8. */
export const CRAG_AMP = 2.8;
/** The 3D crag noise is evaluated only within this distance of the 2D surface height.
 *  Further away the SDF is (y - H): the surface (and so the mesh) is identical to Godot's,
 *  only far-from-surface field values differ by at most CRAG_AMP. */
export const EXACT_BAND = 12;

export const quant = (v: number): number => {
  const q = Math.round(v * SDF_Q);
  return q > 32767 ? 32767 : q < -32767 ? -32767 : q;
};

export const chunkKey = (cx: number, cy: number, cz: number): string => `${cx},${cy},${cz}`;
export const colKey = (cx: number, cz: number): string => `${cx},${cz}`;
/** Quadtree node key: level + cell coordinates at that level. */
export const nodeKey = (level: number, cx: number, cz: number): string => `${level}:${cx},${cz}`;
