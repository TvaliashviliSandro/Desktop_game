// The look of the Hushward interface (port of scripts/ui/ui_kit.gd + ui_art.gd): palette and the
// procedurally drawn icons, as SVG so they stay crisp at any DPI. Geometry follows the Godot code
// 1:1 in a 100-unit box centred on (0, 0) (Godot's `s` = 100), so the shapes match the screenshots.

export const C = {
  panel: 'rgba(8,10,17,0.74)',
  cold: '#a3ccff',
  coldDim: '#758fbd',
  text: '#edeff7',
  textDim: '#a1b0cc',
  textFaint: '#808fad',
  warm: '#ffbd66',
  warmHot: '#ffdb94',
  danger: '#ff614d',
  green: '#73f299',
};

export const TOOL_HEX = ['#ff8c59', '#80ffa6', '#8cc7ff', '#ebebf2', '#ffc759', '#ffdb80', '#cca6ff', '#99e6f2'];
export const TOOL_VERBS = ['Dig the ground away', 'Lift the ground up', 'Span a gap', 'Soften slopes', 'Bore through rock', 'Mark the way', 'Cut climbable steps', 'Level a shelf'];

type Pt = [number, number];
const TAU = Math.PI * 2;
const n2 = (v: number): string => (Math.round(v * 100) / 100).toString();
const pts = (p: Pt[]): string => p.map(([x, y]) => `${n2(x)},${n2(y)}`).join(' ');
const pathOf = (p: Pt[], close = false): string => 'M' + p.map(([x, y]) => `${n2(x)} ${n2(y)}`).join('L') + (close ? 'Z' : '');

function ellipse(cx: number, cy: number, rx: number, ry: number, n = 28, a0 = 0, a1 = TAU): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return out;
}

function profile(f: (x: number) => number, x0 = -0.46, x1 = 0.46, n = 28): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    out.push([x * 100, f(x) * 100]);
  }
  return out;
}

const poly = (p: Pt[], fill: string, fo = 1, stroke = '', w = 1.5, so = 1): string =>
  `<polygon points="${pts(p)}" fill="${fill}" fill-opacity="${fo}"${stroke ? ` stroke="${stroke}" stroke-opacity="${so}" stroke-width="${n2(w)}" stroke-linejoin="round"` : ''}/>`;
const line = (p: Pt[], col: string, w: number, op = 1): string =>
  `<polyline points="${pts(p)}" fill="none" stroke="${col}" stroke-opacity="${op}" stroke-width="${n2(w)}" stroke-linecap="round" stroke-linejoin="round"/>`;

function arrow(a: Pt, b: Pt, col: string, w: number, head = 0, op = 1): string {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1;
  const d: Pt = [dx / l, dy / l];
  const h = head > 0 ? head : w * 3.2;
  const n: Pt = [-d[1], d[0]];
  const tri: Pt[] = [
    [b[0] + d[0] * h * 0.6, b[1] + d[1] * h * 0.6],
    [b[0] - d[0] * h * 0.6 + n[0] * h * 0.75, b[1] - d[1] * h * 0.6 + n[1] * h * 0.75],
    [b[0] - d[0] * h * 0.6 - n[0] * h * 0.75, b[1] - d[1] * h * 0.6 - n[1] * h * 0.75],
  ];
  return line([a, b], col, w, op) + poly(tri, col, op);
}

function earth(top: Pt[], col: string, w: number): string {
  const body = [...top, [top[top.length - 1][0], 44] as Pt, [top[0][0], 44] as Pt];
  return poly(body, col, 0.22) + line(top, col, w);
}

