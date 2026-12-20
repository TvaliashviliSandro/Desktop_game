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

## Milestones
- [ ] M0 Engine: Godot 4.7.2 + godot_voxel built from source; headless + screenshot pipeline (Xvfb + lavapipe) verified
- [ ] M1 World: endless voxel mountains from noise, god camera, dig/raise tools
- [ ] M2 Pilgrims: navmesh baking from voxels, NavigationAgent3D pilgrims on Jolt CharacterBody3D
- [ ] M3 Game loop: the Hush rising, beacons, Echo economy, win/lose, endless progression
- [ ] M4 Physics: boulders (Jolt rigid bodies) that fall when undercut; Hush shades
- [ ] M5 Visuals: lighting, fog, Material Maker textures, Terrain3D far ring + foliage
- [ ] M6 Effects: Effekseer GDExtension built and used
- [ ] M7 Animation: procedural pilgrims; ozz-animation stretch
- [ ] M8 Audio, UI, menus, Linux/Windows export builds, trailer screenshots

## Status log
(newest first; each hourly check-in appends here)

## How to resume (for the hourly check-in)
1. `cat /home/user/hushward/PLAN.md` and read the status log.
2. If `/home/user/deps/godot/bin/godot.linuxbsd.editor.x86_64` is missing, the container was reset:
   re-run `/home/user/hushward/tools/bootstrap.sh` (clones and rebuilds engine; about 1 hour).
   If `/home/user/hushward` itself is missing, restore it from the backup (see Backups below).
3. Pick the next unchecked milestone, work on it, verify with `tools/shot.sh`, update the log.
4. Back up (see Backups).

## Backups
The game source is pushed to the private artifact "Hushward: build log" (and to a GitHub
repo once the user creates one). See tools/backup notes in the status log.
