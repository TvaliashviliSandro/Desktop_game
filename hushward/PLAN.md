# HUSHWARD: design and build plan

## The pitch
**You are the mountain.** You are not a hero and you cannot touch anyone.

Small, autonomous, lantern-carrying pilgrims are trying to climb an endless, procedurally
generated mountain range toward stone beacons. From the valleys rises **the Hush**: a silent,
light-eating fog. A pilgrim caught in it goes quiet and is lost.

You can only reshape the world: carve tunnels, raise stairs and bridges, cut cliffs, loosen
boulders to roll onto the shades of the Hush, or block a path that leads to a dead end. Every
change costs **Echo**, which you only earn when pilgrims reach a beacon and sing. The pilgrims
have their own minds: they plan their routes over the terrain you shape, get tired, get scared
of the dark and of edges, follow each other, and sometimes refuse your path.

What makes it different from existing games:
- A reverse escort: the player is the terrain, not a character, and never controls the walkers.
  (Closest relatives are Lemmings, From Dust and Populous, but none of them has free 3D
  destructible terrain plus autonomous navmesh pathfinding plus a climbing goal.)
- **Light is the only warmth:** the world is cold blue-grey; the only warm light is the
  pilgrims' lanterns. When they die, the world literally gets darker.
- **Sound is health:** the pilgrims' song (procedural audio) grows with the group. In the Hush,
  sound dies. Silence = danger.
- **Worn paths:** routes pilgrims walk many times become worn trails that are faster to walk,
  so your terrain shaping leaves a history across the endless world.
- Endless: each lit beacon reveals the next, higher and further along the range.

## How each requested repository is used
| Repository | Role | How |
|---|---|---|
| Zylann/godot_voxel | Destructible terrain | Compiled into the engine as a C++ module. VoxelTerrain + VoxelGeneratorGraph + VoxelToolTerrain for digging/raising. |
| Auburn/FastNoiseLite | Endless world | Used inside the voxel graph (ZN_FastNoiseLite) and Godot's FastNoiseLite for beacons, props, weather. |
| jrouwe/JoltPhysics | Characters, boulders, everything physical | Built into Godot 4.7; project set to `physics/3d/physics_engine = Jolt Physics`. |
| recastnavigation/recastnavigation | NPC brain (pathfinding) | Built into Godot's NavigationServer3D. Custom runtime baking: voxels around pilgrims are meshed and baked into navmesh tiles, rebaked after each terrain edit. |
| zeux/meshoptimizer | Faster 3D models | Built into Godot (mesh LOD generation) and used by godot_voxel's Transvoxel mesher (`mesh_optimization_enabled`). |
| TokisanGames/Terrain3D | Far mountains, grass, trees | Built from source as a GDExtension; renders the distant ring of mountains and the foliage instancer beyond the voxel play area. |
| effekseer/EffekseerForGodot4 | Effects and particles | Built from source as a GDExtension; lantern sparks, dig dust, beacon ignition, Hush wisps. Godot GPUParticles fallback. |
| RodZill4/material-maker | Free materials | Procedural rock/snow/moss materials generated with Material Maker (or its node shaders, ported). |
| guillaumeblanc/ozz-animation | Animation | Stretch goal: a small GDExtension wrapping ozz runtime sampling for pilgrim animation. Until then: procedural animation. |
| turanszkjj/WickedEngine | Ray tracing / studio lighting | **Not combinable:** it is a complete separate engine, and a game can only run on one engine. Its lighting ideas are reproduced in Godot (SDFGI, volumetric fog, lantern lights). |

## DONE: Windows build v0.1 (keep refreshing it after big changes)
Ship a downloadable Windows build as a GitHub release on TvaliashviliSandro/desktop_game:
1. Windows template: `scons platform=windows target=template_release use_mingw=yes d3d12=no -j3` in
   /home/user/deps/godot (log /home/user/deps/build_win.log; mingw-w64 posix installed via apt).
2. [DONE 23:27, dll installed, imports only KERNEL32/msvcrt; rebuild: cd /home/user/deps/effekseer4/Dev/Cpp && scons platform=windows arch=x86_64 target=template_release use_mingw=yes] Effekseer for Windows: cross-compile addon with mingw (see tools/effekseer_notes.md), put the .dll where
   addons/effekseer/effekseer.gdextension expects it.
3. export_presets.cfg "Windows Desktop" with custom_template/release = the built .exe, embed_pck=true;
   export with `godot --headless --export-release "Windows Desktop" build/windows/Hushward.exe`.
4. Zip exe + dlls + a short HOW_TO_PLAY.txt; create release `hushward-v0.1` (prerelease, target branch hushward)
   via `gh api repos/TvaliashviliSandro/desktop_game/releases` and upload the zip as an asset.
5. Note the release link at the top of the status log.
6. Also cross-compile Terrain3D for Windows (use_mingw=yes, target=template_release) once it is used in-game.

