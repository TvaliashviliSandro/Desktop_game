// Messages between NavBaker (main thread) and nav.worker.ts.
import { CHUNK } from '../world/constants';

/** One navmesh tile = one 32 m voxel column (tile x,y = column cx,cz). */
export const TILE = CHUNK;

/** nav_baker.gd tuning (Godot NavigationMesh), in Recast voxel units where needed. */
export const NAV = {
  cs: 0.25,
  ch: 0.25,
  agentRadius: 0.25,
  agentHeight: 1.5,
  agentMaxClimb: 0.85,
  agentMaxSlope: 56,
  regionMinSize: 1,
  regionMergeSize: 20,
  edgeMaxError: 1.4,
  detailSampleDistance: 4,
  detailSampleMaxError: 1,
};

export interface NavEditChunk {
  cx: number;
  cy: number;
  cz: number;
  data: Int16Array;
}

export type NavRequest =
  | { type: 'init'; seed: number }
  | { type: 'edits'; chunks: NavEditChunk[] }
  /** bake one tile; `gen` comes back with the result */
  | { type: 'bake'; tx: number; tz: number; gen: number; debug: boolean };

export interface TileDebug {
  /** fan-triangulated polygons (x,y,z per vertex) and a 0/1 rim flag per vertex */
  fill: Float32Array;
  rim: Uint8Array;
  /** outer edges as segment pairs (x,y,z, x,y,z) */
  edges: Float32Array;
}

export type NavReply =
  | { type: 'ready' }
  | { type: 'tile'; tx: number; tz: number; gen: number; data: Uint8Array | null; polys: number; tris: number; msMesh: number; msBake: number; debug: TileDebug | null; error?: string; back?: Int16Array[] };
