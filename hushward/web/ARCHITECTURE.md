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
   2-4 workers (`world/terrain.worker.ts`). Future navmesh baking (recast-navigation) and anything that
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
`snap()`. The focus never enters rock; the camera arm stops short of rock (SDF sweep, 0.6 m probe).

### Input (input/Input.ts)
- Touch, Move mode (default on touch): one-finger grab-pan (the ground stays under the finger).
- Touch, tool mode: one finger uses the tool; brushes start after 0.15 s (wall clock); drag tools from press to release.
- Two fingers: pan + pinch zoom + twist turn; three fingers: tilt. A second finger cancels the current stroke
  and refunds it. After a multi-finger gesture nothing happens until all fingers are up.
- Quick tap → `input:tap` (pick a pilgrim: the pilgrim port listens).
- Desktop: left = tool (Move mode: pan), right-drag orbit, middle-drag pan, wheel zoom, WASD/arrows, Q/E,
  Shift/PgUp up, Ctrl/PgDn down (not with Ctrl+Z), 1-8 tools, [ ] brush, F follow, M Move mode, Ctrl+Z undo.

### UI (ui/UI.ts)
`#ui` is a full-screen DOM layer (`pointer-events: none`; children opt in). Safe-area insets via CSS
`env(safe-area-inset-*)` (viewport-fit=cover). Touch targets ≥ 44-48 px. Add HUD components as small classes
that take `game` and subscribe to events; keep DOM writes to changes (not every frame) where possible.

The interface is the Godot HUD (hud.gd, ui/*, pause_menu.gd, extras/buttons.gd, game_speed.gd, tutorial.gd) in
HTML/CSS/SVG. Sizes are Godot design px × `--k` (CSS px per design px = min(h/720, w/1600), set on resize), with
floors for readable text; `#ui.touch` / `#ui.small` switch the phone layout (compact dock, ≥ 48 px tiles,
Stop/Go above the bar, title and menus reflowed). Per frame only transforms/opacity/text change; the edge-marker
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

## What remains to port (file by file)

Godot sources are in `../scripts`, `../shaders`, `../assets`. Suggested order: pilgrims+navmesh → beacons
+ Hush + Echo loop → HUD → audio → dangers/shades/boulders → the rest.

| Godot file | Web target | Notes |
|---|---|---|
| `main.gd` (1186 lines) | `game/Run.ts` System + `game/Regions.ts` | spawn (done: findFlatSite + rng), beacons chain (BEACON_SPACING 85), REGIONS (fog/sky/hush/snow tweens: `renderer.fog`, `mountainUniforms`), STORY lines, Echo income, win/lose, `pilgrim_centroid` → `rig.groupCentroid`, unbury, avalanche, strays, tips, bot. Keep the order of `game.rng` calls identical to stay seed-compatible. |
| `nav_baker.gd` | `nav/NavBaker.ts` + `nav/nav.worker.ts` | **recast-navigation** (npm `recast-navigation`, WASM). Bake tiles in a worker from voxel meshes: the terrain worker can return triangle soup for a box (add a `navmesh` job type reusing surfaceNets on level-0 data), rebake tiles touched by `world.onEdited` (debounced 0.25 s like `_flush_edits`). Never bake on the main thread. Boulders add obstacles (`add_geometry_provider`). |
| `pilgrim.gd` | `actors/Pilgrim.ts`, `actors/Pilgrims.ts` | agents on the navmesh (recast crowd or own path follow), roles, fatigue, fear of dark/edges, following, refusing paths; lantern PointLights (cap count on phone, e.g. 4 nearest), procedural animation (ozz clips not needed: recorded-clip fallback). Physics character → Jolt CharacterVirtual or kinematic on `world.surfaceY`. |
| `beacon.gd` + `shaders/props/beam.gdshader` | `actors/Beacon.ts` | cairn mesh (props/rock_mesh.gd), brazier, singing → light, beam shader. Precompile its materials at start (beacon-lighting hitch). |
| `hush.gd` | `game/Hush.ts` | drives `game.hushLevel` (rate, surge, recede); visuals already exist (`HushSurface`, mountain shader). |
| `shade.gd` + `shaders/props/shade_cloak.gdshader` | `actors/Shade.ts` | navmesh crawlers toward lanterns. |
| `boulders.gd` | `physics/Boulders.ts` | **JoltPhysics.js** (npm `jolt-physics`, WASM): frozen rigid bodies until the ground under them is carved (`world.onEdited`). Terrain collider: heightfield or mesh shapes built from the level-0 chunk meshes near boulders only (in a worker if large). |
| `dangers.gd` | `game/Dangers.ts` | surges, cracked ledges (`on_edit`), storms, avalanche. |
| `guides.gd` | `game/Guides.ts` | lantern tool (`lantern:place` event already emitted), ordered waypoints. |
| `trails.gd` | `game/Trails.ts` | DataTexture 256 m window → `mountainUniforms.trailMap/trailRect` (shader side done). |
| `weather.gd` | `fx/Weather.ts` | snowfall (Points, follows camera), Hush wisps. Phone: fewer particles. |
| `far_lands.gd` | — | replaced by the coarse LOD levels (same generator). Grass/forest scattering, if wanted, in a worker with InstancedMesh. |
| `fx.gd` (Effekseer) | `fx/Fx.ts` | simple three Points/sprite bursts (dig dust, beacon ignition, sparks); `assets/effects` are Effekseer files (not usable directly). |
| `audio.gd` (done) | `audio/Audio.ts` | WebAudio: music playlist `assets/music/05..17*.ogg` (04 victory only; 01-03 retired, not synced), choir voices `assets/audio/voice_*.wav`, sfx (`sfx` event: rumble, grind, bell, wind, quiet), muffling near the Hush (low-pass). Unlock on first touch (mobile autoplay rules). |
| `hud.gd` + `ui/*.gd` | `ui/*` components | status cluster (Echo arc, lanterns, beacons lit, Hush gauge), compass, indicators, tips, tool bar art, how-to cards; `ui_kit.gd` palette. |
| `pause_menu.gd` | `ui/PauseMenu.ts` | settings (quality, volumes, sensitivity → `rig.sensitivity`), restart, how to play. Android back button → pause (Capacitor App plugin). |
| `save_game.gd` | `game/SaveGame.ts` | checkpoint JSON in localStorage/IndexedDB: seed, `rng.stateValue`, beacon index, pilgrims, Echo, difficulty; terrain edits already persist via `world.persistence` (use the same `save` id; `clear()` on game over). |
| `extras/tutorial.gd` | `ui/Tutorial.ts` | touch wording. |
| `extras/barks.gd`, `footprints.gd`, `rescue.gd`, `shrines.gd`, `game_speed.gd` (→ `game.timeScale`), `walk_view.gd` (navmesh overlay), `buttons.gd` (dock) | matching files | `features.gd` on/off switches → a settings map. |
| `extras/touch_controls.gd`, `touch_sticks.gd`, `phone_mode.gd` | done | Input.ts + Quality.ts (no sticks, by request). |
| `shaders/walk_view.gdshader`, `props/rock.gdshader` | materials | port with `onBeforeCompile` like MountainMaterial so they get fog/lights. |
| `version.gd` | `import.meta.env` / package.json version | |

Not ported on purpose: Terrain3D (coarse LOD covers it), Effekseer runtime, ozz-animation runtime, Vulkan/
SDFGI/volumetric fog (phone budget; fog + Hush shading approximate the look).
