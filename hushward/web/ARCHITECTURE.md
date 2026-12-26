# Hushward web: architecture

The web version of Hushward (Vite + TypeScript + three.js) becomes the mobile game: Capacitor wraps
`dist/` into an Android APK (`android/`, `.github/workflows/android-web.yml`). It must play the same as
the Godot game in `..` ("same everything") while staying hitch-free on phones.

```
npm install
npm run dev        # sync assets + dev server (http://localhost:5173, ?quality=phone|high, ?seed=N)
npm run build      # sync assets + typecheck + dist/
npm run preview    # serve dist/ on :4173
node scripts/perf-test.mjs phone 20 shots          # phone emulation, fly 20 s, frame-time report
node scripts/interact-test.mjs shots               # mouse + multi-touch gesture checks
node scripts/shot.mjs out.png desktop "js expr"     # one screenshot after running some JS
```

URL parameters: `quality=phone|high`, `seed=<int>` (default 20261220, like main.gd), `save=<id>` (IndexedDB
save slot), `scale=0.25..1` (render scale), `fly=<m/s>` (autopilot toward -Z, for profiling).
`window.hush` is the `Game` instance (tests and the console use it).

## Performance rules (why the Godot APK stuttered, and what this build does instead)

The Godot build hitched at the start of a journey and when a beacon was lit: chunk meshing, navmesh bakes,
far-land rebuilds and grass placement ran on the main thread. Here:

1. **Everything heavy runs in Web Workers.** Terrain generation + Surface Nets meshing run in a pool of
   2-4 workers (`world/terrain.worker.ts`). Navmesh baking (recast-navigation, `nav/nav.worker.ts`) and anything that
   scatters props/grass must also run in a worker (or be time-sliced).
2. **Main-thread streaming work is time-sliced**: `ChunkStreamer.update` stops after `streamBudgetMs`
   (3 ms phone / 4 ms high) and uploads at most `maxUploadsPerFrame` meshes per frame.
3. **Buffers are recycled** (`GeometryPool`): chunk re-meshes reuse the same GL buffers (bufferSubData).
4. **Shaders are compiled up front** (`Renderer.precompile`, called before the loading screen closes).
   Any new material a gameplay system adds (beacon flame, effects) must exist in the scene (even invisible)
   before `world:ready`, so lighting a beacon never compiles a shader mid-game.
5. **No per-frame allocation storms**; avoid `new` in hot loops (vectors are reused in the rig/tools).

Measured (Chromium + SwiftShader in the container; GPU cost is not representative, main-thread JS is):
see the report in the commit / PLAN.md. Phone emulation flying 20 s: main-thread JS avg ~1.2 ms/frame,
worst ~5 ms, streaming worst ~2 ms, no frame over 50 ms.

## Modules

