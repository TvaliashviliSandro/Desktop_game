# Hushward: feature backlog (brainstorm, 2026-12-21)

## Build status (updated as items land)
| ID | Status | Where |
|---|---|---|
| infra | DONE: `scripts/features.gd` switches + auto-loading of `scripts/extras/*.gd` | main.gd calls Features.load_extras |
| T1-06 Stairs (key 7) | DONE, navmesh route verified bottom->top | spirit.gd do_stairs |
| T1-07 Flatten (key 8) | DONE, levels within 0.25 m | spirit.gd _brush FLATTEN |
| T1-08 Brush cost preview | DONE ("~N Echo for a full dome/bowl/flat") | spirit.gd _update_cursor |
| T1-01 Walkability view (V) | DONE | extras/walk_view.gd, shaders/walk_view.gdshader |
| T2-01 Echo shrines (+40 Echo) | DONE | extras/shrines.gd |
| T2-08 Wind gusts / T2-09 Lightning (storms) | DONE | dangers.gd |
| T1-02 Click a "?"/marker to jump there | DONE | ui/indicators.gd (switch: click_to_jump) |
| T1-03 Game speed (Tab, -, =) | DONE | extras/game_speed.gd |
| T1-12 Compass | DONE | ui/compass.gd (switch: compass) |
| Settings > Experimental tab | DONE | pause_menu.gd |
| T1-09 Footprints | DONE | extras/footprints.gd |
| T1-10 Pilgrim voices (barks) | DONE | extras/barks.gd |
| T1-11 Rescue the quieted (ghost lanterns, 60 s) | DONE | extras/rescue.gd (+ Pilgrim.restore_next) |
| T1-04 Tutorial (6 lessons, K skips, shown once) | DONE | extras/tutorial.gd |
| U-01 Mouse dock: speed 1x/2x/3x, follow, walk view, camera up/down, undo, menu | DONE (user request) | extras/buttons.gd |
| U-02 Free camera (R/C or PgUp/PgDn fly, stops at ground), click a pilgrim to follow it | DONE (user request) | spirit.gd |
| U-03 Game speed only speeds the game: camera and music real-time, Echo regen x speed² | DONE (user request) | spirit.gd, main.gd |
| U-04 Soundtrack: 8 songs; calm fantasy set + Pale Steps in rotation, arcade songs retired | DONE | scripts/audio.gd, assets/music/, tools/make_music.py |
| T1-05 Save & continue (checkpoint at each lit beacon, terrain edits kept in a per-run SQLite file) | DONE | scripts/save_game.gd, main.gd, world_terrain.gd |


Everything here is **planned, not built yet**. Each idea has an ID so we can say "keep T1-03, drop T3-12".

**How it will be built, so anything can be erased.** Every new feature goes behind a switch in one
file, `scripts/features.gd` (`const ENABLED := {"walk_view": true, ...}`), and shows up in
**Esc → Settings → Experimental** as an on/off row. If something doesn't belong, we turn it off
to try the game without it, then delete its code and its row in this file. Each feature also gets:
a line in `HOW_TO_PLAY.txt`, a `--test-<id>` headless check, and a dated entry in `PLAN.md`.

Effort: **S** ≈ under 1 hour, **M** ≈ 1–3 hours, **L** ≈ half a day or more.
Order of work: all of Tier 1 first (biggest effect on a test session), then Tier 2, then Tier 3.

---

## Tier 1: most impact on the next playtest