## Milestones
- [x] M0 Engine: Godot 4.7.2 + godot_voxel built from source; headless + screenshot pipeline (Xvfb + lavapipe) verified
- [x] M1 World: endless voxel mountains from noise, god camera, dig/raise tools
- [x] M2 Pilgrims: navmesh baking from voxels, NavigationAgent3D pilgrims on Jolt CharacterBody3D
- [x] M3 Game loop: the Hush rising, beacons, Echo economy, win/lose, endless progression
- [x] M4 Physics: boulders (Jolt rigid bodies) that fall when undercut; Hush shades
- [x] M5 Visuals: lighting, fog, Material Maker textures, Terrain3D far ring + foliage
- [x] M6 Effects: Effekseer GDExtension built and used
- [x] M7 Animation (ozz-animation GDExtension): procedural pilgrims; ozz-animation stretch
- [x] M8 Audio, UI, menus, Windows build, clips (Linux export: not packaged yet)
- [ ] M9 Polish: onboarding hints (done 06:40), real-Windows test (needs the user), settings menu (done 07:40),
      Linux package, more pilgrim behaviours, more beacon variety (first pass done 08:10)

## Status log
(newest first; each hourly check-in appends here)

### 2026-12-22 ~23:00 UTC: web game LIVE on GitHub Pages; overnight QA
- Repo is public now; Pages via .github/workflows/pages.yml (env github-pages allows branch hushward).
  LIVE: https://tvaliashvilisandro.github.io/Desktop_game/ (boots clean in phone emulation, no console errors).
  Host allowed in this environment for testing.
- User: "horrible walkpath" (screenshot: holes in the navmesh on gentle ground, walk view drawn as floating sheets,
  wizards scattered). QA agent (worktree /home/user/wt/qa, branch web-qa -> pushes to hushward) fixes that first,
  then the full QA list in its brief. User away overnight: "you have the whole night to improve".

### 2026-12-22 ~19:30 UTC: phone redesign + pathfinding fix (web)
- User: web version "not made for the phone", camera horrible, pathfinding worse than PC.
- Phone UX (2f0e587): filtered/locked touch gestures, flat-plane pan with momentum, recenter (double-tap/◎/idle),
  brush 70 px above finger, two-tap Bridge/Tunnel/Stairs with ✓/✕, PhoneHud (one tool button + fan, ⋯ sheet),
  UI ~10% of screen. Pathfinding (6234583): Godot-style nav box (no detours through cached tiles), rock-only
  headroom/wall checks; unaided stuck time now matches Godot per seed. APK rebuilt; waiting for the user's test.
- Open: ui-test "Continue restores the run" fails (also before the redesign; journey-test Continue passed) - check.

### 2026-12-22 ~15:00 UTC: WEB VERSION PLAYABLE (all parts merged + integration pass)
- A (pilgrims/nav), B (rules), C (UI/audio/meta) merged into hushward; integration 14c9462..071944d: reachable
  beacons, lantern removal at low Echo, smaller build, shader precompile, unbury fix. Journey bot
  (web/scripts/journey-test.mjs), 3 seeds: 4/2/3 beacons, 0 lost, 0 errors, Continue OK. Worst frames <=33 ms
  except one 47-119 ms frame building the first cairn (normally behind the title). Not yet on a real phone.
- Next: the user's phone test of the web APK (android-web-build). Open: first-cairn build split across frames.

### 2026-12-22 ~11:00 UTC: web foundation done, phase 2 running
- Foundation (web/): terrain matches Godot per seed, worker meshing, LOD streaming, editing/undo/IndexedDB,
  camera, touch Move mode; phone sim worst frame 8.4 ms. CI: .github/workflows/android-web.yml -> branch
  android-web-build (Hushward.apk, ~44 MB) on every push touching hushward/web/**.
- Phase 2: three agents in worktrees /home/user/wt/{pilgrims,systems,ui} on branches web-pilgrims / web-systems /
  web-ui, per web/CONTRACT.md. Coordinator merges them into hushward, then fixes integration and tests.
- User to-do: delete remote branch ci-pipeline-test (proxy refused deletion here).

### 2026-12-22 ~09:40 UTC: WEB VERSION decided (user)
- User: OpenGL build looks great but lags at start and at each beacon (strong phone). Sticks useless (hidden);
  Move + pinch + one-finger drag is liked. User asked: build the game on WEB in this branch, and use GitHub
  Actions to produce an APK.
- Plan: hushward/web/ (Vite + TS + three.js, FastNoiseLite JS, surface-nets voxel terrain in workers,
  recast-navigation JS, jolt-physics JS, meshoptimizer JS). Phase 1 running: foundation agent (engine/terrain/
  camera/touch, web/ARCHITECTURE.md) + packaging agent (Capacitor in web/android, .github/workflows/android-web.yml
  -> branch android-web-build). Phase 2 after foundation: parallel ports of pilgrims+nav, gameplay systems, UI+audio.

### 2026-12-22: user tested the phone build: "terrible" (camera, glitching graphics)
- Fixes: phones now use the OpenGL (gl_compatibility) renderer instead of Vulkan Mobile (glitches); Move mode
  (spirit.nav_mode, default on phones: drags only move the camera); two analog sticks + Move button
  (extras/touch_sticks.gd); dock folded on phones. Songs 09-11, 14-17 reworked to sound distinct (12, 13 kept).
- User said: if it doesn't get good, rewrite as a web game. Wait for their verdict on this build first.

### 2026-12-22 ~00:20 UTC: hourly check-in: phone CPU budget
- --mobile --fps-report (headless, bot playing): whole main-thread frame 3.6 ms here. A mid-range phone CPU is
  roughly 3-5x slower -> ~11-18 ms, inside the 33 ms budget at 30 fps. (Performance TIME_PROCESS read 14.5 ms,
  which can't be per-frame here; don't trust that monitor in fixed-fps headless runs.) GPU cost unknown until
  the user's phone test.
- Waiting for the user's phone feedback; keep check-ins short until then (user mentioned usage is high).

### 2026-12-22 ~00:10 UTC: hourly check-in (phone): Play bundle pipeline
- tools/build_aab.sh: Gradle build (android/ from android_source.zip, gitignored) -> build/android/Hushward.aab
  (80 MB, arm64, voxel engine inside). Signed with the DEBUG key unless HUSHWARD_KEYSTORE/_KEY_ALIAS/_KEY_PASS
  are set: Google Play needs the user's own upload key (they must create and back it up; ask them).
- Retired songs 01-03 excluded from exports: APK 81 -> 72 MB. PRIVACY.md drafted (no data collected).
- Next: performance on a real phone (user test), then Tier 2 / phone polish.

### 2026-12-21 ~23:15 UTC: hourly check-in (phone)
- App icon (tools/make_icon.py -> assets/icon/, adaptive layers in the Android preset); verified inside the APK.
- Android back button toggles the pause menu (quit_on_go_back=false); app to background -> auto-pause.
- APK re-released. Still to do for M-5: release keystore (the user must own and back it up), .aab (needs
  gradle_build with android_source.zip), privacy policy page. Waiting on the user's phone test.

### 2026-12-21 ~22:50 UTC: first Android APK
- Debug APK (80 MB, arm64, Vulkan, landscape) on branch android-build: tools/release_android.sh. SDK/NDK/templates in
  /home/user/deps (see the script header to rebuild after a container reset). Effekseer + Terrain3D built for arm64
  (gitignored addons/*/bin); ozz uses recorded clips. Not yet run on a real phone: waiting for the user's test.
