// Input: touch-first gestures + desktop mouse/keyboard, routed to the CameraRig and the Tools.
//
// Touch (phone-first; every finger delta is low-pass filtered per frame, then fed to the rig, which eases too):
//   One finger on the ground pans the view (Move mode, and with Lantern / Bridge / Tunnel / Stairs picked):
//     on a flat plane at the focus height, speed scales with zoom, and a flick glides on (momentum).
//     A tap uses the tool (Lantern places / removes; path tools set the start, then the end point).
//     In Move mode a tap picks a pilgrim ('input:tap') and a double-tap re-centres on the group.
//   Brush tools (Carve / Raise / Smooth / Flatten): one finger shapes, after a short hold; the brush sits
//     ~70 px above the finger so the finger never hides it.
//   Two fingers: the gesture is recognised, then locked: pinch = zoom toward the pinch midpoint (+ pan with
//     the midpoint), twist = turn (zoom damped), both fingers dragged up/down = tilt. A second finger
//     cancels the edit the first one started (ground restored, Echo refunded). After a multi-finger gesture
//     nothing happens until every finger is up, so lifting one finger never jumps the view.
//   Idle 8 s after panning away (Move mode; 15 s with a tool) → the camera eases back to the group.
// Desktop: left = tool (or pan in Move mode), right-drag = orbit, middle-drag = pan, wheel = zoom,
//   WASD/arrows = move, Q/E = turn, Shift/PgUp = fly up, Ctrl/PgDn = fly down, 1-8 tools,
//   [ ] brush size, F follow the group, M Move mode, Ctrl+Z undo.
import * as THREE from 'three';
import type { CameraRig } from '../camera/CameraRig';
import type { EventBus } from '../core/EventBus';
import { isBrush, ToolId, type Tools } from '../game/Tools';
import type { World } from '../world/World';
import { isTouchDevice } from '../core/Quality';

/** when the input happened (not when it was handled) */
const evTime = (e: Event): number => (e.timeStamp > 0 && e.timeStamp <= performance.now() + 1 ? e.timeStamp : performance.now());

interface Ptr { id: number; x: number; y: number; sx: number; sy: number; t0: number; type: string }
type Multi = 'none' | 'pinch' | 'twist' | 'tilt';

/** how far above the finger a touch brush works (CSS px) */
export const BRUSH_OFFSET = 70;
const SLOP = 9; // px before a one-finger touch becomes a pan
const TAU = 0.045; // s, low-pass time constant of touch deltas
const GLIDE = 3.2; // 1/s, momentum decay after release (pan)
const IDLE_MOVE = 8;
const IDLE_TOOL = 15;

export class Input {
  readonly keys = new Set<string>();
  private ptrs = new Map<number, Ptr>();
  private orbiting = false;
  private panning = false;
  private grab: THREE.Vector3 | null = null; // desktop grab-pan anchor (world)
  private gestureLock = false; // after a multi-finger gesture, until every finger is up
  private multiUsed = false;
  private lastMid = new THREE.Vector2();
  private lastDist = 0;
  private lastAng = 0;
  private ray = new THREE.Raycaster();
  private v2 = new THREE.Vector2();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private pt = new THREE.Vector3();
  /** last touch gesture, for tests/debug */
  lastGesture = '';

  // ---- touch state
  private oneMode: 'none' | 'pending' | 'pan' | 'brush' = 'none';
  private multi: Multi = 'none';
  private m0 = { dist: 0, ang: 0, mx: 0, my: 0, ay: 0, by: 0, ax: 0, bx: 0 };
  /** raw deltas collected since the last frame */
  private raw = { px: 0, py: 0, zoom: 0, twist: 0, tilt: 0, mx: 0, my: 0 };
  /** filtered rates (per second) */
  private vel = { px: 0, py: 0, zoom: 0, twist: 0, tilt: 0 };
  private zoomMid = { x: 0, y: 0 };
  private lastT = 0;
  private lastTouchT = -1e9;
  private lastTap = { t: -1e9, x: 0, y: 0 };
  /** touch was used (phone): enables idle re-centring */
  private touchUsed = false;
  private wasFollowing = true;

  constructor(
    private canvas: HTMLCanvasElement,
    private rig: CameraRig,
    private tools: Tools,
    private world: World,
    private events: EventBus,
  ) {
    // a touch device plays with the touch camera from the start (not only after the first touch)
    if (isTouchDevice()) this.rig.hugGround = true;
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
    // canvas box cached (reading it per frame would force a layout after the HUD's DOM writes)
    const measure = (): void => {
      const r = canvas.getBoundingClientRect();
      this.box = { left: r.left, top: r.top, width: r.width || innerWidth, height: r.height || innerHeight };
    };
    measure();
    window.addEventListener('resize', measure);
    new ResizeObserver(measure).observe(canvas);
  }