// ------------------------------------------------------------------ glows (shared gradient defs)
let defsSvg: SVGSVGElement | null = null;
const glowIds = new Map<string, string>();
/** A soft radial glow gradient for a colour (UiKit.glow_tex), defined once in a hidden <svg>. */
export function glowId(col: string): string {
  let id = glowIds.get(col);
  if (id) return id;
  id = 'glow' + glowIds.size;
  glowIds.set(col, id);
  if (!defsSvg) {
    defsSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    defsSvg.setAttribute('width', '0');
    defsSvg.setAttribute('height', '0');
    defsSvg.style.position = 'absolute';
    defsSvg.innerHTML = '<defs></defs>';
    document.body.appendChild(defsSvg);
  }
  defsSvg.firstElementChild!.insertAdjacentHTML(
    'beforeend',
    `<radialGradient id="${id}"><stop offset="0" stop-color="${col}" stop-opacity="1"/><stop offset=".25" stop-color="${col}" stop-opacity=".55"/><stop offset=".55" stop-color="${col}" stop-opacity=".14"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></radialGradient>`,
  );
  return id;
}
export const glow = (cx: number, cy: number, r: number, col: string, op = 1, extra = ''): string =>
  `<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(r)}" fill="url(#${glowId(col)})" opacity="${n2(op)}" ${extra}/>`;

export const svg = (inner: string, vb = '-50 -50 100 100', cls = ''): string =>
  `<svg viewBox="${vb}" ${cls ? `class="${cls}"` : ''} overflow="visible" aria-hidden="true">${inner}</svg>`;

/** translate + scale a group of 100-unit art to (x, y) at size s */
export const at = (x: number, y: number, s: number, inner: string): string =>
  `<g transform="translate(${n2(x)} ${n2(y)}) scale(${n2(s / 100)})">${inner}</g>`;

// ------------------------------------------------------------------ icons (100-unit, centred)

/** The shaping tools 0..7 (draw_tool_icon). Uses currentColor. */
export function toolIcon(tool: number): string {
  const col = 'currentColor';
  const w = 6.5;
  switch (tool) {
    case 0: {
      const top = profile((x) => {
        const t = Math.min(1, Math.abs(x) / 0.26);
        return 0.08 + (Math.abs(x) < 0.26 ? 0.24 * (1 - t * t) : 0);
      });
      return earth(top, col, w) + arrow([0, -44], [0, -4], col, w, 13);
    }
    case 1: {
      const top = profile((x) => 0.2 - 0.3 * Math.exp((-x * x) / 0.035));
      return earth(top, col, w) + arrow([0, -16], [0, -48], col, w, 13);
    }
    case 2: {
      const lc: Pt[] = [[-48, -2], [-24, -2], [-20, 44], [-48, 44]];
      const rc: Pt[] = [[24, -2], [48, -2], [48, 44], [20, 44]];
      let s = poly(lc, col, 0.22) + poly(rc, col, 0.22);
      s += line([[-48, -2], [-24, -2], [-20, 44]], col, w) + line([[48, -2], [24, -2], [20, 44]], col, w);
      s += line([[-30, -10], [30, -10]], col, w * 1.3);
      s += line(ellipse(0, 26, 24, 30, 24, Math.PI, TAU), col, w);
      for (const x of [-0.12, 0, 0.12]) {
        const yy = 0.26 - 0.3 * Math.sqrt(Math.max(0, 1 - (x / 0.24) ** 2));
        s += line([[x * 100, -10], [x * 100, yy * 100]], col, w * 0.6, 0.6);
      }
      return s;
    }
    case 3: {
      const rough: Pt[] = [];
      for (let i = 0; i <= 10; i++) rough.push([(-0.44 + (0.88 * i) / 10) * 100, (-0.2 + (i % 2 === 0 ? 0.09 : -0.06)) * 100]);
      let s = line(rough, col, w * 0.8, 0.4);
      s += earth(profile((x) => 0.12 + Math.sin(x * 7.5) * 0.08), col, w);
      s += line([[-6, -5], [6, -5]], col, w * 0.7, 0.6);
      return s;
    }
    case 4: {
      const rock = ellipse(0, 42, 48, 82, 30, Math.PI, TAU);
      let s = poly(rock, col, 0.22) + line(rock, col, w) + line([[-48, 42], [48, 42]], col, w);
      s += poly(ellipse(0, 42, 19, 32, 20, Math.PI, TAU), '#04050a', 0.92, col, w);
      s += line([[-30, -12], [-22, -20]], col, w * 0.6, 0.5) + line([[24, -2], [33, -10]], col, w * 0.6, 0.5);
      return s;
    }
    case 5:
      return `<g transform="translate(0 -2) scale(.62)">${lanternArt(1, C.warm)}</g>`;
    case 6: {
      const st: Pt[] = [[-46, 42], [-46, 26]];
      for (let k = 0; k < 4; k++) {
        const x0 = -0.46 + k * 0.2;
        st.push([(x0 + 0.2) * 100, (0.26 - k * 0.15) * 100]);
        st.push([(x0 + 0.2) * 100, (0.26 - (k + 1) * 0.15) * 100]);
      }
      st.push([46, -34], [46, 42]);
      let s = poly(st, col, 0.22) + line(st.slice(1, st.length - 1), col, w) + line([[-46, 42], [46, 42]], col, w);
      s += arrow([-42, -2], [-2, -34], col, w * 0.8, 10, 0.8);
      return s;
    }
    case 7: {
      const top = profile((x) => (Math.abs(x) < 0.28 ? 0.02 : 0.02 + (x < 0 ? 0.16 : -0.18) * ((Math.abs(x) - 0.28) / 0.18)));
      let s = earth(top, col, w);
      const ghost: Pt[] = [];
      for (let i = 0; i <= 8; i++) ghost.push([(-0.28 + (0.56 * i) / 8) * 100, (-0.08 + (i % 2 === 0 ? 0.07 : -0.05)) * 100]);
      s += line(ghost, col, w * 0.7, 0.35);
      s += line([[-34, -34], [34, -34]], col, w);
      for (const x of [-34, 34]) s += line([[x, -41], [x, -27]], col, w);
      s += `<circle cx="0" cy="-34" r="5" fill="none" stroke="${col}" stroke-width="${n2(w * 0.8)}"/>`;
      return s;
    }
  }
  return '';
}

