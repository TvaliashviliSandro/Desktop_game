// The player's shaping tools: port of spirit.gd's tool logic (8 tools, brush strokes that pay only for
// ground that actually moved, drag tools with a glowing preview ribbon and live cost, undo, and
// cancel-with-refund when a second finger lands).
import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { Economy } from './Economy';
import type { RayHit, World } from '../world/World';
import { TerrainEditor, type Snapshot } from '../world/TerrainEditor';
import type { MountainUniforms } from '../render/MountainMaterial';

export enum ToolId { CARVE, RAISE, BRIDGE, SMOOTH, TUNNEL, LANTERN, STAIRS, FLATTEN }
export const TOOL_NAMES = ['Carve', 'Raise', 'Bridge', 'Smooth', 'Tunnel', 'Lantern', 'Stairs', 'Flatten'];
/** Echo per cubic metre actually moved (brushes), per metre (Bridge/Tunnel/Stairs), per lantern */
export const TOOL_COST = [0.3, 0.35, 0.9, 0.2, 1.1, 5.0, 1.0, 0.25];
export const TOOL_COLORS = [
  [1.0, 0.55, 0.35], [0.5, 1.0, 0.65], [0.55, 0.78, 1.0], [0.92, 0.92, 0.95],
  [1.0, 0.78, 0.35], [1.0, 0.86, 0.5], [0.8, 0.65, 1.0], [0.6, 0.9, 0.95],
].map(([r, g, b]) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace));
const isDrag = (t: ToolId): boolean => t === ToolId.BRIDGE || t === ToolId.TUNNEL || t === ToolId.STAIRS;
const isBrush = (t: ToolId): boolean => t === ToolId.CARVE || t === ToolId.RAISE || t === ToolId.SMOOTH || t === ToolId.FLATTEN;

interface Stroke { snap: Snapshot; cost: number; center: THREE.Vector3; r: number }
interface UndoEntry { snap: Snapshot; cost: number }

export interface CostLabel { visible: boolean; text: string; color: string; pos: THREE.Vector3 }

export class Tools {
  tool = ToolId.CARVE;
  radius = 2.5;
  /** Move mode: drags only move the camera; nothing on the mountain changes. */
  moveMode = false;
  /** Touch: a brush waits this long after the finger lands, so a camera gesture never digs a hole. */
  touchHold = 0.15;

  hit: RayHit | null = null;
  /** pointer in CSS px relative to the canvas; null when no pointer (touch released) */
  pointer: { x: number; y: number } | null = null;
  private pressed = false;
  private pressTouch = false;
  private pressT = 0;
  private stroke: Stroke | null = null;
  private dragStart: THREE.Vector3 | null = null;
  private flatY = 0;
  private undoStack: UndoEntry[] = [];
  private sfxT = 0;
  readonly label: CostLabel = { visible: false, text: '', color: '#fff', pos: new THREE.Vector3() };

  readonly preview: THREE.Mesh;
  private prevPos = new Float32Array(50 * 3);
  private prevCol = new Float32Array(50 * 4);
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();

