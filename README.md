# Hushward

**You are the mountain.** Small lantern-bearing pilgrims climb an endless mountain range toward stone beacons while *the Hush*, a silent, light-eating fog, rises from the valleys. You can't move them. You can only reshape the world: carve, raise, bridge, tunnel, loosen boulders, and throw off the shades that crawl up out of the Hush.

- **Play it (Windows):** [Hushward-windows.zip](https://github.com/TvaliashviliSandro/Desktop_game/blob/windows-build/Hushward-windows.zip). Click *Download*, unzip, double-click `Hushward.exe`. Controls are in `HOW_TO_PLAY.txt` and in the in-game pause menu (Esc).
- **Gameplay clips:** [`hushward_clip_v02.mp4`](hushward/media/hushward_clip_v02.mp4) (26 s, newest) and [`hushward_clip_v01.mp4`](hushward/media/hushward_clip_v01.mp4) (13 s)
- **Source:** the [`hushward/`](hushward/) folder (Godot 4.7.2 project). Build log and design: [`hushward/PLAN.md`](hushward/PLAN.md).

The build is an early prototype, cross-compiled from Linux and not yet tested on a real Windows PC. It needs a GPU with Vulkan support.

## The journey

Nine beacons through three regions (the Foothills of Ash, the Pale Steps, the Silent Crown), each with its own sky, fog and dangers, and a line of story at every beacon. Lighting the ninth, **The Crown**, completes the pilgrimage; you can then keep climbing endlessly. Each pilgrim has a name and a look of their own, and the first four have roles: **Lampbearer** (keeps shades away), **Scout** (fast), **Elder** (extra Echo at beacons) and **Child** (calms the others). The mountain fights back with **Hush surges**, **blizzards** and **cracked ledges** that collapse under the group's weight. Guide lanterns (key 6) steer their route; glowing dots on the ground show where they're about to walk.

## How to play

| Input | Action |
|---|---|
| Right-drag / wheel / WASD / Q E | Turn, zoom, move, rotate the camera |
| 1 Carve, 2 Raise, 4 Smooth | Hold left mouse to shape the ground |
| 3 Bridge, 5 Tunnel | Press at one end, release at the other |
| `[` `]` | Tool size |
| F | Follow the pilgrims |
| Space | Stop / Go: halt the pilgrims, plan their road, send them on |
| Ctrl+Z | Undo the last edit: brush stroke, Bridge or Tunnel (Echo refunded) |
| Esc | Pause menu: controls, graphics quality, restart, quit |

Every change costs **Echo** (the blue bar). Pilgrims reaching a beacon give Echo back. A **?** over a pilgrim means they can't find a way; a **!** means their only route leads down into the Hush. Each living pilgrim adds a voice to the song; the Hush muffles it.

## What it's built from

| Repository | Role in Hushward |
|---|---|
| [Zylann/godot_voxel](https://github.com/Zylann/godot_voxel) | The destructible, endless mountain (compiled into the engine, with a small patch for threaded navmesh meshing) |
| [Auburn/FastNoiseLite](https://github.com/Auburn/FastNoiseLite) | Generates the mountain range, inside godot_voxel's graph generator |
| [jrouwe/JoltPhysics](https://github.com/jrouwe/JoltPhysics) | Pilgrims' bodies and the rolling boulders (Godot's built-in Jolt) |
| [recastnavigation/recastnavigation](https://github.com/recastnavigation/recastnavigation) | The pilgrims' and shades' pathfinding: navmesh rebuilt from the voxels after every edit |
| [zeux/meshoptimizer](https://github.com/zeux/meshoptimizer) | Built into godot_voxel and Godot. Its terrain simplification is switched off since v0.2: it merged the surface into large flat facets, and smooth terrain looks better |
| [guillaumeblanc/ozz-animation](https://github.com/guillaumeblanc/ozz-animation) | Pilgrim animation: walk, idle and singing clips blended by ozz (own GDExtension) |
| [TokisanGames/Terrain3D](https://github.com/TokisanGames/Terrain3D) | The distant ranges, pine forests and meadow grass |
| [effekseer/EffekseerForGodot4](https://github.com/effekseer/EffekseerForGodot4) | Beacon fire and light pillars, carve bursts, lost-lantern wisps |
| [RodZill4/material-maker](https://github.com/RodZill4/material-maker) | Rock texture, exported with its command-line tool |
| [turanszkjj/WickedEngine](https://github.com/turanszkjj/WickedEngine) | Not used: it is a separate engine and a game can run on only one. Its look is approximated in Godot |

All sounds are synthesised by [`hushward/tools/make_audio.py`](hushward/tools/make_audio.py); there are no third-party audio files.