```
src/
  main.ts                 entry: new Game(canvas, document.body); window.hush = game
  core/
    Game.ts               owns everything, rAF loop, fixed-step simulation, Systems
    EventBus.ts           typed events (GameEvents) between modules
    Quality.ts            "phone" | "high" presets (pixel ratio, shadows, view distance, budgets)
    Profiler.ts           per-frame JS time ring buffer (debug overlay, perf tests)
    GodotRandom.ts        exact port of Godot's RandomNumberGenerator (PCG32): same seed → same choices
  world/
    constants.ts          CHUNK=32, padding, SDF quantization (godot_voxel's snorm16 * 0.002)
    generator.ts          the Godot voxel graph (FastNoiseLite), height2d / sdf / generatedHeight
    surfaceNets.ts        mesher (workers): smooth vertices + smooth normals, LOD skirts
    terrain.worker.ts     worker: column jobs (generate + mesh all vertical chunks), remesh jobs
    protocol.ts           worker message types
    WorkerPool.ts         workers + priority queue
    ChunkStreamer.ts      quadtree LOD streaming, budgeted uploads, LOD swaps without holes, remesh on edit
    GeometryPool.ts       recycled BufferGeometries
    VoxelStore.ts         level-0 voxel data on the main thread + the player's edits
    TerrainEditor.ts      VoxelTool ops: sphere / path / smooth / flatten / stairs / bridge / tunnel, undo tiles
    EditPersistence.ts    edits → IndexedDB (save & continue)
    World.ts              facade: update, raycast, sdf, surfaceY, groundHeight, findFlatSite, editor, onEdited
  render/
    Renderer.ts           WebGLRenderer, scene, camera, moon + fill + sky ambient, shadows (high), precompile
    MountainMaterial.ts   mountain.gdshader on MeshStandardMaterial (+ brush cursor ring, Hush under-shading)
    Sky.ts                sky.gdshader (stars, moon, veil, horizon glow), drawn at the far plane
    HushSurface.ts        hush.gdshader sheet (fills only what no terrain covers; no depth pre-pass)
    Fog.ts                height fog patched into three's fog chunks (every material gets it)
    glsl.ts               shared noise / Hush GLSL
  camera/CameraRig.ts     spirit.gd camera: eased orbit/zoom/pitch, follow, fly, spring arm vs SDF
  input/Input.ts          touch gestures + mouse + keyboard → CameraRig / Tools
  game/
    Tools.ts              spirit.gd tools (8), stroke pay-by-change, drag preview + cost, undo, cancel/refund
    Economy.ts            Echo (stub with main.gd numbers)
  ui/                     the interface (section C): UI.ts root + Status, Compass, Indicators, ToolBar, Dock (+ speed
                          pill), Messages (caption, tip cards, region card), Screens (title, game over), PauseMenu,
                          Tutorial, HowTo; kit.ts = ui_kit.gd/ui_art.gd icons as SVG; ui.css
  audio/                  Audio.ts (WebAudio graph: master, choir, wind, sfx, Hush muffle), MusicDeck.ts (playlist)
  meta/                   contract.ts (typed view of game.state / pilgrims / beacons + their events), Settings,
                          Features, GameSpeed, SaveGame (+ best run), Phone (Capacitor back button / background), stubs
```

### Coordinates and units
Same as Godot: Y up, the range climbs toward **-Z** ("north"), 1 voxel = 1 m. Positions from the Godot
game can be used as-is.

### Game loop (core/Game.ts)

```
frame(now):
  input.update()                      held keys → rig targets
  fixed steps (1/60 s, × timeScale, max 5/frame): economy.fixedUpdate, systems[].fixedUpdate(dt)
  systems[].update(dt, alpha)         per frame, real time
  rig.update(dt)                      camera (real time, like Spirit: unaffected by game speed)
  tools.update(dt)                    cursor raycast, brush strokes, drag preview
  world.update(focus, camera)         streaming (≤ budget)
  renderer.update/render, ui.update
```

Gameplay plugs in as **Systems**:

```ts
interface System {
  start?(game: Game): void | Promise<void>;   // after the world is ready (shaders precompiled)
  fixedUpdate?(dt: number): void;             // simulation (pilgrims, Hush, beacons, physics step)
  update?(dt: number, alpha: number): void;   // visuals (interpolate with alpha), HUD
  dispose?(): void;
}
game.addSystem(new Pilgrims(game));
```

Useful `Game` fields: `events`, `world`, `rig`, `tools`, `economy`, `renderer` (`.scene`, `.camera`,
`.mountainUniforms`), `ui`, `rng` (GodotRandom seeded with the run seed), `seed`, `spawn`, `time`,
`timeScale` (1x/2x/3x), `paused`, `hushLevel` (the Hush port drives it; the renderer reads it).

### EventBus (core/EventBus.ts)
`events.on(type, fn) → off()`, `events.once`, `events.emit(type, payload)`. Types live in `GameEvents`:
`terrain:edited {box}`, `terrain:stroke {tool, cost}`, `tool:changed`, `mode:move`, `echo:changed`,
`hud:message {text, seconds}`, `sfx {name, db, pitch}`, `lantern:place {x,y,z}`, `input:tap {x,y}`,
`camera:follow`, `world:ready`. Add new events to the interface.

### World API (world/World.ts)