  private box = { left: 0, top: 0, width: 1, height: 1 };

  private pos(e: PointerEvent): { x: number; y: number } {
    return { x: e.clientX - this.box.left, y: e.clientY - this.box.top };
  }

  private touches(): Ptr[] {
    return [...this.ptrs.values()].filter((p) => p.type !== 'mouse');
  }

  /** One finger pans with these tools (a tap uses them); brushes shape instead. */
  private panTool(): boolean {
    return this.tools.moveMode || !isBrush(this.tools.tool);
  }

  /** Follow the group again (button, double-tap, F, idle). */
  recenter(): void {
    this.rig.following = true;
    this.rig.followTarget = null;
    this.vel.px = this.vel.py = 0;
    this.events.emit('camera:follow', { on: true });
  }

  private down(e: PointerEvent): void {
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.pos(e);
    if (e.pointerType === 'mouse') {
      this.ptrs.set(e.pointerId, { id: e.pointerId, ...p, sx: p.x, sy: p.y, t0: evTime(e), type: 'mouse' });
      if (e.button === 2) this.orbiting = true;
      else if (e.button === 1) this.panning = true;
      else if (e.button === 0) {
        this.tools.pointer = p;
        if (this.tools.moveMode) this.startGrab(p.x, p.y);
        else this.tools.press(false);
      }
      return;
    }
    this.touchUsed = true;
    this.rig.hugGround = true;
    this.lastTouchT = performance.now();
    this.ptrs.set(e.pointerId, { id: e.pointerId, ...p, sx: p.x, sy: p.y, t0: evTime(e), type: e.pointerType });
    const t = this.touches();
    if (t.length === 1 && !this.gestureLock) {
      this.multiUsed = false;
      // a finger landing stops any glide (catch the view)
      this.vel.px = this.vel.py = this.vel.zoom = this.vel.twist = this.vel.tilt = 0;
      if (this.panTool()) {
        this.oneMode = 'pending';
        this.tools.pointer = null;
      } else {
        this.oneMode = 'brush';
        this.tools.pointer = { x: p.x, y: p.y - BRUSH_OFFSET };
        this.tools.press(true);
      }
    } else if (t.length >= 2) {
      // a camera gesture: never edit; undo what the first finger started
      if (!this.gestureLock) this.tools.cancelStroke();
      this.tools.pointer = null;
      this.gestureLock = true;
      this.multiUsed = true;
      this.oneMode = 'none';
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
    this.lastTouchT = performance.now();
    const t = this.touches();
    if (t.length === 1) {
      if (this.gestureLock) return;
      if (this.oneMode === 'brush') this.tools.pointer = { x: p.x, y: p.y - BRUSH_OFFSET };
      else if (this.oneMode === 'pending') {
        if (Math.hypot(p.x - ptr.sx, p.y - ptr.sy) > SLOP) {
          this.trail.length = 0;
          this.trail.push({ t: evTime(e), x: p.x, y: p.y });
          this.oneMode = 'pan'; // start from here: the slop itself is not applied (no jump)
          this.lastGesture = 'pan';
        }
      } else if (this.oneMode === 'pan') {
        this.raw.px += dx;
        this.raw.py += dy;
        this.trail.push({ t: evTime(e), x: p.x, y: p.y });
        if (this.trail.length > 12) this.trail.shift();
      }
      return;
    }
    const [a, b] = t;
    if (e.pointerId !== a.id && e.pointerId !== b.id) return; // a third finger: ignored
    const mid = this.v2.set((a.x + b.x) / 2, (a.y + b.y) / 2);
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    let da = ang - this.lastAng;
    if (da > Math.PI) da -= Math.PI * 2;
    if (da < -Math.PI) da += Math.PI * 2;
    const dmx = mid.x - this.lastMid.x, dmy = mid.y - this.lastMid.y;
    const zl = this.lastDist > 10 && dist > 10 ? Math.log(this.lastDist / dist) : 0;
    if (this.multi === 'none') this.classify(a, b, dist, ang);
    switch (this.multi) {
      case 'pinch':
        this.raw.zoom += zl;
        this.raw.px += dmx;
        this.raw.py += dmy;
        this.zoomMid.x = mid.x;
        this.zoomMid.y = mid.y;
        this.lastGesture = 'pinch';
        break;
      case 'twist':
        this.raw.twist += da;
        this.raw.zoom += zl * 0.25; // a twist never zooms wildly
        this.zoomMid.x = mid.x;
        this.zoomMid.y = mid.y;
        this.lastGesture = 'twist';
        break;
      case 'tilt':
        this.raw.tilt += dmy;
        this.lastGesture = 'tilt';
        break;
    }
    this.lastMid.copy(mid);
    this.lastDist = dist;
    this.lastAng = ang;
  }

  /** Decide what a two-finger gesture is (once), from how far each part has gone since it started. */
  private classify(a: Ptr, b: Ptr, dist: number, ang: number): void {
    const m = this.m0;
    const dd = dist - m.dist;
    let da = ang - m.ang;
    if (da > Math.PI) da -= Math.PI * 2;
    if (da < -Math.PI) da += Math.PI * 2;
    const ady = a.y - m.ay, bdy = b.y - m.by, adx = a.x - m.ax, bdx = b.x - m.bx;
    const midMove = Math.hypot((a.x + b.x) / 2 - m.mx, (a.y + b.y) / 2 - m.my);
    if (Math.sign(ady) === Math.sign(bdy) && Math.abs(ady) > 14 && Math.abs(bdy) > 14 &&
      Math.abs(ady) + Math.abs(bdy) > 2 * (Math.abs(adx) + Math.abs(bdx)) && Math.abs(dd) < 0.6 * Math.min(Math.abs(ady), Math.abs(bdy))) {
      this.multi = 'tilt';
    } else if (Math.abs(da) > 0.14 && Math.abs(da) * m.dist * 0.5 > Math.abs(dd) * 0.8) this.multi = 'twist';
    else if (Math.abs(dd) > 18 || midMove > 22) this.multi = 'pinch';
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
        if (ptr && !cancelled && this.isTap(ptr, evTime(e))) this.events.emit('input:tap', { x: ptr.x, y: ptr.y });
      }
      return;
    }
    this.lastTouchT = performance.now();
    const t = this.touches();
    if (t.length >= 2) this.resetGesture();
    if (t.length === 0) {
      const wasLocked = this.gestureLock;
      const mode = this.oneMode;
      this.gestureLock = false;
      this.grab = null;
      this.oneMode = 'none';
      this.multi = 'none';
      if (!wasLocked && mode === 'brush') this.tools.release();
      if (!wasLocked && mode === 'pan') this.fling(evTime(e));
      this.tools.pointer = null;
      if (ptr && !cancelled && !this.multiUsed && mode === 'pending' && this.isTap(ptr, evTime(e))) this.touchTap(ptr.x, ptr.y, evTime(e));
    }
  }

  /** Release of a one-finger pan: the glide starts at the finger's speed over its last ~100 ms (from the
   *  events' timestamps), not at the per-frame filtered rate, which a frame without a touch event (a busy
   *  phone, touch and display rates out of step) had just pulled toward zero. A finger that stopped before
   *  lifting doesn't glide. */
  private fling(tUp: number): void {
    const tr = this.trail;
    this.trail = [];
    if (tr.length < 2) return;
    const last = tr[tr.length - 1];
    // how often this device delivers moves: a slow one (or a busy frame) spaces them out
    const gap = (last.t - tr[0].t) / (tr.length - 1);
    if (tUp - last.t > Math.max(100, gap * 1.6)) {
      this.vel.px = this.vel.py = 0;
      return;
    }
    let first = tr[0];
    const win = Math.max(110, gap * 2.2);
    for (const q of tr) if (last.t - q.t <= win) { first = q; break; }
    const dt = (last.t - first.t) / 1000;
    if (dt < 0.012) return; // too few samples: keep the filtered rate
    this.vel.px = (last.x - first.x) / dt;
    this.vel.py = (last.y - first.y) / dt;
  }

  private trail: { t: number; x: number; y: number }[] = [];

  private touchTap(x: number, y: number, now: number): void {
    const dbl = now - this.lastTap.t < 320 && Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 40;
    this.lastTap = { t: dbl ? -1e9 : now, x, y };
    if (this.tools.moveMode) {
      if (dbl) {
        this.recenter();
        this.events.emit('hud:message', { text: 'Following the group.', seconds: 1.4 });
      } else this.events.emit('input:tap', { x, y });
      return;
    }
    this.tools.pointer = { x, y };
    this.tools.tap();
    this.tools.pointer = null;
  }

  /** times are the events' own timestamps: a slow frame between finger-down and finger-up (a busy phone)
   *  must not turn a tap into a hold, or split a double-tap */
  private isTap(p: Ptr, now: number): boolean {
    return now - p.t0 < 320 && Math.hypot(p.x - p.sx, p.y - p.sy) < 12;
  }

  private resetGesture(): void {
    const [a, b] = this.touches();
    if (!a || !b) return;
    this.lastMid.set((a.x + b.x) / 2, (a.y + b.y) / 2);
    this.lastDist = Math.hypot(b.x - a.x, b.y - a.y);
    this.lastAng = Math.atan2(b.y - a.y, b.x - a.x);
    this.multi = 'none';
    this.m0 = { dist: this.lastDist, ang: this.lastAng, mx: this.lastMid.x, my: this.lastMid.y, ax: a.x, ay: a.y, bx: b.x, by: b.y };
  }

  /** spirit.gd's pan factor was tuned in Godot pixels on a ~1280 px wide window. */
  private pixelScale(): number {
    return 1280 / Math.max(640, this.box.width);
  }

  private screenRay(x: number, y: number): THREE.Ray {
    const r = this.box;
    this.ray.setFromCamera(this.v2.set((x / r.width) * 2 - 1, -(y / r.height) * 2 + 1), this.rig.camera);
    return this.ray.ray;
  }

  /** Desktop grab-pan: the ground point under the cursor stays under the cursor. */
  private startGrab(x: number, y: number): void {
    const ray = this.screenRay(x, y);
    const hit = this.world.raycast(ray.origin, ray.direction, 600);
    this.grab = hit ? hit.point.clone() : this.rig.focus.clone();
  }

  private dragGrab(x: number, y: number, dx: number, dy: number): void {
    const a = this.grab!;
    const ray = this.screenRay(x, y);
    this.plane.constant = -a.y;
    const b = this.pt;
    const ok = ray.intersectPlane(this.plane, b);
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
    else if (e.code === 'KeyF') this.recenter();
    else if (e.code === 'KeyM') this.tools.setMoveMode(!this.tools.moveMode);
    else if (e.code === 'KeyZ' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      this.tools.undoLast();
    }
  }

  /** Per frame: held keys → rig movement targets; filtered touch deltas → rig. */
  update(): void {
    const now = performance.now();
    const dt = this.lastT ? Math.min(0.1, Math.max(0.001, (now - this.lastT) / 1000)) : 1 / 60;
    this.lastT = now;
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
    if (this.touchUsed) this.touchUpdate(dt, now);
  }

  private touchUpdate(dt: number, now: number): void {
    const r = this.raw, v = this.vel;
    const down = this.touches().length > 0;
    if (down) {
      // low-pass the per-frame rates: uneven event timing and finger tremor never reach the camera
      const a = 1 - Math.exp(-dt / TAU);
      v.px += (r.px / dt - v.px) * a;
      v.py += (r.py / dt - v.py) * a;
      v.zoom += (r.zoom / dt - v.zoom) * a;
      v.twist += (r.twist / dt - v.twist) * a;
      v.tilt += (r.tilt / dt - v.tilt) * a;
    } else {
      // released: glide on (pan), zoom / turn / tilt settle quickly
      const g = Math.exp(-dt * GLIDE), q = Math.exp(-dt * 9);
      v.px *= g; v.py *= g; v.zoom *= q; v.twist *= q; v.tilt *= q;
      const cap = 2600; // px/s: a wild fling stays sane
      const m = Math.hypot(v.px, v.py);
      if (m > cap) { v.px *= cap / m; v.py *= cap / m; }
      if (m < 4) v.px = v.py = 0;
    }
    r.px = r.py = r.zoom = r.twist = r.tilt = 0;
    const h = this.box.height || 400;
    if (v.px || v.py) this.rig.panScreen(v.px * dt, v.py * dt, h);
    if (Math.abs(v.zoom) > 1e-4) {
      const f = Math.exp(v.zoom * dt);
      const ray = this.screenRay(this.zoomMid.x, this.zoomMid.y);
      this.plane.constant = -(this.rig.focusS.y + 1.5);
      if (ray.intersectPlane(this.plane, this.pt)) this.rig.zoomToward(f, this.pt.x, this.pt.z);
      else this.rig.zoom(f);
    }
    if (Math.abs(v.twist) > 1e-4) this.rig.twist(v.twist * dt);
    if (Math.abs(v.tilt) > 1e-3) this.rig.tilt(v.tilt * dt);
    // idle: ease back to the group (counted from the last touch, or from when following stopped)
    if (this.wasFollowing && !this.rig.following) this.lastTouchT = Math.max(this.lastTouchT, now);
    this.wasFollowing = this.rig.following;
    if (!down && !this.rig.following && !this.tools.pathA && Math.abs(v.px) + Math.abs(v.py) < 1) {
      const idle = (now - this.lastTouchT) / 1000;
      if (idle > (this.tools.moveMode ? IDLE_MOVE : IDLE_TOOL)) this.recenter();
    }
  }
}
