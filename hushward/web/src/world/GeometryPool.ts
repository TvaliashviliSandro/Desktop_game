// Reusable chunk geometries: buffers are recycled (bufferSubData into the same GL buffers) instead of
// creating and deleting GL buffers every time a chunk streams in or is re-meshed after an edit.
import * as THREE from 'three';
import type { MeshData } from './surfaceNets';

interface Caps { v: number; i: number; big: boolean }

export class GeometryPool {
  private free: THREE.BufferGeometry[] = [];
  maxFree = 96;
  created = 0;
  reused = 0;

  private caps(g: THREE.BufferGeometry): Caps {
    return g.userData.caps as Caps;
  }

  /** Fill `g` with `m` if it fits; returns false if it doesn't. */
  fill(g: THREE.BufferGeometry, m: MeshData): boolean {
    const c = this.caps(g);
    const big = m.indices instanceof Uint32Array;
    if (m.vertexCount > c.v || m.indexCount > c.i || big !== c.big) return false;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
    const idx = g.getIndex()!;
    (pos.array as Float32Array).set(m.positions);
    (nrm.array as Float32Array).set(m.normals);
    (idx.array as Uint16Array | Uint32Array).set(m.indices);
    pos.clearUpdateRanges();
    nrm.clearUpdateRanges();
    idx.clearUpdateRanges();
    pos.addUpdateRange(0, m.vertexCount * 3);
    nrm.addUpdateRange(0, m.vertexCount * 3);
    idx.addUpdateRange(0, m.indexCount);
    pos.needsUpdate = nrm.needsUpdate = idx.needsUpdate = true;
    g.setDrawRange(0, m.indexCount);
    return true;
  }

  /** A geometry holding `m`, recycled when possible. `headroom` reserves room for later edits. */
  acquire(m: MeshData, headroom = 1.0): THREE.BufferGeometry {
    const big = m.indices instanceof Uint32Array;
    for (let n = this.free.length - 1; n >= 0; n--) {
      const g = this.free[n];
      const c = this.caps(g);
      if (c.big === big && c.v >= m.vertexCount && c.i >= m.indexCount && c.v <= m.vertexCount * 2.5) {
        this.free.splice(n, 1);
        this.fill(g, m);
        this.reused++;
        return g;
      }
    }
    this.created++;
    const g = new THREE.BufferGeometry();
    const v = Math.max(64, Math.ceil(m.vertexCount * headroom));
    const i = Math.max(192, Math.ceil(m.indexCount * headroom));
    const vbig = big || v > 65535;
    let pos: Float32Array, nrm: Float32Array, idx: Uint16Array | Uint32Array;
    if (headroom === 1.0) {
      // take ownership of the worker's arrays (no copy)
      pos = m.positions; nrm = m.normals;
      idx = big === vbig ? m.indices : Uint32Array.from(m.indices);
    } else {
      pos = new Float32Array(v * 3); pos.set(m.positions);
      nrm = new Float32Array(v * 3); nrm.set(m.normals);
      idx = vbig ? new Uint32Array(i) : new Uint16Array(i); idx.set(m.indices);
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setDrawRange(0, m.indexCount);
    g.userData.caps = { v: pos.length / 3, i: idx.length, big: idx instanceof Uint32Array } satisfies Caps;
    return g;
  }

  release(g: THREE.BufferGeometry): void {
    if (this.free.length < this.maxFree) this.free.push(g);
    else g.dispose();
  }
}