| call | what |
|---|---|
| `world.update(focus, camera)` | stream around the focus (Game calls it) |
| `world.raycast(origin, dir, max)` → `{point, normal, distance, editable}` \| null | SDF march + bisection; cursor, clicks |
| `world.sdf(x, y, z)` | live field (edits included; generator outside the loaded area) |
| `world.isSolid(p)`, `world.normalAt(p)` | |
| `world.surfaceY(x, z, fromY?)` | live ground (highest rock below fromY) |
| `world.groundHeight(x, z)` | generated height, no edits (= WorldTerrain.generated_height) |
| `world.findFlatSite(center, radius, samples, rng, minY?)` | main.gd find_flat_site (same rng calls) |
| `world.sweep(from, to, radius)` | free distance along a segment (spring arm, line of sight) |
| `world.isEditable(x, z)` | level-0 voxel data present |
| `world.onEdited(fn)` | edit box listener (navmesh rebake, boulders, dangers) |
| `world.editor` | TerrainEditor (below) |
| `world.loadEdits()`, `world.persistence.flush()/clear()` | IndexedDB save of edited chunks |

`TerrainEditor` (godot_voxel semantics, `sdfScale` 0.5 like spirit.gd):
`sphere(c, r, 'add'|'remove'|'set', strength)`, `path(points, radii, mode, strength)` (round-cone chain =
VoxelTool.do_path: capsules for bridges/tunnels), `smoothSphere(c, r, blur)`, `flatten(c, flatY, r, strength)`,
`stairs(a, b)`, `bridge(a, b)`, `tunnel(a, b)`, `solidCount(c, r)` + `cellVolume(r)` (pay-by-change),
`newSnapshot()`, `saveTiles(snap, c, r)`, `restore(snap)` (8 m undo tiles like spirit.gd). Every op returns
false (and changes nothing) outside the editable (level-0) area. Edits apply instantly to the voxel data;
the affected chunks re-mesh in workers a frame or two later.

### Terrain details
- **Generator** (generator.ts) reproduces `_make_generator` exactly; checked against Godot 4.7 + godot_voxel
  for seed 20261220 (SDF equal to quantization, ~0.01 m) and `find_flat_site` gives the same spawn
  (15.58, 6.46, 29.92). The 3D crag noise is only evaluated within 12 m of the 2D height: the surface (and
  every mesh) is identical, only field values far from the surface differ (by ≤ 2.8 m, harmless for edits).
- **Streaming**: a quadtree of columns. Level L cells are 32·2^L m wide, sampled every 2^L m, 32 cells per
  chunk edge, split while the focus is closer than `lodFactor` × cell size (hysteresis 1.2). Level 0 (1 m) is
  the editable ring (~100 m); coarser levels reach `viewDistance` (360 m phone / 700 m high) and replace
  Godot's Terrain3D far lands. Coarse chunks carry a one-cell skirt (overlap) so LOD borders never crack.
  The fog fades the streaming edge into the sky.
- **Edits**: `VoxelStore.edited` keeps every edited 32³ chunk (Int16, 64 KB) for the whole run, even when its
  column unloads; workers get those chunks as overrides when they (re)generate nearby columns (all LODs).
  Saved to IndexedDB every 3 s and when the app goes to the background.

### Rendering
- `MountainMaterial` is three's MeshStandardMaterial with the Godot shader's colour/snow/moss/strata/bump/
  glitter/trails/Hush code injected, so lantern **PointLights**, shadows, fog and tone mapping just work.
  Uniforms (`renderer.mountainUniforms`): `snowLine`, `snowScale` (regions), `hushLevel`, `hushDeep/Edge`,
  `cursor`/`cursorColor` (brush ring), `trailMap`/`trailRect` (trails.gd port), colours.
- Phone quality: pixel ratio ≤ 1.5, no MSAA, no shadows, 2-octave noise in the shaders, no glitter.
  High: pixel ratio ≤ 2, MSAA, 2048 shadow map following the focus.