  constructor(
    private world: World,
    private camera: THREE.PerspectiveCamera,
    private canvas: HTMLCanvasElement,
    private events: EventBus,
    private economy: Economy,
    private mountain: MountainUniforms,
  ) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.prevPos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.prevCol, 4));
    const idx: number[] = [];
    for (let i = 0; i < 24; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx);
    this.preview = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }),
    );
    this.preview.frustumCulled = false;
    this.preview.visible = false;
    this.preview.renderOrder = 10;
  }

  setTool(t: ToolId): void {
    if (this.stroke || this.dragStart) this.release();
    this.tool = t;
    this.setMoveMode(false);
    this.events.emit('tool:changed', { tool: t, radius: this.radius });
  }

  setMoveMode(on: boolean): void {
    if (on && (this.stroke || this.dragStart)) this.cancelStroke();
    this.moveMode = on;
    this.events.emit('mode:move', { on });
  }

  setRadius(r: number): void {
    this.radius = THREE.MathUtils.clamp(r, 1.5, 6.0);
    this.events.emit('tool:changed', { tool: this.tool, radius: this.radius });
  }

  /** The pointer went down on the world (after the UI declined it). */
  press(touch: boolean): void {
    this.pressed = true;
    this.pressTouch = touch;
    this.pressT = performance.now();
    if (this.moveMode) return;
    this.pick();
    const hit = this.hit;
    if (isDrag(this.tool)) {
      if (hit?.editable) this.dragStart = hit.point.clone();
    } else if (this.tool === ToolId.LANTERN) {
      // always: tapping a lantern removes it (refund) even when Echo is too low to place one (Guides decides)
      if (hit) this.events.emit('lantern:place', { x: hit.point.x, y: hit.point.y, z: hit.point.z });
    } else if (hit) {
      this.flatY = hit.point.y;
      this.stroke = { snap: this.world.editor.newSnapshot(), cost: 0, center: hit.point.clone(), r: this.radius * 2 };
    }
  }

  release(): void {
    this.pressed = false;
    if (this.dragStart) {
      if (this.hit?.editable) {
        const a = this.dragStart, b = this.hit.point;
        if (this.tool === ToolId.BRIDGE) this.doBridge(a, b);
        else if (this.tool === ToolId.STAIRS) this.doStairs(a, b);
        else this.doTunnel(a, b);
      }
      this.dragStart = null;
      this.preview.visible = false;
      this.label.visible = false;
    }
    if (this.stroke) {
      if (this.stroke.snap.tiles.size) this.pushUndo({ snap: this.stroke.snap, cost: this.stroke.cost });
      this.events.emit('terrain:stroke', { tool: this.tool, cost: this.stroke.cost });
      this.stroke = null;
    }
  }

  /** Drop the edit in progress (a second finger landed): put the ground back and return its Echo. */
  cancelStroke(): void {
    if (this.stroke && this.stroke.snap.tiles.size) {
      this.world.editor.restore(this.stroke.snap);
      this.economy.refund(this.stroke.cost);
    }
    this.stroke = null;
    this.dragStart = null;
    this.pressed = false;
    this.preview.visible = false;
    this.label.visible = false;
  }

  undoLast(): void {
    const u = this.undoStack.pop();
    if (!u) {
      this.events.emit('hud:message', { text: 'Nothing to undo.', seconds: 1.5 });
      return;
    }
    this.world.editor.restore(u.snap);
    this.economy.refund(u.cost);
    this.events.emit('hud:message', { text: `Undone. ${Math.floor(u.cost)} Echo returned.`, seconds: 2 });
  }

  private pushUndo(u: UndoEntry): void {
    this.undoStack.push(u);
    if (this.undoStack.length > 8) this.undoStack.shift();
  }

  /** Ray from the camera through the pointer. */
  pick(): void {
    if (!this.pointer) {
      this.hit = null;
      return;
    }
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set((this.pointer.x / r.width) * 2 - 1, -(this.pointer.y / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    this.hit = this.world.raycast(this.ray.ray.origin, this.ray.ray.direction, 800);
  }

  update(dt: number): void {
    this.sfxT -= dt;
    this.pick();
    const hit = this.hit;
    // cursor ring (shader)
    const show = !!hit && !this.moveMode && this.tool !== ToolId.LANTERN;
    const cur = this.mountain.cursor.value;
    if (show) {
      const r = isDrag(this.tool) ? 1.6 : this.radius;
      cur.set(hit!.point.x, hit!.point.y, hit!.point.z, r);
      const c = this.economy.echo < 1 || !hit!.editable ? new THREE.Color(0.5, 0.5, 0.55) : TOOL_COLORS[this.tool];
      this.mountain.cursorColor.value.copy(c);
    } else cur.w = 0;

    // wall-clock hold time (a slow frame must not turn a quick tap into an edit)
    const held = (performance.now() - this.pressT) / 1000;
    const hold = this.pressTouch ? this.touchHold : 0;
    if (this.pressed && this.stroke && hit?.editable && held >= hold && isBrush(this.tool)) this.brush(dt, hit);

    if (this.dragStart && hit) this.showPreview(this.dragStart, hit.point);
    else if (show && (this.tool === ToolId.CARVE || this.tool === ToolId.RAISE || this.tool === ToolId.FLATTEN) && !this.pressed) {
      // brush preview: what a full stroke here would cost (half a sphere of ground moved)
      const full = (2 / 3) * Math.PI * this.radius ** 3 * TOOL_COST[this.tool];
      this.label.text = `~${Math.ceil(full)} Echo for a full ${['bowl', 'dome', '', '', '', '', '', 'flat'][this.tool]}`;
      this.label.color = this.economy.echo >= full ? '#' + TOOL_COLORS[this.tool].clone().lerp(new THREE.Color(1, 1, 1), 0.25).getHexString(THREE.SRGBColorSpace) : '#ff8c73';
      this.label.pos.copy(hit!.point).y += this.radius + 1.2;
      this.label.visible = true;
    } else if (!this.dragStart) this.label.visible = false;
  }

  /** Sculpting while held: each frame the ground eases toward a full sphere (a dome centred a little
   *  below the surface for Raise, a bowl a little above for Carve). Echo is charged only for the
   *  ground that actually changed (solid samples before/after). */
  private brush(dt: number, hit: RayHit): void {
    if (this.economy.echo < 0.3 || !this.stroke) return;
    const ed = this.world.editor;
    const p = hit.point, n = hit.normal, r = this.radius;
    ed.saveTiles(this.stroke.snap, p, r * 1.4);
    const before = ed.solidCount(p, r);
    const s = THREE.MathUtils.clamp(dt * 3, 0, 1);
    switch (this.tool) {
      case ToolId.CARVE:
        ed.sphere({ x: p.x + n.x * r * 0.3, y: p.y + n.y * r * 0.3, z: p.z + n.z * r * 0.3 }, r, 'remove', s);
        this.sfx('rumble', -14);
        break;
      case ToolId.RAISE:
        ed.sphere({ x: p.x - n.x * r * 0.3, y: p.y - n.y * r * 0.3, z: p.z - n.z * r * 0.3 }, r, 'add', s);
        this.sfx('grind', -14);
        break;
      case ToolId.SMOOTH:
        ed.smoothSphere(p, r * 1.3, 2);
        break;
      case ToolId.FLATTEN:
        ed.flatten(p, this.flatY, r, THREE.MathUtils.clamp(dt * 4, 0, 1));
        this.sfx('grind', -16);
        break;
    }
    const moved = Math.abs(ed.solidCount(p, r) - before) * ed.cellVolume(r);
    if (moved > 0) {
      const c = Math.min(this.economy.echo, moved * TOOL_COST[this.tool]);
      this.economy.spend(c);
      this.stroke.cost += c;
      this.stroke.center.copy(p);
    }
  }

  private sfx(name: string, db: number): void {
    if (this.sfxT > 0) return;
    this.sfxT = 0.35;
    this.events.emit('sfx', { name, db, pitch: 0.85 + Math.random() * 0.3 });
  }

  private snapshotPath(a: THREE.Vector3, b: THREE.Vector3, cost: number): void {
    const ed = this.world.editor;
    const snap = ed.newSnapshot();
    const n = Math.max(1, Math.floor(a.distanceTo(b) / 4));
    for (let i = 0; i <= n; i++) ed.saveTiles(snap, a.clone().lerp(b, i / n).add(new THREE.Vector3(0, 1, 0)), 4.5);
    this.pushUndo({ snap, cost });
  }

  private doBridge(a: THREE.Vector3, b: THREE.Vector3): boolean {
    const length = a.distanceTo(b);
    if (length < 1) return false;
    const cost = length * TOOL_COST[ToolId.BRIDGE];
    if (!this.economy.spend(cost)) return false;
    this.snapshotPath(a, b, cost);
    this.world.editor.bridge(a, b);
    this.events.emit('sfx', { name: 'grind', db: -4, pitch: 0.8 });
    return true;
  }

  private doStairs(a: THREE.Vector3, b: THREE.Vector3): boolean {
    const e = TerrainEditor.stairsEnd(a, b);
    if (!e) return false;
    const length = a.distanceTo(new THREE.Vector3(e.x, e.y, e.z));
    const cost = length * TOOL_COST[ToolId.STAIRS];
    if (!this.economy.spend(cost)) return false;
    this.snapshotPath(a, b, cost);
    this.world.editor.stairs(a, b);
    this.events.emit('sfx', { name: 'grind', db: -4, pitch: 1.1 });
    return true;
  }

  private doTunnel(a: THREE.Vector3, b: THREE.Vector3): boolean {
    const e = TerrainEditor.tunnelEnd(a, b);
    if (!e) return false;
    const length = a.distanceTo(new THREE.Vector3(e.x, e.y, e.z));
    const cost = length * TOOL_COST[ToolId.TUNNEL];
    if (!this.economy.spend(cost)) return false;
    this.snapshotPath(a, b, cost);
    this.world.editor.tunnel(a, b);
    this.events.emit('sfx', { name: 'rumble', db: -3, pitch: 0.7 });
    return true;
  }

  /** A glowing ribbon showing where the bridge / tunnel / stairs will go, plus length and cost. */
  private showPreview(a: THREE.Vector3, b: THREE.Vector3): void {
    const c = TOOL_COLORS[this.tool];
    let side = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(1.2);
    if (side.lengthSq() < 1e-6) side = new THREE.Vector3(1.2, 0, 0);
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const p = this.tool === ToolId.BRIDGE ? TerrainEditor.bridgePoint(a, b, t) : { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
      const alpha = 0.35 * Math.sin(t * Math.PI) + 0.1;
      for (let s = 0; s < 2; s++) {
        const k = (i * 2 + s) * 3, sg = s ? 1 : -1;
        this.prevPos[k] = p.x + side.x * sg;
        this.prevPos[k + 1] = p.y + 0.35;
        this.prevPos[k + 2] = p.z + side.z * sg;
        const q = (i * 2 + s) * 4;
        this.prevCol[q] = c.r * alpha * 2; this.prevCol[q + 1] = c.g * alpha * 2; this.prevCol[q + 2] = c.b * alpha * 2; this.prevCol[q + 3] = alpha;
      }
    }
    const g = this.preview.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
    this.preview.visible = true;
    let end = b;
    if (this.tool === ToolId.STAIRS) { const e = TerrainEditor.stairsEnd(a, b); if (e) end = new THREE.Vector3(e.x, e.y, e.z); }
    if (this.tool === ToolId.TUNNEL) { const e = TerrainEditor.tunnelEnd(a, b); if (e) end = new THREE.Vector3(e.x, e.y, e.z); }
    const length = a.distanceTo(end);
    const cost = length * TOOL_COST[this.tool];
    const ok = this.economy.echo >= cost;
    this.label.text = `${Math.round(length)} m  ·  ${Math.ceil(cost)} Echo${ok ? '' : '  (not enough)'}`;
    this.label.color = ok ? '#' + c.clone().lerp(new THREE.Color(1, 1, 1), 0.2).getHexString(THREE.SRGBColorSpace) : '#ff6659';
    this.label.pos.copy(b).y += 2.2;
    this.label.visible = true;
  }
}
