// UI layer: an HTML/CSS overlay on top of the canvas, sized for phones (safe-area insets, 48+ px
// touch targets). Gameplay HUD pieces (Echo dial, lantern row, Hush gauge, compass, tips, pause menu…)
// get added here as separate small components; this file holds the root, the tool bar stub, the
// message line, the cost label, the loading screen and the debug overlay.
import * as THREE from 'three';
import type { Game } from '../core/Game';
import { TOOL_COLORS, TOOL_NAMES, ToolId } from '../game/Tools';
import './ui.css';

const ICONS: string[] = [
  // carve: arrow into a bowl
  '<path d="M12 3v9m-4-4 4 4 4-4M3 14c3 0 3 5 9 5s6-5 9-5"/>',
  // raise: arrow up from a dome
  '<path d="M12 13V4m-4 4 4-4 4 4M3 20c3 0 4-6 9-6s6 6 9 6"/>',
  // bridge
  '<path d="M3 9h18M5 9v10m14-10v10M7 19c0-5 10-5 10 0"/>',
  // smooth
  '<path d="M3 9l3-3 3 3 3-3 3 3 3-3 3 3M3 16c3-3 6 3 9 0s6 3 9 0"/>',
  // tunnel
  '<path d="M4 20V12a8 8 0 0 1 16 0v8M8 20v-7a4 4 0 0 1 8 0v7"/>',
  // lantern
  '<path d="M9 6h6l1 3v8l-1 2H9l-1-2V9zM12 3v3m-2 9h4"/>',
  // stairs
  '<path d="M3 20h5v-4h4v-4h4V8h5"/>',
  // flatten
  '<path d="M3 11h18M12 5v4M3 18c3-3 6 2 9-1s6 2 9-1"/>',
];
const MOVE_ICON = '<path d="M12 3v18M3 12h18M12 3l-3 3m3-3 3 3M12 21l-3-3m3 3 3-3M3 12l3-3m-3 3 3 3M21 12l-3-3m3 3-3 3"/>';

const svg = (p: string): string => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;

export class UI {
  readonly root: HTMLDivElement;
  private tiles: HTMLButtonElement[] = [];
  private moveTile!: HTMLButtonElement;
  private brushLabel!: HTMLSpanElement;
  private echoNum!: HTMLDivElement;
  private echoRing!: SVGCircleElement;
  private msg!: HTMLDivElement;
  private msgT = 0;
  private label!: HTMLDivElement;
  private debug!: HTMLDivElement;
  private loading!: HTMLDivElement;
  private loadingBar!: HTMLDivElement;
  private debugT = 0;
  private followBtn!: HTMLButtonElement;
  private tmp = new THREE.Vector3();

  constructor(private game: Game, parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'ui';
    parent.appendChild(this.root);
    this.build();
    const ev = game.events;
    ev.on('tool:changed', () => this.refreshTools());
    ev.on('mode:move', () => this.refreshTools());
    ev.on('echo:changed', ({ echo, max }) => this.setEcho(echo, max));
    ev.on('hud:message', ({ text, seconds }) => this.message(text, seconds));
    ev.on('camera:follow', ({ on }) => this.followBtn.classList.toggle('on', on));
    this.refreshTools();
  }

