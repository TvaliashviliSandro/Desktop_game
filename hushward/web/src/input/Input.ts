// Input: touch-first gestures + desktop mouse/keyboard, routed to the CameraRig and the Tools.
//
// Touch (what the player liked on the Godot build, with no on-screen sticks):
//   Move mode (default on touch): one finger drags the land under it (grab-pan). Nothing is edited.
//   Tool mode: one finger uses the tool; brushes wait 0.15 s after the finger lands.
//   Two fingers: pan (midpoint), pinch = zoom, twist = turn. Three fingers: drag up/down = tilt.
//   A second finger cancels the edit the first one started (ground restored, Echo refunded).
//   Quick tap without moving: 'input:tap' (pick a pilgrim, etc.).
// Desktop: left = tool (or pan in Move mode), right-drag = orbit, middle-drag = pan, wheel = zoom,
//   WASD/arrows = move, Q/E = turn, Shift/PgUp = fly up, Ctrl/PgDn = fly down, 1-8 tools,
//   [ ] brush size, F follow the group, M Move mode, Ctrl+Z undo.
import * as THREE from 'three';
import type { CameraRig } from '../camera/CameraRig';
import type { EventBus } from '../core/EventBus';
import { ToolId, type Tools } from '../game/Tools';
import type { World } from '../world/World';

interface Ptr { id: number; x: number; y: number; sx: number; sy: number; t0: number; type: string }

export class Input {
  readonly keys = new Set<string>();
  private ptrs = new Map<number, Ptr>();
  private orbiting = false;
  private panning = false;
  private grab: THREE.Vector3 | null = null; // grab-pan anchor (world)
  private gestureLock = false; // after a multi-finger gesture, until every finger is up
  private multiUsed = false;
  private lastMid = new THREE.Vector2();
  private lastDist = 0;
  private lastAng = 0;
  private ray = new THREE.Raycaster();
  private v2 = new THREE.Vector2();
  /** last touch gesture, for tests/debug */
  lastGesture = '';