- Fog colour = the sky horizon colour (`renderer.fog.color` is shared with the sky's `horizon` uniform);
  regions tween that one colour and `fog.density` (main.gd REGIONS).

### Camera (camera/CameraRig.ts)
Targets `focus, yaw, pitch, distance`; smoothed `focusS, yawS, pitchS, distS` (same easing rates as
spirit.gd). `following` + `followTarget()` (one pilgrim) or `groupCentroid()` (the group): gameplay sets these
callbacks. `panPixels`, `panWorld`, `orbit`, `zoom`, `tilt`, `twist`, `moveInput/lift/turn` (keyboard),
`snap()`. The focus never enters rock; the camera arm stops short of rock (SDF sweep, 1 m probe, from the
pivot now and from where the pan / glide / height is heading). Focus x/z and height, arm length, tilt and
the collision offset are critically damped springs (`damp()`; no first-frame kick), the focus acceleration is
capped (long glides ease in). A camera grazing rock slides out along the SDF gradient (eased offset, hard
0.3 m floor). `rig.obstacles` (Run sets it to the beacons: `camRadius`, `camHeight`) are props the camera
keeps out of like rock (not the one being looked at).

### Input (input/Input.ts)
- Touch is phone-first (`input/Input.ts`): every finger delta is collected per frame and low-pass filtered (45 ms),
  then fed to the rig (which eases as well). One finger pans on a flat plane at the focus height (speed scales
  with zoom; a flick glides on) in Move mode and with Lantern / Bridge / Tunnel / Stairs; a tap uses the tool
  (Lantern places / removes; path tools: tap start, tap end, then ✓ / ✕ in the HUD, `Tools.pathA/pathB`,
  `confirmPath()`); in Move mode a tap picks a pilgrim, a double-tap follows the group again. Brushes: one finger
  shapes after 0.15 s, 70 px above the finger (`BRUSH_OFFSET`), with the stroke's cost live by the ring.
- Two fingers: recognised once, then locked: pinch = zoom toward the midpoint (+ pan), twist = turn (zoom damped),
  both fingers up/down = tilt. A second finger cancels the stroke and refunds it; after a multi-finger gesture
  nothing happens until every finger is up (no jump when one lifts). Idle 8 s (Move) / 15 s (a tool) after
  panning away → the camera eases back to the group (also the ◎ button and double-tap).
- Camera on touch (`rig.hugGround`, on from the start on a touch device): the focus height follows the ground
  ahead (no per-frame snapping); a hill or cliff behind the camera, or coming up along the pan, tilts the view up
  over it (target tilt ramps in rad/s, relaxes only once a view 0.25 rad lower is clear: no cycling); the arm
  pulls in only over the last part of the tilt. qa `cliff` section: the fast cliff drag on several seeds.
  `node scripts/camera-feel.mjs` replays long noisy touch sequences and reports per-frame jumps / reversals.
- Desktop: left = tool (Move mode: pan), right-drag orbit, middle-drag pan, wheel zoom, WASD/arrows, Q/E,
  Shift/PgUp up, Ctrl/PgDn down (not with Ctrl+Z), 1-8 tools, [ ] brush, F follow, M Move mode, Ctrl+Z undo.

### UI (ui/UI.ts)
`#ui` is a full-screen DOM layer (`pointer-events: none`; children opt in). Safe-area insets via CSS
`env(safe-area-inset-*)` (viewport-fit=cover). Touch targets ≥ 44-48 px. Add HUD components as small classes
that take `game` and subscribe to events; keep DOM writes to changes (not every frame) where possible.

The interface is the Godot HUD (hud.gd, ui/*, pause_menu.gd, extras/buttons.gd, game_speed.gd, tutorial.gd) in
HTML/CSS/SVG. Sizes are Godot design px × `--k` (CSS px per design px = min(h/720, w/1600), set on resize), with
floors for readable text. Touch layouts use `ui/PhoneHud.ts` instead of the desktop status panel, compass, tool
bar and dock: a compact status strip (Echo dial, lanterns, beacons), a thin Hush bar at the left edge, one round
tool button (bottom right) that fans out Move + the 8 tools (brush − / + inside), Stop/Go, Undo, Recenter, a "⋯"
sheet (speed, follow, walkable ground, menu) and the path ✓ / ✕ bar; tips are top-centre toasts. ~12 % of the
screen is UI in normal play (`node scripts/ux-shots.mjs shots` measures it and writes `shots/ux_*.jpg`).
`#ui.small` reflows the title and menus. Per frame only transforms/opacity/text change; the edge-marker
safe area is measured twice a second. `window.hushUI` is the UI (tests).

- Reads gameplay through `meta/contract.ts` (`ext(game).state`, `.pilgrims`, `.beacons`, `.guides`, `.walkView`)
  and `onExt(game, 'tip' | 'story' | 'region:changed' | 'game:over' | 'beacon:next' …)`, so core files never
  change for it. Missing pieces get guarded stubs at `world:ready` (`meta/stubs.ts`: `game.state` only);
  `?uidemo` adds a mock run (pilgrims, beacon, guide lanterns, a tip) for screenshots.
- Exposes `game.features.enabled(id)` (Pause > Experimental switches, applied after Restart),
  `game.audio.sfx(name, db, pitch)` (also the `sfx` event) and `game.hud.message(text, s)`.
- Game speed sets `game.timeScale` (1/2/3×; 1× before the start, in the menu and on game over). Pause sets
  `game.paused`. Settings: quality (saved, read by Quality.ts on the next start), difficulty → `state.difficulty`,
  volume, music, sensitivity → `rig.sensitivity`, fullscreen (web only).
- Save & continue: localStorage `hushward_save` written when `beacon:next` follows a lit beacon (state.serializeRun
  + pilgrims.serialize + summary); Continue calls `state.restoreRun(run, pilgrims)` then `state.begin()` (and
  spawns the saved pilgrims itself if restoreRun didn't). Erased on game over. Without a checkpoint the save's
  terrain edits are cleared before Game.init loads them.
- Audio: music streams through two `<audio>` elements (MediaElementSource) with 5.5 s crossfades and the next song
  prefetched 20 s ahead; wavs decode after `world:ready`. The context unlocks on the first tap and suspends in
  the background.
- Phone: Capacitor `@capacitor/app` back button toggles the pause menu; `visibilitychange`/`appStateChange` pause
  the game and audio.

Tests: `node scripts/ui-test.mjs phone|desktop` (functional checks, PORT env = preview port) and
`node scripts/ui-shots.mjs all shots` (every screen, phone emulation + 1600×900).

## Section B: world & rules (`src/systems/`)

`installSystems(game)` (called in `main.ts` before `game.init()`) creates and attaches:

| file | port of | on `game` |
|---|---|---|
| `Run.ts`, `Regions.ts` | main.gd rules: beacon chain, CROWN_INDEX 8, regions + cards, STORY, `diff()`, Echo regen/income (`regen × timeScale`), Hush rate per beacon, strays + Gathering Fire, shades spawning, unbury, win / endless / lose, maxClimb, tips, save & continue | `state`, `beacons`, `echo`, `echoMax`, `spendEcho`, `serializeRun`, `restoreRun` |
| `Beacon.ts` | beacon.gd (+ beam.gdshader): cairn, brazier, fire, embers, light | `beacons.list[i]` |
| `Hush.ts` | hush.gd: rise, surge, recede → `game.hushLevel` | `hush` |
| `Dangers.ts` | dangers.gd: surges, blizzards, gusts, lightning, cracked ledges, timed avalanches (never from edits) | `dangers` (`speedFactor()` for pilgrims) |
| `Shades.ts` | shade.gd (+ shade_cloak.gdshader) | `shades` |
| `Boulders.ts` | boulders.gd on **jolt-physics** (WASM, loaded in the background) | `boulders` (`obstacles()`, `boulder:settled`) |
| `Weather.ts` | weather.gd: GPU snow box + mist billboards | `weather` |
| `Fx.ts` | fx.gd replacement: GPU particle rings + `LightPool` (fixed PointLights) | `fx` (`fx.burst`, `fx.lights.request`) |
| `Shrines.ts` | extras/shrines.gd | `shrines` |
| `props.ts` | rock_mesh.gd, prop_meshes.gd, rock.gdshader, crack/scorch textures | |
| `PilgrimStub.ts` | **stub** of section A's `game.pilgrims` (only if absent) | |

Hitch rules followed here: every material and the light pool exist before `Renderer.precompile` (a warm-up
group is in the scene during precompile); point lights are never added mid-game (the pool's lights only
change intensity); beacon meshes, boulder scattering and the checkpoint run as frame-spread jobs
(`Clock.queue`); Jolt terrain tiles are built ≤ ~3 ms per frame and only around moving boulders.
Run flow: `world:ready` → `run:ready` (title) → `state.begin()` (or the first edit) → `run:begin` …
`beacon:lit` → 9 s of singing → `beacon:next` + `run:checkpoint` → … `game:over {victory}`.
Continue: `state.restoreRun(run, pilgrims)` applies in place (pilgrims spawned, camera moved, the group is settled
on the live ground once it streams in) when called before the run is set up (C's `?continue` path at
`world:ready`); called from the title (a fresh run already on the mountain) it reloads with `?continue=1`
(+ sessionStorage, so the camera streams the saved place first), like Godot reloading the scene.
Tests: `node scripts/systems-test.mjs phone|desktop shots http://localhost:4180/`, `scripts/systems-gallery.mjs`.

## Status: everything is ported (A pilgrims & navigation, B world & rules, C interface/audio/meta)

`main.ts`: `game.addSystem(new Pilgrims(game))` (A, first: B only stubs `game.pilgrims` if it is missing), then
`installSystems(game)` (B), the UI (C) is created by `Game`. Integration rules that came out of the full-journey test:

- **Reachable beacons.** `Run.placeNextBeacon` draws Godot's rng (direction + all 14 candidates) first, then asks
  the navmesh: the candidates are added to `pilgrims.extraCover`, and once those tiles are baked (≈1-2 s, behind
  the title screen or the singing; 12 s cap) the best-scoring candidate whose base the navmesh reaches from the
  group (≤ 2.5 m) is chosen, else Godot's choice. `BEACON i: …` in the console says which.
- **Shaders**: `Game.onWorldReady` precompiles twice: before the systems start and after (they add objects in
  `start()`), both behind the loading screen.
- **Lights**: one pool (`game.fx.lights`, B) for every warm light; A only creates its own when B is absent.
- **Lantern tool**: `lantern:place` is emitted whatever the Echo, so a lantern can be removed (refund) at low Echo;
  `Guides.place` checks the cost.
- **Pilgrims never stay inside rock**: `Pilgrim.unbury` (feet and chest) runs on every edit near them, and the
  0.5 s safety check falls back to it when the last safe spot was filled in.
- **APK size**: `vite.config.ts` aliases `@recast-navigation/wasm` to its file-loading build (no inline base64 copy).
- The debug overlay only shows with `?debug`.

Full-journey test (A + B + C live, phone emulation, a bot like main.gd `_bot`: Bridge/Tunnel toward the beacon when
most are stuck, Stairs when the beacon is on a step above them, carving under shades), plus a mid-run checkpoint →
reload → Continue check:

```
npm run build && npm run preview &
node scripts/journey-test.mjs 6 20261220,7,1234 shots      # minutes per seed, seeds, screenshots
```

Last run (SwiftShader, 4 cores, render scale 0.35, game speed 3x, 6 min per seed): seed 20261220 lit 4 beacons,
7 lit 2, 1234 lit 3; all 6 pilgrims alive in every run, no errors/warnings, no NaN positions, Continue restored
beacons/pilgrims/edits on every seed. Main-thread JS avg 3.4-4.9 ms/frame; around every later beacon (lit / next)
the worst frame was ≤ 29 ms. The one frame over 50 ms per run (47-119 ms here) is the first cairn being built
(`beacon:next 0`, 1.5-2 s after the camp is set up, normally while the title is still shown).

### Pathfinding vs the PC version (`scripts/path-test.mjs`, Godot `--pathstats`)

Same seeds, 300 s of game time each, unaided and with the bot; the same numbers on both sides (seconds with most
pilgrims stuck, metres walked toward / away from their targets, the first beacon). Godot:
`godot --headless --fixed-fps 60 -- --autostart --pathstats [--bot] --seed=N --frames=18000 --shot=/dev/null`
(`--pathpos` prints the tracks, `--navdump=prefix` the baked polygons). Web: `node scripts/path-test.mjs 300
20261220,7,1234 nobot,bot shots` (also writes top-down navmesh + track maps, `shots/path_*`).

What was wrong, and what changed:
- **Detours through cached tiles.** Godot's navmesh is one box (group + goal + 18 m, grown 10 m, sticky, clamped to
  180 m). The web baked 32 m tiles and *kept* them, and the box also took in the 14 beacon candidates while one
  was chosen, so Detour found 100-170 m routes around the mountain that the PC version never sees: pilgrims walked
  away from the cairn, split up and "lost the way" (path 3x the straight distance, a third of all walking away
  from the target). Now `NavBaker.gbox` is Godot's box (refit once a beacon is chosen) and the polygons outside
  it are flagged off (`FLAG_OUTSIDE`, the worker sends polygon centres with each tile; ≤ 1 ms/frame to re-flag).
  The navmesh itself matches Godot's closely (`shots/path_20261220_godot_map.jpg` vs `..._web_after_map.jpg`).
- **The body refused what the navmesh allowed.** The headroom test was `sdf(g + 1.25) < 0.1`, but the SDF is the
  distance to *any* rock: a cliff face beside the path read as a ceiling and held pilgrims for a minute or more
  (seed 7 bot: 292 pilgrim-seconds "blocked"). The wall/headroom tests now look for rock itself, and a gentle
  capsule-like push (chest height, ≤ 0.9 m/s) keeps them off rock faces.
- A goal far from walkable ground now gets a route toward the nearest ground around it (Godot's
  `map_get_closest_point`), and a pilgrim left outside the clamped box still finds a way back (Godot left them
  standing).

Result (SwiftShader, phone emulation, game speed 3x): unaided, the web group now behaves like the PC one (same
approach, same spot under the first cairn); with the bot it is stuck less than the Godot bot (whose bot has no
Stairs). Main thread: the navmesh's own work stayed under 8 ms in a quiet run (0 of 1781 frames > 8 ms, 6 > 4 ms);
the 10-16 ms outliers in the busy 4-core runs come and go with CPU contention.

Not ported on purpose: Terrain3D (coarse LOD covers it), Effekseer runtime, ozz-animation runtime, Vulkan/
SDFGI/volumetric fog (phone budget; fog + Hush shading approximate the look).

## QA run (`scripts/qa.mjs`) and the walk view

`node scripts/qa.mjs [section ...]` (PORT = preview port) plays the build like a player: CDP multi-touch on a
Pixel 7 in landscape (plus 640×360, 800×360 and a tablet for the layout) and mouse/keyboard on desktop. Each
check prints PASS/FAIL with numbers; screenshots go to `shots/qa_*.jpg`, results to `shots/qa_results.json`.
Sections: boot (title, Begin, every tutorial lesson by its real gesture, skip), camera (pan, fling, pinch, twist,
tilt, double-tap, ◎, idle return, per-frame jumps / reversals / camera-in-rock over ridges and cliffs, a
recentre flight), tools (all 8 by touch, Echo bookkept through spend/refund so regen can't blur it, undo,
second-finger cancel, path tools walkable on the navmesh, out of Echo), wizards, scenario
(`pilgrims-scenario.mjs`), beacons (first cairn unaided, then to the Crown, endless), dangers, lose, save
(checkpoint → reload → Continue), pause (every tab and setting, remembered after reload), audio (WebAudio graph
and `<audio>` states), layout, perf (`PERF_MIN` minutes at 3× with the journey bot: frame times, heap,
console), desktop. SwiftShader runs ~10-15 fps and each CDP touch event costs a frame or two, so camera numbers
are scaled to a 60 fps frame and taps are sent in one go.

Walk view: drawn from the navmesh's **detail** triangles (Godot's navmesh polygons are the detail triangles),
draped in the worker onto the Surface Nets ground they were baked from, and only the polygons inside the bake box
that a flood fill from the pilgrims reaches (`NavBaker.reachable`). `scripts/navmap.mjs [tag]` writes a
top-down ground-vs-navmesh map and walk-view screenshots (`shots/navmap_before_*`: the coarse polygons floating
over the ground, `navmap_after_*`).

Beacon choice: a candidate counts only if the route to it stays inside the box the navmesh will have once it is
the goal (`NavBaker.reachableInBox`); with none, the best-scoring walkable spot in the same area
(`Run.reachableSite`, no rng draws). Seeds 20261220, 7 and 1234 now light the first cairn unaided.

Known: dragging the camera fast along a sheer cliff can still pull the spring arm in by a couple of metres in one
frame (the hard clamp that keeps the camera out of rock); it never ends inside rock.