  private el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent: HTMLElement = this.root, html = ''): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    e.className = cls;
    if (html) e.innerHTML = html;
    parent.appendChild(e);
    return e;
  }

  private build(): void {
    // Echo dial (top left)
    const echo = this.el('div', 'hud-echo panel');
    echo.innerHTML = `<svg viewBox="0 0 64 64" class="ring"><circle cx="32" cy="32" r="27" class="bg"/><circle cx="32" cy="32" r="27" class="fg"/></svg><div class="num">60</div><div class="cap">ECHO</div>`;
    this.echoNum = echo.querySelector('.num')!;
    this.echoRing = echo.querySelector('.fg')!;

    this.msg = this.el('div', 'hud-msg');
    this.label = this.el('div', 'cost-label');
    this.debug = this.el('div', 'debug');

    // right dock: follow + undo
    const dock = this.el('div', 'dock panel');
    this.followBtn = this.el('button', 'btn on', dock, 'Follow');
    this.followBtn.onclick = () => {
      this.game.rig.following = true;
      this.game.rig.followTarget = null;
      this.followBtn.classList.add('on');
    };
    const undo = this.el('button', 'btn', dock, 'Undo');
    undo.onclick = () => this.game.tools.undoLast();

    // tool bar (bottom)
    const bar = this.el('div', 'toolbar panel');
    this.moveTile = this.el('button', 'tile move', bar, `${svg(MOVE_ICON)}<span>MOVE</span>`);
    this.moveTile.onclick = () => this.game.tools.setMoveMode(true);
    TOOL_NAMES.forEach((name, i) => {
      const t = this.el('button', 'tile', bar, `<b>${i + 1}</b>${svg(ICONS[i])}<span>${name.toUpperCase()}</span>`);
      t.style.setProperty('--tc', '#' + TOOL_COLORS[i].getHexString(THREE.SRGBColorSpace));
      t.onclick = () => this.game.tools.setTool(i as ToolId);
      this.tiles.push(t);
    });
    const brush = this.el('div', 'brush', bar);
    const minus = this.el('button', 'bbtn', brush, '−');
    this.brushLabel = this.el('span', 'bsize', brush, '2.5 m');
    const plus = this.el('button', 'bbtn', brush, '+');
    minus.onclick = () => this.game.tools.setRadius(this.game.tools.radius - 0.5);
    plus.onclick = () => this.game.tools.setRadius(this.game.tools.radius + 0.5);
    // the tool bar never passes touches to the world
    for (const e of [bar, dock, echo]) e.addEventListener('pointerdown', (ev) => ev.stopPropagation());

    this.loading = this.el('div', 'loading', this.root, '<div class="title">HUSHWARD</div><div class="sub">The mountain wakes…</div><div class="bar"><div></div></div>');
    this.loadingBar = this.loading.querySelector('.bar > div')!;
  }

  private refreshTools(): void {
    const t = this.game.tools;
    this.moveTile.classList.toggle('sel', t.moveMode);
    this.tiles.forEach((el, i) => el.classList.toggle('sel', !t.moveMode && t.tool === i));
    this.brushLabel.textContent = `${t.radius.toFixed(1)} m`;
  }

  setEcho(echo: number, max: number): void {
    this.echoNum.textContent = String(Math.floor(echo));
    const c = 2 * Math.PI * 27;
    this.echoRing.style.strokeDasharray = `${(c * echo) / max} ${c}`;
  }

  message(text: string, seconds: number): void {
    this.msg.textContent = text;
    this.msg.classList.add('show');
    this.msgT = seconds;
  }

  setLoading(progress: number, done: boolean): void {
    this.loadingBar.style.width = `${Math.round(progress * 100)}%`;
    this.loading.classList.toggle('hidden', done);
  }

  update(dt: number): void {
    if (this.msgT > 0) {
      this.msgT -= dt;
      if (this.msgT <= 0) this.msg.classList.remove('show');
    }
    // cost label above the cursor (Label3D in Godot)
    const l = this.game.tools.label;
    if (l.visible) {
      const p = this.tmp.copy(l.pos).project(this.game.renderer.camera);
      const c = this.game.renderer.canvas;
      if (p.z < 1) {
        this.label.style.transform = `translate(${((p.x + 1) / 2) * c.clientWidth}px, ${((1 - p.y) / 2) * c.clientHeight}px) translate(-50%, -100%)`;
        this.label.textContent = l.text;
        this.label.style.color = l.color;
        this.label.style.display = 'block';
      } else this.label.style.display = 'none';
    } else this.label.style.display = 'none';
    if (!this.game.rig.following) this.followBtn.classList.remove('on');

    this.debugT -= dt;
    if (this.debugT <= 0) {
      this.debugT = 0.25;
      const s = this.game.profiler.summary();
      const st = this.game.world.streamer;
      const info = this.game.renderer.renderer.info;
      this.debug.textContent =
        `${s.fps} fps · main ${s.jsAvg.toFixed(1)}/${s.jsMax.toFixed(1)} ms · stream ${s.streamMax.toFixed(1)} ms\n` +
        `workers ${st.pool.size} · queue ${st.queueLength} · jobs ${st.pool.jobsDone} · avg ${(st.pool.workerMs / Math.max(1, st.pool.jobsDone)).toFixed(0)} ms\n` +
        `cols ${st.nodes.size} · meshes ${st.visibleMeshes()} · draws ${info.render.calls} · tris ${(info.render.triangles / 1000).toFixed(0)}k · ${this.game.quality.level} · res ${(this.game.renderer.dynScale * 100).toFixed(0)}%`;
    }
  }
}
