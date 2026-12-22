// Messages between the main thread and the terrain workers.
import type { MeshData } from './surfaceNets';

export interface ChunkOverride {
  cx: number;
  cy: number;
  cz: number;
  data: Int16Array; // level-0 chunk samples (CHUNK^3, quantized)
}

/** Generate + mesh one quadtree column (all of its vertical chunks) at a level of detail. */
export interface ColumnJob {
  type: 'column';
  id: number;
  seed: number;
  level: number;
  cx: number;
  cz: number;
  /** level 0 only: return the inner samples of each chunk near the surface (for editing). */
  wantData: boolean;
  /** player edits inside (or touching) this column: used instead of the generator */
  overrides: ChunkOverride[];
  /** world-y range that must be meshed whatever the generated heights say (edited chunks) */
  extraYMin: number;
  extraYMax: number;
}

/** Re-mesh one level-0 chunk from an assembled padded grid (after an edit). */
export interface RemeshJob {
  type: 'remesh';
  id: number;
  seed: number;
  cx: number;
  cy: number;
  cz: number;
  /** P^3 quantized samples; MISSING where the main thread had no data (the worker generates those) */
  grid: Int16Array;
}

export type Job = ColumnJob | RemeshJob;

export interface ChunkResult {
  cy: number;
  mesh: MeshData | null;
  data: Int16Array | null;
}

export interface ColumnResult {
  type: 'column';
  id: number;
  level: number;
  cx: number;
  cz: number;
  /** generated 2D heights on the padded P×P grid at this level's stride */
  hmap: Float32Array;
  hmin: number;
  hmax: number;
  chunks: ChunkResult[];
  ms: number;
}

export interface RemeshResult {
  type: 'remesh';
  id: number;
  cx: number;
  cy: number;
  cz: number;
  mesh: MeshData | null;
  ms: number;
}

export type JobResult = ColumnResult | RemeshResult;