function mix(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s: number): number => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
  return '#' + ((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1);
}

/** A lantern (draw_lantern). light 0 (out) .. 1 (bright). */
export function lanternArt(light = 1, tint: string = C.warm, alpha = 1): string {
  const w = 6;
  const lit = light > 0.05;
  const frame = lit ? '#ccc2ad' : '#808ca6';
  const fa = lit ? alpha : alpha * 0.8;
  let s = '';
  if (light > 0.02) s += glow(0, 6, 100 * (0.5 + 0.5 * light), tint, 0.55 * light * alpha);
  s += `<path d="M-9 -36A9 9 0 0 1 9 -36" fill="none" stroke="${frame}" stroke-opacity="${fa}" stroke-width="${w}"/>`;
  s += poly([[-16, -24], [16, -24], [22, -16], [-22, -16]], frame, fa);
  const core = lit ? mix(tint, C.warmHot, 0.5) : '#292e3d';
  s += poly([[-17, -16], [17, -16], [20, 26], [-20, 26]], core, lit ? alpha * (0.25 + 0.75 * light) : alpha * 0.9, frame, w, fa);
  if (lit) s += poly(ellipse(0, 6, 7, 11, 12), '#fff7e0', alpha * light);
  s += poly([[-24, 26], [24, 26], [20, 34], [-20, 34]], frame, fa);
  return s;
}

/** A cairn of stacked stones, with a flame when lit (draw_cairn). */
export function cairnArt(lit: boolean, col: string = C.warm, alpha = 1): string {
  const w = 5.5;
  const stone = lit ? '#a8b3cc' : '#808fad';
  let s = '';
  if (lit) s += glow(0, -28, 70, col, 0.5 * alpha);
  const stones: [number, number, number, number][] = [[0, 33, 40, 12], [2, 13, 30, 10], [-2, -4, 21, 8]];
  for (const [x, y, rx, ry] of stones) {
    s += lit
      ? `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="#383d4d" fill-opacity="${alpha}" stroke="${stone}" stroke-opacity="${alpha}" stroke-width="${w}"/>`
      : `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="#1f2433" fill-opacity="${alpha * 0.6}" stroke="${stone}" stroke-opacity="${alpha * 0.85}" stroke-width="${w}"/>`;
  }
  if (lit) {
    const f: Pt[] = [];
    for (let i = 0; i <= 20; i++) {
      const t = (i / 20) * TAU;
      const ns = Math.max(0, -Math.sin(t));
      const r = 0.11 * (1 - 0.75 * ns * ns);
      f.push([Math.cos(t) * r * 0.85 * 100, (-0.24 + Math.sin(t) * r - ns ** 3 * 0.18) * 100]);
    }
    s += poly(f, mix(col, C.warmHot, 0.4), alpha);
    s += `<ellipse cx="0" cy="-22" rx="4" ry="6" fill="#fffae6" fill-opacity="${alpha}"/>`;
  }
  return s;
}