- Next (M-5): app icon, release signing, .aab; then tune from the user's phone feedback.

### 2026-12-21 ~22:40 UTC: hourly check-in, phone part 2
- M-3 done: tool bar tappable (it had mouse_filter IGNORE: tools were keys-only), brush -/+, foldable dock,
  finger wording (Hud.touch_words). Tested: tap Raise tile -> tool 1, + -> radius 3.0, no dig under the bar.
- Waiting on the Android APK subagent (M-4). Windows release of these UI changes: with the next build.

### 2026-12-21 ~22:00 UTC: PHONE VERSION IS TOP PRIORITY (user, tonight)
- Released: 9 tavern-mystic songs (09-17), rotation 05-17, full MP3s in media/music/.
- Phone part 1 committed: extras/touch_controls.gd, extras/phone_mode.gd (--mobile), touch tutorial, no key hints.
- Android APK build (M-4) is being done by a subagent: SDK in /home/user/deps/android-sdk, templates from
  /home/user/deps/godot, preset in export_presets.cfg, tools/release_android.sh -> branch android-build.
- Hourly check-ins: continue MOBILE.md in order (M-3 dock collapse/phone layout, M-4 APK, M-5 Play bundle) before
  anything else.

### 2026-12-21 ~21:10 UTC: MOBILE direction
- User may publish on mobile only. MOBILE.md has the plan and an ordered checklist M-1..M-6. After the music batch,
  hourly check-ins work through MOBILE.md (before the Tier 2 backlog). Android SDK needs dl.google.com (requested).