| ID | Feature | What it does | Why | How (files) | Effort |
|---|---|---|---|---|---|
| T1-01 | **Walkability view** (key V) | Tints the ground: green = pilgrims can walk it, red = too steep, orange = edge of their reachable area. | The biggest frustration has been guessing why a pilgrim says "?". This shows it directly. | Draw the baked navmesh polygons as a transparent green overlay mesh (NavBaker has them after each bake); slope tint in the terrain shader behind a uniform. `nav_baker.gd`, `mountain.gdshader`, new `walk_view.gd`. | M |
| T1-02 | **Click a "?" to jump to it** | Clicking a stuck marker (or its edge arrow) moves the camera there and frames the problem spot (where the route ends vs. where the beacon is). | Stuck pilgrims are often off-screen or hidden behind rock. | Indicators already know their screen positions; add a click hit-test in `scripts/ui/indicators.gd` → `spirit.focus`. | S |
| T1-03 | **Game speed: 1× / 2× / 3×** (keys 7 8 9 or Tab) | Fast-forward boring stretches of walking. | Long walks on easy ground are dead time. | `Engine.time_scale`; HUD pill. Brushes use real delta so they stay controllable. | S |
| T1-04 | **Guided first leg (tutorial)** | The first beacon is a scripted lesson: a gap to Bridge, a wall to Tunnel, one lantern, one Stop/Go, with arrows on screen. Skippable. | New players don't know where to start. | `tutorial.gd` with steps and triggers; fixed seed and a hand-shaped first leg (edits applied at start). | M |
| T1-05 | **Save & continue** | "Continue" on the title screen resumes your climb: terrain edits, pilgrims, beacons, Echo, Hush level. | A climb can last 30+ minutes; quitting loses it. | Switch `VoxelStreamMemory` to `VoxelStreamSQLite` in `user://`; plus a JSON of game state. `world_terrain.gd`, `main.gd`. | L |
| T1-06 | **Stairs tool** | Drag from bottom to top: carves or builds a walkable staircase with landings, at the steepest angle they can climb. | Raise/Carve need skill to make a climbable slope; stairs are what the player usually wants. | Like Tunnel/Bridge: a path of small boxes stepping 0.5 m up; `do_box` is axis-aligned, so use short `do_path` segments plus flat top shaving. `spirit.gd`. | M |
| T1-07 | **Flatten tool** | Hold on the ground: it levels to the height where you first clicked. | Makes a camp, a landing or a path shelf in one stroke. | Per frame: add matter below the plane, remove above it, inside the radius (`do_sphere` with sdf_strength, two passes). | S |
| T1-08 | **Brush ghost preview** | A translucent dome/bowl shows what Raise/Carve will do before you click, with the estimated Echo cost. | Fewer wasted strokes; it was a request to know costs. | Preview mesh at the cursor; cost = predicted volume × rate. `spirit.gd`. | S |
| T1-09 | **Footprints in snow** | Pilgrims leave footprints that fade over a few minutes (on top of worn trails). | Atmosphere, and shows where they really walked. | Decals pooled per pilgrim, or stamp into the trail map at higher resolution. `trails.gd`. | S |
| T1-10 | **Pilgrim voices (barks)** | Short lines in speech bubbles: "Too steep for my old legs." "Is that a bridge? Bless the mountain." "I hear the Hush..." | Personality; also tells you why a pilgrim hesitates. | Label3D bubble over a pilgrim; line tables by role and situation (stuck, scared, arrival, rescue). `pilgrim.gd`, new `barks.gd`. | S |
| T1-11 | **Rescue the quieted** | When the Hush takes a pilgrim, their lantern floats as a faint ghost light where they fell for 60 s. Raise the ground under it above the Hush and they come back. | Losing a pilgrim is final and feels unfair; a rescue window adds a comeback moment. | `_be_quieted()` spawns a GhostLantern node; check its height against the Hush every second. | M |
| T1-12 | **Compass / minimap** | A small top-centre compass strip: the next beacon, guide lanterns, stuck pilgrims and the Hush gauge direction. | Orientation in an endless range. | `scripts/ui/compass.gd` using the camera yaw. | S |

## Tier 2: depth and variety

| ID | Feature | What it does | Effort |
|---|---|---|---|
| T2-01 | **Echo shrines** | Small glowing stones off the path; when a pilgrim touches one, +40 Echo. A reason to route through risky ground. | S |
| T2-02 | **Landmarks** | Hand-made set pieces placed by the generator: a ruined stone bridge (repair it), a frozen waterfall (tunnel behind it), an old watchtower (a free high camp), a giant statue whose hand is a ledge. | L |
| T2-03 | **Memory fragments** | One collectible per region, near the route. Each unlocks a page of the story in a Journal tab of the pause menu. | M |
| T2-04 | **Mountain goats** | Animals that wander on walkable ground; following them reveals safe paths. Pilgrims follow goats they see. | M |
| T2-05 | **Shade variants** | *Stalker:* slow, waits in the dark and pounces. *Swarm:* many small fast ones that die to any light. *Snuffer:* dims lanterns from 6 m without touching. | M |
| T2-06 | **Hush tendrils** | Columns of Hush that rise from the fog for 20 s in a few spots, cutting paths. Raise a wall around a path to hold them off. | M |
| T2-07 | **Ice slopes** (Silent Crown) | Glassy patches where pilgrims slide downhill unless you carve steps into them. | M |
| T2-08 | **Wind gusts** | In blizzards, gusts push pilgrims toward edges; build a low wall (Raise) on the windward side to shelter them. | S |
| T2-09 | **Lightning** | In storms at high altitude, lightning strikes the highest point near the group: avoid camping on summits. A strike leaves a glowing scar. | S |
| T2-10 | **Night & dawn** | The whole climb is one night: the sky darkens until the Silent Crown, then dawn breaks as you light The Crown (the victory is a sunrise). | M |
| T2-11 | **Tool upgrades** | Each lit beacon offers 1 of 3 boons: bigger brush, cheaper bridges, a stronger Lampbearer, slower Hush, +1 guide lantern... | M |
| T2-12 | **Pilgrim bonds** | Pairs that walk together; if one is lost, the other is shaken (slower, frightened) until the next beacon. | S |
| T2-13 | **Camps & rest** | At night between beacons the group camps if you allow it (key): stamina refills, small fire, a song. | S |
| T2-14 | **Second pilgrim group** | From region 2, a second small group appears on a parallel ridge; bring both to the beacon for a bonus. | L |
| T2-15 | **Earthquakes** | Rare: the ground shakes, a few random edits happen (cracks open, a slope slumps), and the navmesh changes under them. | S |
| T2-16 | **Funnel the Hush** | The Hush flows into carved channels: dig a trench to lead it away from the group's path for a while. | L |
| T2-17 | **Zipline / rope** | A special one-use tool after beacon 3: a rope between two high points that pilgrims slide across. | M |

