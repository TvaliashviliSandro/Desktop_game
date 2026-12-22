// The illustrated "how to play" cards and the controls pages (ui/how_to.gd), shared by the title screen
// and the pause menu. Touch screens get finger wording and a touch controls page.
import { TOOL_NAMES } from '../game/Tools';
import { at, esc, howToArt, keycaps, mouseArt, svg, tipArt, TOOL_HEX, TOOL_VERBS, toolIcon, touchArt } from './kit';

const CARDS: [string, string, string, string][] = [
  ['walk', 'They walk on their own', 'The lantern-bearers climb toward the next beacon by themselves. You never steer them: you shape the mountain under their feet.', ''],
  ['hush', 'The Hush is rising', 'A cold fog creeps up from below. Keep the group above it: a lantern that sinks into the Hush goes quiet for good.', ''],
  [
    'tools', 'Shape the land',
    'Tools 1–5 shape the ground (hold the mouse; Bridge and Tunnel: drag end to end). 6 places guide lanterns: the pilgrims walk through them in order. 7 Stairs: drag bottom to top. 8 Flatten: hold to level a shelf.',
    'Tap the round tool button (bottom right) and pick a tool. Carve, Raise, Smooth, Flatten: hold a finger (the ring shows the brush). Bridge, Tunnel, Stairs: tap the start, tap the end, then ✓. Lantern: tap to place a guide lantern.',
  ],
  ['echo', 'Echo is your will', 'Every change to the land spends Echo. It returns slowly, and each pilgrim who reaches a beacon gives some back.', ''],
];

export function howToCards(touch: boolean, cls = ''): string {
  return CARDS.map(
    ([art, title, body, tbody], i) =>
      `<div class="howcard ${cls}"><div class="art">${howToArt(art)}</div><div class="hb"><div class="hh"><span class="no">${String(i + 1).padStart(2, '0')}</span>${esc(title)}</div><p>${esc(touch && tbody ? tbody : body)}</p></div></div>`,
  ).join('');
}

const row = (glyph: string, action: string, detail = ''): string =>
  `<div class="crow"><div class="glyph">${glyph}</div><div><div class="ca">${esc(action)}</div>${detail ? `<div class="cd">${esc(detail)}</div>` : ''}</div></div>`;
const mouse = (w: string): string => `<span class="mouse">${svg(mouseArt(w, w === 'left' ? '#ffbd66' : '#a3ccff'), '-33 -42 66 92')}</span>`;
const finger = (k: string): string => `<span class="finger">${svg(touchArt(k))}</span>`;
const section = (t: string): string => `<div class="sect">${t}</div>`;

function toolsGrid(touch: boolean): string {
  return `<div class="tgrid">${TOOL_NAMES.map(
    (n, i) =>
      `<div class="trow">${touch ? '' : keycaps([String(i + 1)])}<span class="ti" style="color:${TOOL_HEX[i]}">${svg(toolIcon(i))}</span><div><div class="ca" style="color:${TOOL_HEX[i]}">${n}</div><div class="cd">${TOOL_VERBS[i]}</div></div></div>`,
  ).join('')}</div>`;
}

function signs(touch: boolean): string {
  const sign = (art: string, t: string, d: string): string =>
    `<div class="sign"><span class="sa">${svg(at(0, 0, 100, tipArt(art)))}</span><div><div class="ca">${t}</div><div class="cd">${d}</div></div></div>`;
  return (
    section('SIGNS') +
    `<div class="signs">${sign('tip_stuck', 'Can’t find a way', 'Tunnel or Bridge toward the beacon.')}${sign('tip_refuse', 'The way leads into the Hush', 'Raise higher ground, or Bridge over.')}${sign('shade', 'A shade climbs', touch ? 'Carve or Raise right under it.' : 'Carve or Raise right under it.')}</div>`
  );
}

/** Two columns: camera on the left, tools on the right, signs below. */
export function controlsPage(touch: boolean): string {
  if (touch) {
    return `<div class="controls"><div class="ccols"><div class="ccol">${section('LOOK  &  MOVE')}
      ${row(finger('drag'), 'Move the view', 'drag one finger (flick to glide)')}
      ${row(finger('pinch'), 'Zoom', 'pinch with two fingers')}
      ${row(finger('twist'), 'Turn the view', 'twist two fingers')}
      ${row(finger('two'), 'Tilt', 'drag two fingers up or down')}
      ${row(finger('tap'), 'Back to the group', 'double-tap, or the ◎ button')}
      ${row(finger('tap'), 'Jump to a problem', 'tap a ? marker or the beacon arrow')}
      ${row(`<span class="pillg">⋯</span>`, 'Speed, follow, walkable ground', 'the ⋯ button, top right')}
    </div><div class="ccol">${section('TOOLS')}${toolsGrid(true)}
      ${row(`<span class="pillg">− +</span>`, 'Brush size', 'in the tool fan')}
      ${row(`<span class="pillg">✓ ✕</span>`, 'Bridge · Tunnel · Stairs', 'tap start, tap end, then ✓ to build')}
      ${row(`<span class="pillg">Move</span>`, 'Move mode', 'one finger moves the camera; nothing changes')}
      ${row(`<span class="pillg">■ Stop</span>`, 'Stop / Go', 'halt the pilgrims to plan a road')}
      ${row(`<span class="pillg">◀ Back</span>`, 'Pause', 'the phone’s back button or Menu')}
    </div></div>${signs(true)}</div>`;
  }
  return `<div class="controls"><div class="ccols"><div class="ccol">${section('SHAPE  &  LOOK')}
    ${row(mouse('left'), 'Shape the land', 'hold with the selected tool')}
    ${row(mouse('right'), 'Turn the camera', 'drag')}
    ${row(mouse('wheel'), 'Zoom', 'scroll  ·  middle-drag to pan')}
    ${row(keycaps(['W', 'A', 'S', 'D']), 'Move the view', 'or the arrow keys')}
    ${row(keycaps(['Q', 'E']), 'Rotate the view')}
    ${row(keycaps(['F']), 'Follow the group')}
    ${row(keycaps(['Tab', '-', '=']), 'Game speed', '1×  ·  2×  ·  3×')}
    ${row(`<span class="sa">${svg(at(0, 0, 100, tipArt('tip_stuck')))}</span>`, 'Jump to a problem', 'click a ? marker or the beacon arrow')}
  </div><div class="ccol">${section('TOOLS')}${toolsGrid(false)}
    ${row(keycaps(['[', ']']), 'Brush size', 'for Carve, Raise and Smooth')}
    <div class="crow2">${row(keycaps(['Esc']), 'Pause')}${row(keycaps(['F11']), 'Fullscreen')}</div>
  </div></div>${signs(false)}</div>`;
}
