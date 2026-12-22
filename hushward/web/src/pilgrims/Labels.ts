// Text over things in the world (Label3D with billboard + fixed_size + no_depth_test in Godot): names,
// "?" / "!" markers, speech bubbles, guide lantern numbers, ghost countdowns. DOM elements in one layer
// over the canvas, moved with compositor-only transforms; nothing is written for hidden labels.
import * as THREE from 'three';
import './pilgrims.css';

export class Label {
  readonly el: HTMLDivElement;
  readonly pos = new THREE.Vector3();
  visible = false;
  alpha = 1;
  private shownAlpha = -1;
  private lastX = NaN;
  private lastY = NaN;
  private onScreen = false;
  /** last projected screen position (CSS px), valid when onScreen */
  sx = 0;
  sy = 0;

  constructor(parent: HTMLElement, cls: string) {
    this.el = document.createElement('div');
    this.el.className = 'pl-label ' + cls;
    this.el.style.display = 'none';
    parent.appendChild(this.el);
  }

  set text(t: string) {
    if (this.el.textContent !== t) this.el.textContent = t;
  }

  /** internal: place on screen */
  place(v: THREE.Vector3, w: number, h: number): void {
    const show = this.visible && this.alpha > 0.01 && v.z < 1 && v.z > -1;
    if (!show) {
      if (this.onScreen) {
        this.el.style.display = 'none';
        this.onScreen = false;
      }
      return;
    }
    const x = Math.round((v.x * 0.5 + 0.5) * w), y = Math.round((-v.y * 0.5 + 0.5) * h);
    this.sx = x;
    this.sy = y;
    if (!this.onScreen) {
      this.el.style.display = '';
      this.onScreen = true;
    }
    if (x !== this.lastX || y !== this.lastY) {
      this.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
      this.lastX = x;
      this.lastY = y;
    }
    const a = Math.round(this.alpha * 20) / 20;
    if (a !== this.shownAlpha) {
      this.el.style.opacity = String(a);
      this.shownAlpha = a;
    }
  }

  get shown(): boolean {
    return this.onScreen;
  }

  dispose(): void {
    this.el.remove();
  }
}

export class WorldLabels {
  readonly layer: HTMLDivElement;
  private labels = new Set<Label>();
  private v = new THREE.Vector3();
  private w = window.innerWidth;
  private h = window.innerHeight;

  constructor(parent: HTMLElement, private camera: THREE.Camera) {
    this.layer = document.createElement('div');
    this.layer.className = 'pl-labels';
    parent.appendChild(this.layer);
    // read the size on resize only: reading clientWidth every frame forces a layout after our writes
    window.addEventListener('resize', () => {
      this.w = window.innerWidth;
      this.h = window.innerHeight;
    });
  }

  add(cls: string): Label {
    const l = new Label(this.layer, cls);
    this.labels.add(l);
    return l;
  }

  remove(l: Label): void {
    this.labels.delete(l);
    l.dispose();
  }

  update(): void {
    const w = this.w, h = this.h;
    for (const l of this.labels) {
      if (!l.visible && !l.shown) continue;
      this.v.copy(l.pos).project(this.camera);
      l.place(this.v, w, h);
    }
  }
}