/** A hooded pilgrim carrying a lantern on a staff (draw_pilgrim). */
export function pilgrimArt(col = '#d9dff2', light = 1, facing = 1, alpha = 1): string {
  const w = 5;
  const f = facing;
  const dark = '#5a6176';
  const cloak: Pt[] = [[-2 * f, -30], [12 * f, -26], [17 * f, -10], [20 * f, 42], [-20 * f, 42], [-13 * f, -10], [-10 * f, -26]];
  let s = `<g opacity="${alpha}">`;
  s += poly(cloak, dark, 1, col, w);
  s += `<ellipse cx="${3 * f}" cy="-33" rx="10" ry="11" fill="${dark}" stroke="${col}" stroke-width="${w}"/>`;
  s += line([[26 * f, 44], [32 * f, -36]], col, w);
  const lx = 38 * f, ly = -24;
  if (light > 0.02) {
    s += glow(lx, ly, 36 * (0.6 + 0.4 * light), C.warm, 0.75 * light);
    s += `<ellipse cx="${lx}" cy="${ly}" rx="5" ry="6.5" fill="${C.warmHot}" fill-opacity="${light}"/>`;
  } else s += `<ellipse cx="${lx}" cy="${ly}" rx="5" ry="6.5" fill="#333847" stroke="${col}" stroke-width="${w * 0.6}"/>`;
  return s + '</g>';
}

/** Echo: ripples around a point (draw_echo). */
export function echoArt(col: string = C.cold, alpha = 1): string {
  const w = 7;
  let s = `<circle r="9" fill="${col}" fill-opacity="${alpha}"/>`;
  for (let i = 0; i < 3; i++) {
    const r = 20 + i * 13;
    const a = alpha * (1 - i * 0.28);
    const arc = (a0: number, a1: number): string => {
      const x0 = Math.cos(a0) * r, y0 = Math.sin(a0) * r, x1 = Math.cos(a1) * r, y1 = Math.sin(a1) * r;
      return `<path d="M${n2(x0)} ${n2(y0)}A${r} ${r} 0 0 1 ${n2(x1)} ${n2(y1)}" fill="none" stroke="${col}" stroke-opacity="${n2(a)}" stroke-width="${w}" stroke-linecap="round"/>`;
    };
    s += arc(-0.7, 0.7) + arc(Math.PI - 0.7, Math.PI + 0.7);
  }
  return s;
}

/** A shade of the Hush (draw_shade). */
export function shadeArt(col = '#9eb3f2'): string {
  const p: Pt[] = [];
  for (let i = 0; i <= 32; i++) {
    const t = (i / 32) * TAU;
    const r = 0.28 + 0.06 * Math.sin(t * 5) * Math.max(0, Math.sin(t));
    p.push([Math.cos(t) * r * 0.85 * 100, (Math.sin(t) * r * 1.25 + (Math.sin(t) > 0 ? 0.12 * Math.sin(t * 3) : 0)) * 100]);
  }
  let s = glow(0, 0, 70, col, 0.25) + poly(p, '#0d0f1a', 0.95, col, 4.5, 0.7);
  for (const x of [-9, 9]) s += glow(x, -7, 12, col, 0.9) + `<ellipse cx="${x}" cy="-7" rx="3.5" ry="5" fill="#e6f0ff"/>`;
  return s;
}

/** A mouse with one button lit (draw_mouse). which: left | right | wheel | '' */
export function mouseArt(which: string, accent: string = C.warm): string {
  const w = 3.5;
  const out = '#bfcce6';
  let s = poly(ellipse(0, 5, 30, 44, 40), '#1a1f2b', 0.95, out, w);
  const split = -6;
  if (which === 'left' || which === 'right') {
    const sg = which === 'left' ? -1 : 1;
    const pp: Pt[] = [[0, split]];
    for (let i = 0; i < 15; i++) {
      const a = -Math.PI / 2 + (sg * Math.PI * 0.5 * i) / 14;
      const q: Pt = [Math.cos(a) * 30, 5 + Math.sin(a) * 44];
      if (q[1] <= split) pp.push(q);
    }
    pp.push([sg * 29.4, split]);
    s += poly(pp, accent, 0.85);
  }
  s += line([[-29, split], [29, split]], out, w) + line([[0, -39], [0, split]], out, w);
  s += `<rect x="-4.5" y="-30" width="9" height="16" rx="4.5" fill="${which === 'wheel' ? accent : '#4d5769'}"/>`;
  return s;
}