### 2026-12-21 ~21:00 UTC: user asked for 9 more songs (away until tomorrow)
- Favourite is #8 "Embers Under Snow" (taverny + mystical); 5-7 also liked. Music agent is composing tracks 09-17
  in that style; rotation becomes 05-17 (02 out, 04 victory only). Previews 1-8 deleted; full songs go in
  media/music/*.mp3 for listening. When it reports: check, commit, release, then go on with Tier 2 backlog.

### 2026-12-21 ~20:45 UTC: calm fantasy music + save & continue, released
- User: Shift/Ctrl fly keys (done earlier, released). Loved the music; wants fantasy and calm, not "Mario Kart".
  Music agent: 4 calm fantasy songs (05-08); rotation = 02 + 05-08; 01/03 retired; 04 victory only; -3 dB.
- T1-05 save & continue: scripts/save_game.gd, checkpoint written when the next beacon wakes; terrain edits kept in
  user://hushward_world_<time>.sqlite (VoxelStreamSQLite). Title "Continue" button / L. Erased on game over.
  Verified: checkpoint written (seed 1, beacon 2, 7 pilgrims); --continue restored them, progress 76 m (8 m before
  edits were kept). Engine prints "most reachable polygons" when a route is unreachable: harmless engine noise.
- Next: Tier 2 items (BACKLOG.md), user playtest feedback.

### 2026-12-21 ~19:25 UTC: user requests (dock, music, camera, speed) + tutorial, released
- extras/tutorial.gd (T1-04), extras/buttons.gd (left mouse dock), spirit.gd free camera (R/C, PgUp/PgDn,
  stops at ground) + click a pilgrim to follow; camera real-time at 2x/3x; Echo regen x time_scale.
- Soundtrack (music subagent): tools/make_music.py -> assets/music/*.ogg (4 songs, 3:24-3:48), audio.gd playlist,
  Music slider in Settings. Music confirmed inside exported exe. Nobody has listened yet: ask the user.
- Bot sims seeds 1/2/3: 0 errors. Windows build pushed (windows-build cc978fe).
- Next: T1-05 save & continue, Tier 2 items, user feedback on music.

### 2026-12-21 ~18:30 UTC: backlog build, batch 1 (3 subagents + main)
Built and integrated: features.gd + scripts/extras/ auto-loader; T1-01 walk view, T1-02 click to
jump, T1-03 game speed, T1-06 Stairs (7), T1-07 Flatten (8), T1-08 brush cost preview, T1-09
footprints, T1-10 barks, T1-11 rescue, T1-12 compass, T2-01 shrines, T2-08 gusts, T2-09 lightning,
Settings > Experimental tab. Integration: 2 seeds x 20000 frames with bot: 6 extras load, 0 errors,
exit 0. Status table at the top of BACKLOG.md. Next: T1-04 tutorial, T1-05 save & continue, Tier 2.

### 2026-12-21 ~17:30 UTC: BACKLOG.md written (brainstorm only)
User asked for a brainstorm first and NO building yet ("when the % resets, create a game I can
test"). hushward/BACKLOG.md lists 12 Tier-1, 17 Tier-2, 17 Tier-3 ideas + tech debt, each with an
ID, effort and how. UPDATE 17:40: the user said GO (build it now). Build status table is at the top of
BACKLOG.md; check-ins continue with unbuilt items there (T1-04 tutorial, T1-05 save next). When they say go: start with "Suggested first build" in
BACKLOG.md, every feature behind scripts/features.gd + Settings > Experimental toggle.

### 2026-12-21 ~15:40 UTC: user feedback
- Avalanches no longer come from edits: Dangers._update_avalanches, every 60-100 s (difficulty
  scaled) from region 1 up, 4 s warning, boulders 14-22 m uphill of the group. --test-avalanche.
- STOP/GO: Space (once started) or the HUD button toggles main.halted; pilgrims stand still, no stuck
  timers; Hush keeps rising. hud.set_halted, tip "halt". --test-halt.
- False "?" on climbable hills: navmesh agent_radius 0.35->0.25, max_slope 48->56, max_climb
  0.7->0.85, region_min_size 4->1; pilgrim floor_max_angle 50->58. Unaided runs (4 seeds, no bot,
  6000 frames): beacons lit 0/0/0/0 -> 0/1/0/1, progress 16/31/14/28 m -> 19/97/18/38 m.
- 16:02 check-in: Ctrl+Z undoes the last Bridge/Tunnel (VoxelTool.copy snapshot before, paste on
  undo, Echo refunded; stack of 5). --test-undo.
- 17:02 check-in: undo covers brush strokes too: 8 m tiles are snapshotted the first time a stroke
  touches them (spirit._save_tiles); release = one undo record; stack of 8.

### 2026-12-21 ~14:40 UTC: Expansion 2 "more dangers" (user's choice)
scripts/dangers.gd (Dangers, child of main; --nodangers disables; --test-dangers):
- Hush surges (after beacon 1): every 80-120 s (shrinking per beacon) a 7 s warning, then
  Hush.surge(6 + 1.5*lit m over 7 s), then it recedes 60% of that.
- Blizzards (region >= 1): every 100-160 s, 30-45 s long; fog x4.5, sideways fast snow, wind pitch;
  pilgrims x0.7 speed (Pilgrim reads dangers.speed_factor), Echo regen x0.5.
- Cracked ledges (from the 2nd beacon on, 1-3 per leg along the navmesh route, placed 3 s after the
  beacon): crack decal + dust; collapse when pilgrim-seconds on it exceed 5 (warning at 2):
  digs a 3.2 m pit. The Raise brush within radius+2 m shores it up.
- HUD tip titles for surge/storm/ledge. Bot seeds 1/3: lit 2/2 (seed 1 only 1 alive: harder).
- 15:02 check-in: Difficulty setting (pause menu > Settings: Gentle / Normal / Harsh, saved).
  main.diff(g, n, h) scales Hush rate, surge height, ledge crack time, storm slowdown, Echo regen.

### 2026-12-21 ~12:40 UTC: Expansion 1 (user: "works great!! now expand on it")
- Journey with an end: REGIONS (main.gd) change every 3 beacons: region card (hud.region_card), fog
  colour/density, sky horizon, Hush tint, snow amount. STORY: one line per beacon lit.
  Beacon 9 (CROWN_INDEX 8) is Beacon.Kind.CROWN (1.6x scale): lighting it -> _win(): victory card
  (hud.show_game_over(true)), Hush paused; C = continue_endless(), R = restart. --test-win.
- Pilgrim roles (Pilgrim.Role): Lampbearer (15 m light; shades within 6 m back off), Scout (+25%
  speed, brave), Elder (slower, +15 Echo at beacons), Child (smaller, scared, calms others within
  8 m). Name · role Label3D fades in when the camera is within ~25 m.
- Avalanches (region >= 1): editing has a 12-28% chance (25 s cooldown) to drop 3-5 rolling
  boulders ~10 m uphill (Boulders.avalanche). --test-avalanche.
- Bot regression seeds 1/3: lit 2/2, exit 0.
- 13:02 check-in: region card verified (shots/v24_region.png). Name/role labels now show only for
  the pilgrim under the cursor (main.hovered_pilgrim) - they cluttered when the group bunched up.
  Waiting for the user to choose the next expansion (more dangers vs more tools/powers).
- 14:02 check-in: each region shifts the pilgrims' chord to its own key (audio.set_region) and
  raises the wind. Still waiting on the expansion choice.

### 2026-12-21 ~10:30 UTC: second playtest feedback
User: game works; Raise/Carve make pointy shapes (played almost only with Bridge/Tunnel); Echo drained
with nothing happening (Raise on the lower side of a slope); no idea what Bridge/Tunnel cost while
dragging; Raise/Smooth buried pilgrims (bouncing in the dirt); wants guide lanterns to steer the
route; pilgrims ("wizards") didn't look good. Fixes:
- Brushes: do_sphere with sdf_strength 3*dt toward a dome (Raise, centre 0.3 r below surface) or
  bowl (Carve, 0.3 r above): round, never conical (grow_sphere's linear falloff made cones).
- Pay by change: solid-voxel count on a 7^3 grid before/after each stroke; cost = changed m^3 x
  rate (Carve 0.3, Raise 0.35, Smooth 0.2 Echo/m^3). Nothing moved = free.
- Bridge/Tunnel: live "N m · N Echo" Label3D at the cursor while dragging (red if unaffordable).
- main.unbury(): after any edit, pilgrims whose feet are inside matter (voxel SDF) are lifted to the
  first open voxel above.
- NEW tool 6 Lantern (scripts/guides.gd): 5 Echo, max 8; pilgrims walk through them in order
  (Pilgrim.set_target(pos, beacon=false)), each goes out when the group reaches it (3.5 m),
  click one to remove (60% refund). Route preview: amber ember dots along the navmesh path from the
  group through the lanterns to the beacon (stops where they would get stuck). --test-guide.
- Pilgrim lantern glow toned down (glass 2.2, light 1.6, offset in front of the hood).
- 10:30: user: "wizards are same-looking blobs". Cause: all robes were the same dark grey. Now
  Pilgrim.LOOKS gives each pilgrim its own robe/hood/trim colours and height (0.72-0.9 scale);
  rig rim 0.4 so silhouettes read. main.gd warns (log + HUD) if ozz_godot didn't load.
- 11:30: ROOT CAUSE of "same blobs": on the user's Windows PC the ozz_godot DLL does not load (Smart
  App Control blocked unsigned DLLs; even after turning it off the pilgrims were still the fallback
  cones). Fix that does not depend on the DLL: tools/bake_pilgrim_anim.gd records the ozz skeleton +
  walk/idle/sing clips into addons/ozz_godot/baked_pilgrim_anim.bin; BakedPilgrimAnimator (GDScript,
  same API) plays/blends them when the extension is missing. Export include_filter has *.bin.
  Bottom-right status line shows build stamp + plugin status ("animation recorded" = fallback).
  Also: cursor decal no longer has a white emission texture (it lit the whole box as a big blob);
  snowflakes 7 cm with proximity/distance fade (were big white balls near the lens).
  RE-BAKE the .bin whenever the C++ clips change.
- OPEN (12:02): waiting for the user's bottom-right status line. If "effects MISSING" or
  "far terrain MISSING" too, the Windows DLLs fail to load in general on their PC: ask for
  %APPDATA%\Godot\app_userdata\Hushward\logs\godot.log (it has the LoadLibrary error) and fix the
  build (e.g. MSVC-compatible runtime, -static, or a different godot-cpp), rather than guessing.
- Weather (scripts/weather.gd): CPU-particle snowfall around the camera + mist wisps on the Hush
  (GPUParticles did not draw under lavapipe; CPU particles are reliable everywhere).

### 2026-12-21 ~09:00 UTC: refinement pass after the user's first real playtest (Windows)
User feedback: world stops loading after beacon 3, camera janky, models terrible, tools not smooth,
terrain sharp/faceted, HUD and how-to-play have no visuals. All true. Fixes:
- STREAMING BUG: the VoxelViewer was a child of the Spirit node, which never moves (only its camera
  did), so terrain only loaded within 224 m of the origin. Viewer now follows the camera focus
  (verified: terrain meshed + collision 600 m north, --test-far).
- Camera rewritten (scripts/spirit.gd): pivot/tilt/SpringArm3D rig, eased yaw/pitch/zoom/focus,
  middle-drag pan, focus height glides; no ground-snapping jumps.
- Tools: Carve/Raise/Smooth are continuous soft brushes (VoxelTool.grow_sphere, Echo per second),
  sdf_scale 0.5; NO auto-smooth (it filled carved holes next to cliffs: measured with --test-brush
  PROFILE). Bridge = flat-topped deck, Tunnel = smooth corridor with flatter floor. Decal ring cursor
  and a glowing ribbon preview for Bridge/Tunnel.
- Terrain: meshoptimizer simplification off (caused facets); terraced generator (lerp with stepify
  7 m), smaller crag noise; shader with world-space relief bump on the real normal, curvature
  shading, snow glitter. Hush sheet 4 km and edge-faded (no horizon line).
- Subagents: pilgrim model v2 (addons/ozz_godot/pilgrim_rig.gd, 6k tris, robe/mantle/hood/sash/
  satchel/beads/crook staff/swinging lantern; the game light rides the rig lantern), props v2
  (scripts/props/: RockMesh rocks, cairn+brazier beacons, soft beam shader, hooded shade), HUD v2
  (scripts/ui/: status cluster with Echo arc, lantern icons, Hush gauge; icon tool bar; beacon and
  stuck-pilgrim edge markers; tip cards; illustrated title/how-to-play; tabbed pause menu; game-over
  card; scripts/ui/preview.gd renders UI quickly with fake data).
- Night sky shader (shaders/sky.gdshader): stars, moon + halo at the light direction, veil band,
  horizon glow.

**WINDOWS DOWNLOAD (v0.1):** https://github.com/TvaliashviliSandro/Desktop_game/blob/windows-build/Hushward-windows.zip
(GitHub releases are not permitted for this session; builds go on the `windows-build` branch.
To update: rebuild zip per TOP PRIORITY steps 3-4, commit it on windows-build, push.)
Untested on real Windows (Wine crashes in this container). Terrain3D Windows dll: built with
`scons platform=windows target=template_release arch=x86_64 use_mingw=yes -j4` in /home/user/deps/terrain3d.

### 2026-12-21 03:40 UTC check-in
- Stutter fix: navmesh rebakes cost 17-51 ms on the main thread (copy + mesh). Patched godot_voxel
  (tools/voxel_build_mesh_faces.patch: VoxelMesher.build_mesh_faces -> triangle positions, no GPU mesh),
  meshing now on WorkerThreadPool: main thread 1-3 ms per rebake. Editor + Windows template rebuilt.
  bootstrap.sh applies the patch.
- End screen: metres climbed, beacons lit, pilgrims lost; best run saved to user://hushward_best.cfg.
- Fixed: worker-thread bake result arriving after a restart (weakref guard).
- FIXED (04:40 check-in): crash on quit. Named backtrace (editor rebuilt with debug_symbols=yes):
  WorkerThreadPool::finish freeing never-collected tasks whose GDScript lambdas outlived their script.
  Rule: every WorkerThreadPool.add_task must be collected with wait_for_task_completion (NavBaker does
  it in _finish_bake). Short run, 12000-frame bot run and restart all exit 0 now.
- README.md (repo root, hushward branch): pitch, download, controls, repo-by-repo table.

### 2026-12-21 05:40 UTC check-in
- Behaviour: the group waits for stragglers (pilgrims >24 m ahead of the furthest walking one stop
  until the gap is <12 m; stuck pilgrims don't count). Singing together lowers fear (up to 50%).
- Ramp: shade interval shrinks 15% per beacon (floor 40%), max shades = 2 + beacons lit (cap 5).
- Bot 4 seeds: lit 3/1/1/1, 6-8 alive, all runs exit 0.

### 2026-12-21 06:40 UTC check-in
- One-time contextual hints (hud.tip): stuck -> Tunnel/Bridge, "!" -> Raise, first shade -> Carve under
  it, out of Echo, first beacon lit. shots/v12_hint.png. Milestone checklist updated.
- 07:40: Settings in the pause menu: fullscreen (also F11), volume, camera sensitivity, graphics;
  saved to user://hushward_settings.cfg and applied at start.
- 08:10: Beacon variety: every 3rd beacon is special: Deep Bell (pale blue, Hush recedes 10 m) or
  Gathering Fire (gold, 2 new pilgrims appear and join). Tested with --test-gather (6 -> 8 alive).
- Tip for renders: use `--fixed-fps 30` with xvfb so timers follow game time (lavapipe runs ~3 fps).
- NEXT: richer pilgrim behaviours (leader/follower, carrying the weak, singing to keep fear down),
  difficulty ramp across beacons, a 30-60 s trailer clip (movie mode) for the repo README.

### 2026-12-21 02:40 UTC check-in
- Hush shades (scripts/shade.gd): after beacon 1, every 30-40 s (max 3) a shade appears on the lowest
  walkable ground 18-40 m from the group and hunts the nearest lantern along the navmesh (1.25 m/s).
  Contact drains a lantern in ~3 s. Killed by rolling boulders, repelled by lit beacons (18 m), and the
  player can throw one off by Carving/Raising under it (+15 Echo). Bot defends too.
- Bot, 4 seeds, 30000 frames: lit 3/1/2/1, 5-7 alive. shots/v10_shade.png.
- HOW_TO_PLAY needs a line about shades (done in this commit).

### 2026-12-21 01:40 UTC check-in
- Pause menu on Esc (controls help, Graphics High/Low, Restart, Quit); Esc no longer quits instantly.
- Readability: cool shadowless fill light + ambient 1.3 so shadowed slopes are not pure black.
- Tunnel tool checked rendered (--test-tunnel): shots/v7_tunnel.png.
- Worn trails done (scripts/trails.gd): feet wear a 512 px / 256 m trail map following the group;
  shader draws it brown; pilgrims walk up to 35% faster on worn ground. shots/v8_trails.png.
- 02:15: a subagent is building ozz-animation as a GDExtension (addons/ozz_godot: OzzPilgrimAnimator with
  ozz-built walk/idle/sing + blending, OzzPilgrimRig skinned robe mesh; Linux + Windows). Notes will be in
  tools/ozz_notes.md. When done: swap Pilgrim's procedural body for OzzPilgrimRig (keep fallback),
  bin/ is gitignored, add the Windows dll to the release, commit.
- 02:35: DONE. ozz-animation (guillaumeblanc) is the pilgrims' animation runtime: addons/ozz_godot
  (C++ GDExtension, 18-joint rig + walk/idle/sing built with ozz offline builders, ozz Sampling/Blending/
  LocalToModel jobs drive a Skeleton3D + skinned robe). Pilgrim uses it when present (dark robes,
  lantern held out), else the old procedural body. shots/v9_ozz_5.2.png. All 10 requested repos are now
  in use except WickedEngine (separate engine, not combinable).
- NEXT after that: richer pilgrim behaviours (leader/follower, helping each other), Hush shades.

### 2026-12-21 02:00 UTC
- M8 audio: tools/make_audio.py synthesises everything (8 pilgrim voices on a D minor pentatonic chord,
  wind, bell, rumble, grind, quiet). scripts/audio.gd: a voice per living pilgrim, Song bus low-passed
  as the Hush nears and silenced inside it; SFX for tools, beacons and losses.
- Verified with Godot movie mode (`--write-movie x.avi --fixed-fps 30`): audio track analysed (song
  swells in at 3-5 s, root D3). First gameplay clip: media/hushward_clip_v01.mp4.

### 2026-12-21 01:30 UTC (check-in fired 00:40; earlier entries' clock labels ran ahead)
- Seed 2 never started: the camp collision ring sampled around the world origin (bug), and some spots
  never report is_area_meshed. Fixed + fallback after 5 s.
- First beacon is now an introduction (55 m, ~8 m uphill, level ground); spacing grows to 100 m.
- Stuck rule: at the end of the best route with the beacon unreachable = stuck (no jostle resets).
- NEW TOOL 5 "Tunnel": drag A->B carves a walkable corridor (max ~28 deg). Bot picks tunnel vs bridge by
  sampling rock along the line and swings direction when an action did not help.
- Bot results, 30000 frames (8.3 min game time), beacons lit per seed 1-4: 2, 1, 3, 1 (before: 2, 0, 0, 1).
- NEXT: M8 audio (procedural pilgrim song that grows with the group, silence in the Hush), pause menu,
  rendered check of the Tunnel tool, then ozz-animation stretch.

### 2026-12-21 01:00 UTC
- Test bot (`--bot`): plays with the real Bridge tool when all pilgrims are stuck. First full runs:
  lit 2 beacons (seed default). Found and fixed: pilgrims trapped inside rock (SDF check replaces an
  inverted ray test), free-fall failsafe (2.5 s -> back to last safe ground), navmesh baker waiting
  forever on unloaded areas, pilgrims walking into the Hush along deep routes (now refuse with "!").
- Rebalanced: Echo regen 0.9/s, bridge 0.9 Echo/m, Hush starts at 0.045 m/s.
- Bot is crude (straight 24 m bridges only). NEXT: smarter bot (stairs via Raise, tunnels via Carve,
  pick the cheapest), multi-seed stats (`for s in 1 2 3 4; do tools/sim.sh 50000 --autostart --bot --seed=$s`),
  then tune. Multi-seed results after rebalance (50000 frames): seed1 6 alive/0 lit (stalled, 14 bridges),
  seed2 sim TIMED OUT at 900 s (investigate: very slow world or hang), seed3 0 lit after 178 actions
  (Echo drained by useless bridges), seed4 2 lit. Early game is uneven across worlds: consider placing the
  first beacon so it is reachable or needs one small fix, and make the bot verify a bridge helped.

### 2026-12-21 00:25 UTC
- Material Maker: ran its CLI exporter (`--export-material`, needs `--import` of the MM project once) on
  examples/rock.ptex -> assets/textures/mm_rock_albedo.png, used as luminance detail in the rock shader.
- Grass cards got a procedural blade texture. Boulders kept 45 m from camp, 20 m from beacons; their
  navmesh footprint now covers the whole rock (pilgrims used to jam against them).
- Pilgrims now step up rock lips the navmesh allows (test_move-based step), fixing a real "stuck" bug.
- Sim test: `tools/sim.sh 5000 --autostart --trace --checkat=4900` prints per-pilgrim reachability.

### 2026-12-21 00:00 UTC
- M5 (part): FarLands (scripts/far_lands.gd) = Terrain3D 2 km horizon sampled from the voxel generator,
  sunk 70 m under the play area (else it pokes through), pines on far slopes, grass on near meadows,
  rebuilt around each new beacon. Softer snow drifts. shots/v4_far.png. Windows zip refreshed.

### 2026-12-20 23:40 UTC
- Windows template (35 min), Effekseer + Terrain3D Windows DLLs cross-compiled; exported and published v0.1.

### 2026-12-20 22:35 UTC (session start)
- M0 done: Godot 4.7.2 + godot_voxel built from source (29 min). Xvfb+lavapipe screenshots work (~3 fps);
  `tools/sim.sh` runs fast deterministic headless sims (~1000 fps).
- M1/M2 core done: voxel mountains, tools, runtime navmesh baking, pilgrims walk 85 m and light beacon 1.
  Fixed: spawn on pinnacle, falling through unloaded collision, RVO jitter, path_height_offset.
- In progress (subagents): Terrain3D GDExtension build, EffekseerForGodot4 build.
- 22:50: dramatic cubed-ridge terrain + brighter moon done (shots/v2.png).
- 22:50 check-in: M4 boulders done (Jolt rigid bodies, loosen when undercut, crush pilgrims, baked into navmesh). Verified with --test-boulder.
- 23:05: M6 Effekseer built by subagent (Linux .so, MIT/CC0 sample effects); wired into beacon lighting, carving and lost pilgrims (scripts/fx.gd). shots/v3_beacon.png.
- 23:20: Terrain3D built by subagent (Linux debug+release .so, 17 MB addon), renders on lavapipe after a
  shader clamp patch (tools/terrain3d_lavapipe_clamp.patch; apply before rebuilding). API notes in
  tools/terrain3d_notes.md. NOT yet used in game: next step is a far-mountain ring + grass/trees beyond the voxel area.
- Next: Material Maker rock textures,
  patch voxel mesher to give navmesh raw arrays (avoid GPU readback), boulders (M4), balance.

## How to resume (for the hourly check-in)
1. `cat /home/user/hushward/PLAN.md` and read the status log.
2. If `/home/user/deps/godot/bin/godot.linuxbsd.editor.x86_64` is missing, the container was reset:
   re-run `/home/user/hushward/tools/bootstrap.sh` (clones and rebuilds engine; about 1 hour).
   If `/home/user/hushward` is missing: `git clone -b hushward https://github.com/TvaliashviliSandro/desktop_game /home/user/desktop_game`
   then `ln -s /home/user/desktop_game/hushward /home/user/hushward`.
3. Pick the next unchecked milestone, work on it, verify with `tools/shot.sh`, update the log.
4. Back up (see Backups).

## Backups
Source lives in the user's repo TvaliashviliSandro/desktop_game, branch `hushward`, folder `hushward/`.
Every check-in ends with a commit and `git -C /home/user/desktop_game -c push.negotiate=true push`.
Never push to `master`. Plugin binaries (addons/*/bin) are not committed; rebuild per tools/*_notes.md.

### 2026-12-23 ~01:30 UTC: overnight QA pass done
- Full player-style QA (`web/scripts/qa.mjs`, real touch and mouse): 146/147 checks pass. Before → after per section is in the QA commit messages and `web/shots/qa_results.json`.
- Walk view: draws the detail triangles draped on the real ground (100% within 0.6 m of the terrain), and only the ground pilgrims can reach. First cairn reachable on seeds 20261220, 7 and 1234.
- Fixed:
  - Continue now restores the run (the checkpoint was written too early).
  - Settings tab tappable on phones.
  - Camera never flies through rock on recentre or jump.
  - Flings keep their speed; taps are timed from the events.
  - Pinch at a low tilt stays put.
  - Edge markers and the beacon tag no longer cover buttons.
  - Title fits on short screens; no text under 11 px.
  - The shader warning on start is gone.
- New: KayKit CC0 rigged wizards with 13 animation clips and a prop per role.
- Known:
  - Camera can snap in about 2 m when dragged fast along sheer cliffs.
  - One 71 ms frame around a beacon (with the walk view on).
  - Safe areas and sound still need a real phone.

### 2026-12-26 09:20 Tbilisi: work resumed after the pause
- Three improvement agents relaunched (phone play, smoothness/animation, looks/camera).
- Journey bot on new seeds 424242 and 9001:
  - 9001: one pilgrim stuck alone for 2+ min.
  - 424242: 2 of 6 lost, 83 s stuck.
  - Worst frames 80-97 ms.
- Findings passed to the play and perf agents.
- 2026-12-26 play (phone feel): long Stairs no longer break halfway (wider, max 45 deg, landing; 9182 beacon 2 lit with one flight); stragglers scramble back over 2-4 m ledges (9001: 6/6 at beacon 3 vs 5 left 144 m behind); stuck tip says which tool, where, how; preview shows where a too-steep flight ends; stairs shore up cracked ledges.
- 2026-12-26 perf (smoothness/animation): journey 424242/9001 (5 min, phone, unthrottled) worst frame 79.7/96.9 ms → 31.8/24.7 ms, 0 over 50 (was 4/1). Fixed: rock texture <img> decoded in texImage2D on first draw (60-120 ms, also mid-game at the first boulder/cairn) → off-thread ImageBitmap uploaded behind the loading screen, program link checks forced there too; beacon choice spread ≤2 ms/step (was 96 ms in one frame at 4x throttle); cairn meshes merged a rock per job step; new pilgrim no longer CPU-skins its mesh on first draw (62→12 ms); trail map uploads changed rows / shifts in place. Wizards: planted foot slid 52-65 % of travel at 2.5-3.5 m/s (walk capped at 2x) → speed-matched walk/run with phase-synced cross-fade, ~5 % drift. Tools: scripts/hitch-probe.mjs (CPU-throttled phone, worst frames by on-CPU time with events + profile).