  constructor(
    private canvas: HTMLCanvasElement,
    private rig: CameraRig,
    private tools: Tools,
    private world: World,
    private events: EventBus,
  ) {
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e, true));
    canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && !this.ptrs.size) this.tools.pointer = null;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.rig.zoom(Math.pow(1.12, THREE.MathUtils.clamp(e.deltaY / 100, -3, 3)));
    }, { passive: false });
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  private pos(e: PointerEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private touches(): Ptr[] {
    return [...this.ptrs.values()].filter((p) => p.type !== 'mouse');
  }

  private down(e: PointerEvent): void {
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.pos(e);
    if (e.pointerType === 'mouse') {
      this.ptrs.set(e.pointerId, { id: e.pointerId, ...p, sx: p.x, sy: p.y, t0: performance.now(), type: 'mouse' });
      if (e.button === 2) this.orbiting = true;
      else if (e.button === 1) this.panning = true;
      else if (e.button === 0) {
        this.tools.pointer = p;
        if (this.tools.moveMode) this.startGrab(p.x, p.y);
        else this.tools.press(false);
      }
      return;
    }
    this.ptrs.set(e.pointerId, { id: e.pointerId, ...p, sx: p.x, sy: p.y, t0: performance.now(), type: e.pointerType });
    const t = this.touches();
    if (t.length === 1 && !this.gestureLock) {
      this.multiUsed = false;
      this.tools.pointer = p;
      if (this.tools.moveMode) this.startGrab(p.x, p.y);
      else this.tools.press(true);
    } else if (t.length >= 2) {
      // a camera gesture: never edit; undo what the first finger started
      if (!this.gestureLock) this.tools.cancelStroke();
      this.gestureLock = true;
      this.multiUsed = true;
      this.grab = null;
      this.resetGesture();
    }
  }

  private move(e: PointerEvent): void {
    const p = this.pos(e);
    const ptr = this.ptrs.get(e.pointerId);
    if (e.pointerType === 'mouse') {
      if (!ptr) {
        this.tools.pointer = p; // hover
        return;
      }
      const dx = p.x - ptr.x, dy = p.y - ptr.y;
      ptr.x = p.x; ptr.y = p.y;
      this.tools.pointer = p;
      if (this.orbiting) this.rig.orbit(dx, dy);
      else if (this.panning) this.rig.panPixels(dx, dy, this.pixelScale());
      else if (this.grab) this.dragGrab(p.x, p.y, dx, dy);
      return;
    }
    if (!ptr) return;
    const dx = p.x - ptr.x, dy = p.y - ptr.y;
    ptr.x = p.x; ptr.y = p.y;
    const t = this.touches();
    if (t.length === 1) {
      if (this.gestureLock) return;
      if (this.grab) this.dragGrab(p.x, p.y, dx, dy);
      else this.tools.pointer = p;
      return;
    }
    const [a, b] = t;
    const mid = this.v2.set((a.x + b.x) / 2, (a.y + b.y) / 2);
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const dmx = mid.x - this.lastMid.x, dmy = mid.y - this.lastMid.y;
    if (t.length >= 3) {
      this.rig.tilt(dmy);
      this.lastGesture = 'tilt';
    } else {
      this.rig.panPixels(dmx, dmy, this.pixelScale());
      if (this.lastDist > 10 && dist > 10) this.rig.zoom(this.lastDist / dist);
      let da = ang - this.lastAng;
      if (da > Math.PI) da -= Math.PI * 2;
      if (da < -Math.PI) da += Math.PI * 2;
      this.rig.twist(da);
      this.lastGesture = 'pinch-twist-pan';
    }
    this.lastMid.copy(mid);
    this.lastDist = dist;
    this.lastAng = ang;
  }

  private up(e: PointerEvent, cancelled = false): void {
    const ptr = this.ptrs.get(e.pointerId);
    this.ptrs.delete(e.pointerId);
    if (e.pointerType === 'mouse') {
      if (e.button === 2) this.orbiting = false;
      else if (e.button === 1) this.panning = false;
      else if (e.button === 0) {
        if (this.grab) this.grab = null;
        else this.tools.release();
        if (ptr && !cancelled && this.isTap(ptr)) this.events.emit('input:tap', { x: ptr.x, y: ptr.y });
      }
      return;
    }
    const t = this.touches();
    if (t.length >= 2) this.resetGesture();
    if (t.length === 0) {
      const wasLocked = this.gestureLock;
      this.gestureLock = false;
      this.grab = null;
      if (!wasLocked) this.tools.release();
      this.tools.pointer = null;
      if (ptr && !cancelled && !this.multiUsed && this.isTap(ptr)) this.events.emit('input:tap', { x: ptr.x, y: ptr.y });
    }
  }

  private isTap(p: Ptr): boolean {
    return performance.now() - p.t0 < 280 && Math.hypot(p.x - p.sx, p.y - p.sy) < 12;
  }

  private resetGesture(): void {
    const [a, b] = this.touches();
    if (!a || !b) return;
    this.lastMid.set((a.x + b.x) / 2, (a.y + b.y) / 2);
    this.lastDist = Math.hypot(b.x - a.x, b.y - a.y);
    this.lastAng = Math.atan2(b.y - a.y, b.x - a.x);
  }

  /** spirit.gd's pan factor was tuned in Godot pixels on a ~1280 px wide window. */
  private pixelScale(): number {
    return 1280 / Math.max(640, this.canvas.clientWidth);
  }

  private screenRay(x: number, y: number): THREE.Ray {
    const r = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2((x / r.width) * 2 - 1, -(y / r.height) * 2 + 1), this.rig.camera);
    return this.ray.ray;
  }

  /** Grab-pan: the ground point under the finger stays under the finger. */
  private startGrab(x: number, y: number): void {
    const ray = this.screenRay(x, y);
    const hit = this.world.raycast(ray.origin, ray.direction, 600);
    this.grab = hit ? hit.point.clone() : this.rig.focus.clone();
  }

  private dragGrab(x: number, y: number, dx: number, dy: number): void {
    const a = this.grab!;
    const ray = this.screenRay(x, y);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -a.y);
    const b = new THREE.Vector3();
    const ok = ray.intersectPlane(plane, b);
    if (!ok || b.distanceTo(ray.origin) > this.rig.distS * 4 + 60) {
      this.rig.panPixels(dx, dy, this.pixelScale());
      return;
    }
    let mx = a.x - b.x, mz = a.z - b.z;
    const m = Math.hypot(mx, mz), cap = this.rig.distS * 0.5;
    if (m > cap) { mx *= cap / m; mz *= cap / m; }
    this.rig.panWorld(mx, mz);
    // move the whole rig now, so the next drag event sees where the ground is
    this.rig.focusS.x += mx;
    this.rig.focusS.z += mz;
    this.rig.camera.position.x += mx;
    this.rig.camera.position.z += mz;
    this.rig.camera.updateMatrixWorld();
  }

  private keyDown(e: KeyboardEvent): void {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    this.keys.add(e.code);
    if (e.repeat) return;
    const digit = /^Digit([1-8])$/.exec(e.code);
    if (digit) this.tools.setTool((+digit[1] - 1) as ToolId);
    else if (e.code === 'BracketLeft') this.tools.setRadius(this.tools.radius - 0.5);
    else if (e.code === 'BracketRight') this.tools.setRadius(this.tools.radius + 0.5);
    else if (e.code === 'KeyF') {
      this.rig.following = true;
      this.rig.followTarget = null;
      this.events.emit('camera:follow', { on: true });
    } else if (e.code === 'KeyM') this.tools.setMoveMode(!this.tools.moveMode);
    else if (e.code === 'KeyZ' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      this.tools.undoLast();
    }
  }

  /** Per frame: held keys → rig movement targets. */
  update(): void {
    const k = this.keys;
    const mv = this.rig.moveInput.set(0, 0, 0);
    if (k.has('KeyW') || k.has('ArrowUp')) mv.z -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) mv.z += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) mv.x -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) mv.x += 1;
    this.rig.turn = (k.has('KeyQ') ? 1 : 0) - (k.has('KeyE') ? 1 : 0);
    let lift = 0;
    if (k.has('ShiftLeft') || k.has('ShiftRight') || k.has('PageUp')) lift += 1;
    // Ctrl flies down, but not while it is part of Ctrl+Z (undo)
    if (((k.has('ControlLeft') || k.has('ControlRight')) && !k.has('KeyZ')) || k.has('PageDown')) lift -= 1;
    this.rig.lift = lift;
  }
}