/** A finger touch glyph for the touch controls page. kind: tap | drag | two | pinch | twist */
export function touchArt(kind: string, accent: string = C.warm): string {
  const dot = (x: number, y: number): string => `<circle cx="${x}" cy="${y}" r="9" fill="${accent}" fill-opacity=".85"/><circle cx="${x}" cy="${y}" r="16" fill="none" stroke="${accent}" stroke-opacity=".45" stroke-width="3"/>`;
  const col = C.cold;
  switch (kind) {
    case 'tap':
      return dot(0, 0) + `<circle r="28" fill="none" stroke="${col}" stroke-opacity=".35" stroke-width="3"/>`;
    case 'drag':
      return dot(-22, 10) + arrow([-6, 2], [30, -14], col, 5, 12, 0.8);
    case 'two':
      return dot(-14, 8) + dot(14, -8) + arrow([-6, 26], [30, 26], col, 4, 10, 0.7);
    case 'pinch':
      return dot(-12, 12) + dot(12, -12) + arrow([-22, 22], [-40, 40], col, 4, 10, 0.7) + arrow([22, -22], [40, -40], col, 4, 10, 0.7);
    case 'twist':
      return dot(-18, 0) + dot(18, 0) + `<path d="M-30 -22A36 36 0 0 1 30 -22" fill="none" stroke="${col}" stroke-opacity=".7" stroke-width="4"/>` + arrow([24, -27], [31, -20], col, 4, 10, 0.7);
    case 'three':
      return dot(-22, 6) + dot(0, -4) + dot(22, 6) + arrow([0, 18], [0, 44], col, 4, 10, 0.7);
  }
  return dot(0, 0);
}

/** A row of keycaps (HTML). */
export const keycaps = (keys: string[], cls = ''): string => `<span class="keys ${cls}">${keys.map((k) => `<kbd>${k}</kbd>`).join('')}</span>`;

// ------------------------------------------------------------------ small animated art (ui_art.gd)

/** Tip / sign art: tip, tip_stuck, tip_refuse, tip_lit, tip_echo, tip_shade */
export function tipArt(kind: string): string {
  switch (kind) {
    case 'tip_stuck':
    case 'tip_refuse': {
      const mc = kind === 'tip_stuck' ? C.warm : C.danger;
      return (
        `<g class="pulse">${glow(0, 0, 55, mc, 0.35)}</g>` +
        at(-6, 12, 70, pilgrimArt()) +
        `<text x="16" y="-12" font-size="36" font-weight="700" fill="${mc}">${kind === 'tip_stuck' ? '?' : '!'}</text>`
      );
    }
    case 'tip_lit':
      return at(0, 8, 85, cairnArt(true));
    case 'tip_echo':
      return (
        `<path d="${arcPath(0, 0, 38, Math.PI * 0.75, Math.PI * 2.25)}" fill="none" stroke="#fff" stroke-opacity=".1" stroke-width="7"/>` +
        `<path class="pulse" d="${arcPath(0, 0, 38, Math.PI * 0.75, Math.PI * 0.95)}" fill="none" stroke="${C.danger}" stroke-width="7"/>` +
        at(0, 0, 42, echoArt(C.cold, 0.9))
      );
    case 'tip_shade':
    case 'shade':
      return `<g class="bob">${at(0, 0, 90, shadeArt())}</g>`;
    default:
      return glow(0, 0, 50, C.cold, 0.25) + at(0, 0, 80, lanternArt(1));
  }
}