## Tier 3: polish, presentation and extras

| ID | Feature | What it does | Effort |
|---|---|---|---|
| T3-01 | **Beacon cinematic** | When a beacon lights: a 3 s camera sweep, a light pillar, and the song swelling into a chord. Skippable. | S |
| T3-02 | **Photo mode** (P) | Free camera, hide HUD, depth of field, save a PNG. | S |
| T3-03 | **Dynamic music** | Layers: a drone while walking, percussion when danger is near, a solo voice at beacons; it all fades in the Hush. | M |
| T3-04 | **Footstep and tool sounds** | Snow crunch per step, stone grind for Raise, scrape for Carve, creak for Bridge. | S |
| T3-05 | **3D shade whispers** | Positional whispering from shades so you hear them before you see them. | S |
| T3-06 | **Region colour grading** | Stronger per-region looks: warm ash foothills, pale blue steps, silver-violet crown. | S |
| T3-07 | **God rays from beacons** | Volumetric light shafts when a beacon lights. | S |
| T3-08 | **Snow piles on edits** | Freshly raised ground gets a dusting; carved rock shows darker fresh stone that weathers over a minute. | S |
| T3-09 | **Memorial wall** | The end screen lists every pilgrim by name and role, with how far each got; saved across runs. | S |
| T3-10 | **Seeds & daily climb** | Type a seed on the title screen, or play the "climb of the day" (same world for everyone). | S |
| T3-11 | **Achievements** | "No one left behind", "Bridge builder (10 bridges)", "Shade-crusher", "Dawn at the Crown"... | S |
| T3-12 | **Run statistics** | Echo spent per tool, metres tunnelled, time halted, closest call with the Hush. | S |
| T3-13 | **Key rebinding** | Settings tab to remap every key. | M |
| T3-14 | **Accessibility** | Text size, colour-blind safe markers (shapes, not just colours), reduce flashing, hold-to-toggle options. | S |
| T3-15 | **Performance options** | FPS cap, VSync, render scale slider, shadow quality; show FPS. | S |
| T3-16 | **Linux build** | Publish a Linux zip next to the Windows one. | S |
| T3-17 | **Crash/log helper** | Pause menu shows the log file location and a "Copy diagnostics" button (build, plugins, GPU). | S |

## Technical debt to clear along the way

| ID | Item |
|---|---|
| D-01 | Effekseer/Terrain3D DLLs may not load on some Windows PCs (as ozz didn't). Add fallbacks: GPU-particle versions of the effects, and a voxel-only horizon when Terrain3D is missing. |
| D-02 | Navmesh rebuilds cover one large box; switch to tiles around the group and the beacon for big worlds. |
| D-03 | Old test hooks in `main.gd` (`--test-*`) are growing: move them to `scripts/tests.gd`. |
| D-04 | Remove the unused `_avalanche_cd` variable and the old procedural fallback body once the recorded animation has proven itself. |

## Suggested first build (what I'd do first when we start)

1. T1-01 Walkability view, T1-02 click-to-jump, T1-03 game speed, T1-08 brush preview (all quick, they fix daily frustrations).
2. T1-06 Stairs and T1-07 Flatten (new shaping options).
3. T1-10 barks, T1-11 rescue, T1-09 footprints (personality and stakes).
4. T1-12 compass, T1-04 tutorial, then T1-05 save & continue.
5. Then Tier 2 in the order listed, checking in with you about which ones to keep.