export function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const x0 = cx + Math.cos(a0) * r, y0 = cy + Math.sin(a0) * r;
  const x1 = cx + Math.cos(a1) * r, y1 = cy + Math.sin(a1) * r;
  const large = Math.abs(a1 - a0) > Math.PI ? 1 : 0;
  return `M${n2(x0)} ${n2(y0)}A${n2(r)} ${n2(r)} 0 ${large} 1 ${n2(x1)} ${n2(y1)}`;
}

// ------------------------------------------------------------------ how-to illustrations

function backdrop(w: number, h: number): string {
  const far: Pt[] = [];
  for (let i = 0; i <= 24; i++) far.push([(w * i) / 24, h * (0.38 + 0.12 * Math.sin(i * 0.9) + 0.06 * Math.sin(i * 2.3))]);
  return poly([...far, [w, h], [0, h]], '#29334d', 0.35);
}
function ground(p: Pt[], h: number, col = C.coldDim): string {
  return poly([...p, [p[p.length - 1][0], h], [p[0][0], h]], '#1f2638', 0.9) + line(p, col, 2, 0.8);
}
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The four illustrated how-to cards (walk, hush, tools, echo), SMIL-animated, w×h units. */
export function howToArt(kind: string, w = 336, h = 150): string {
  const vb = `0 0 ${w} ${h}`;
  let s = '';
  if (kind === 'walk') {
    s += backdrop(w, h);
    const slope = (x: number): number => h * (0.86 - 0.5 * smooth(0, 1, x / w)) + Math.sin(x * 0.05) * 3;
    const g: Pt[] = [];
    for (let i = 0; i <= 40; i++) g.push([(w * i) / 40, slope((w * i) / 40)]);
    s += ground(g, h);
    for (let i = 0; i < 12; i++) {
      const x = w * 0.1 + (w * 0.7 * i) / 11;
      s += `<circle cx="${n2(x)}" cy="${n2(slope(x) - 3)}" r="1.6" fill="${C.warm}" fill-opacity=".55"/>`;
    }
    const cx = w * 0.86;
    s += at(cx, slope(cx) - h * 0.15, h * 0.34, cairnArt(true));
    // pilgrims walk up the slope (Godot: fmod(x + t*14, w*0.62) + w*0.06)
    const route: Pt[] = [];
    for (let i = 0; i <= 20; i++) {
      const x = w * 0.06 + (w * 0.62 * i) / 20;
      route.push([x, slope(x) - h * 0.13]);
    }
    const dur = (w * 0.62) / 14;
    for (let i = 0; i < 3; i++) {
      const begin = -((w * (0.12 + i * 0.16)) / 14);
      s += `<g>${at(0, 0, h * 0.28, pilgrimArt())}<animateMotion dur="${n2(dur)}s" begin="${n2(begin)}s" repeatCount="indefinite" path="${pathOf(route)}"/></g>`;
    }
  } else if (kind === 'hush') {
    s += backdrop(w, h);
    s += ground([[0, h * 0.95], [w * 0.18, h * 0.62], [w * 0.42, h * 0.46], [w * 0.62, h * 0.4], [w * 0.8, h * 0.5], [w, h * 0.72]], h);
    s += at(w * 0.5, h * 0.3, h * 0.28, pilgrimArt()) + at(w * 0.62, h * 0.27, h * 0.26, pilgrimArt('#d9dff2', 1, -1));
    const level = h * 0.74;
    let bands = '';
    for (let b = 0; b < 3; b++) {
      const y0 = h * (0.18 + b * 0.27) * 0.3;
      const p: Pt[] = [];
      for (let i = 0; i <= 24; i++) p.push([(w * i) / 24 * 1.2 - w * 0.1, y0 + Math.sin(i * 0.8 + b * 1.7) * 3]);
      bands += `<g><animateTransform attributeName="transform" type="translate" values="0 0;${-w * 0.05} 0;0 0" dur="${4 + b}s" repeatCount="indefinite"/>${poly([...p, [w * 1.1, h], [-w * 0.1, h]], '#8ca8eb', 0.2)}${line(p, '#8ca8eb', 2, 0.9 - b * 0.2)}</g>`;
    }
    s += `<g><animateTransform attributeName="transform" type="translate" values="0 ${n2(level)};0 ${n2(level - h * 0.08)};0 ${n2(level)}" dur="7.8s" repeatCount="indefinite"/>${bands}</g>`;
    for (const x of [0.16, 0.86]) s += arrow([w * x, h * 0.95], [w * x, level - h * 0.1], C.danger, 2.2, 9, 0.85);
    s += `<line x1="${w * 0.3}" y1="${h * 0.52}" x2="${w * 0.78}" y2="${h * 0.52}" stroke="${C.warm}" stroke-opacity=".5" stroke-width="1.4" stroke-dasharray="6 5"/>`;
  } else if (kind === 'tools') {
    const n = 8;
    const cell = w / n;
    const sz = Math.min(cell * 0.56, h * 0.44);
    for (let i = 0; i < n; i++) {
      const cx = cell * (i + 0.5);
      const tc = TOOL_HEX[i];
      const tw = Math.min(cell * 0.8, h * 0.62);
      const ty = h * 0.08;
      const th = h * 0.62;
      const kh = h * 0.18;
      s += `<g><animateTransform attributeName="transform" type="translate" values="0 0;0 0;0 -4;0 0" keyTimes="0;${n2(Math.min(0.9, i * 0.11))};${n2(Math.min(0.95, i * 0.11 + 0.05))};1" dur="3.9s" repeatCount="indefinite"/>`;
      s += `<rect x="${n2(cx - tw / 2)}" y="${n2(ty)}" width="${n2(tw)}" height="${n2(th)}" rx="10" fill="${tc}" fill-opacity=".13" stroke="${tc}" stroke-opacity=".45"/>`;
      s += `<g style="color:${tc}">${at(cx, ty + th / 2, sz, toolIcon(i))}</g></g>`;
      s += `<rect x="${n2(cx - kh / 2)}" y="${n2(h * 0.76)}" width="${n2(kh)}" height="${n2(kh)}" rx="5" fill="${tc}" fill-opacity=".35" stroke="${tc}" stroke-opacity=".9"/>`;
      s += `<text x="${n2(cx)}" y="${n2(h * 0.76 + kh * 0.72)}" text-anchor="middle" font-size="${n2(kh * 0.62)}" font-weight="700" fill="#fff">${i + 1}</text>`;
    }
  } else if (kind === 'echo') {
    const c: Pt = [w * 0.5, h * 0.52];
    const rad = h * 0.34;
    const a0 = Math.PI * 0.75;
    const len = rad * Math.PI * 1.5;
    s += `<path d="${arcPath(c[0], c[1], rad, a0, a0 + Math.PI * 1.5)}" fill="none" stroke="#fff" stroke-opacity=".08" stroke-width="7"/>`;
    s += `<path d="${arcPath(c[0], c[1], rad, a0, a0 + Math.PI * 1.5)}" fill="none" stroke="${C.cold}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${n2(len * 0.45)} ${n2(len * 2)}"><animate attributeName="stroke-dasharray" values="${n2(len * 0.2)} ${n2(len * 2)};${n2(len * 0.75)} ${n2(len * 2)};${n2(len * 0.2)} ${n2(len * 2)}" dur="7s" repeatCount="indefinite"/></path>`;
    s += at(c[0], c[1], h * 0.3, echoArt());
    const lx = w * 0.14;
    s += `<g style="color:${TOOL_HEX[0]}">${at(lx, h * 0.45, h * 0.32, toolIcon(0))}</g>`;
    s += `<text x="${n2(lx)}" y="${n2(h * 0.88)}" text-anchor="middle" font-size="${n2(h * 0.2)}" font-weight="700" fill="${C.danger}">−</text>`;
    s += arrow([c[0] - rad - 8, c[1] - 2], [lx + h * 0.2, h * 0.45], TOOL_HEX[0], 1.6, 7, 0.6);
    const rx = w * 0.86;
    s += at(rx, h * 0.45, h * 0.34, cairnArt(true));
    s += `<text x="${n2(rx)}" y="${n2(h * 0.88)}" text-anchor="middle" font-size="${n2(h * 0.2)}" font-weight="700" fill="#99ffb3">+</text>`;
    s += arrow([rx - h * 0.2, h * 0.45], [c[0] + rad + 8, c[1] - 2], C.warm, 1.6, 7, 0.6);
  }
  return `<svg viewBox="${vb}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${s}</svg>`;
}

/** escape text for innerHTML */
export const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
