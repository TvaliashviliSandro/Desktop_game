# ozz_godot — ozz-animation as the pilgrim animation runtime

GDExtension wrapping [guillaumeblanc/ozz-animation](https://github.com/guillaumeblanc/ozz-animation)
(0.17.0, commit 744eb9d) for Hushward's pilgrims.

## Files

| Path | What |
|---|---|
| `addons/ozz_godot/ozz_godot.gdextension` | entry symbol `ozz_godot_init`, compat ≥ 4.6 |
| `addons/ozz_godot/bin/libozz_godot.linux.debug.x86_64.so` | Linux, template_debug (the editor loads this one) |
| `addons/ozz_godot/bin/libozz_godot.linux.release.x86_64.so` | Linux, template_release |
| `addons/ozz_godot/bin/libozz_godot.windows.release.x86_64.dll` | Windows x86_64 (mingw), used for **both** windows.debug and windows.release |
| `addons/ozz_godot/src/` | C++ source + SConstruct (`.gdignore`d so Godot doesn't scan/export it) |
| `addons/ozz_godot/pilgrim_rig.gd` | `OzzPilgrimRig` (Node3D): skeleton + skinned hooded-robe mesh + animator |

## Building

Build dir: `/home/user/deps/ozz_godot/` holding a copy of the godot-cpp checkout
(`cp -a /home/user/deps/terrain3d/godot-cpp .`, godot-cpp 10.0.1 / api 4.6) **and**
Terrain3D's `.sconsign.dblite` copied next to it, plus `SConstruct` copied from
`addons/ozz_godot/src/SConstruct`. The ozz `.cc` files (ozz_base, ozz_animation runtime,
ozz_animation_offline Raw*/builders — 35 files) are compiled straight into the library;
no cmake step.

```sh
cd /home/user/deps/ozz_godot
cp /home/user/hushward/addons/ozz_godot/src/SConstruct .   # if it changed
scons -j2 platform=linux   target=template_debug
scons -j2 platform=linux   target=template_release
scons -j2 platform=windows target=template_release use_mingw=yes
# optional args: OZZ_DIR=/home/user/deps/ozz-animation SRC_DIR=.../addons/ozz_godot/src OUT_DIR=.../addons/ozz_godot/bin
```

Build times (4-core box, -j2, godot-cpp already built): Linux debug ≈ 14 s,
Linux release ≈ 15 s, Windows release ≈ 19 s. Incremental rebuild of just the
extension source: a few seconds.

Windows DLL imports (verified): only `KERNEL32.dll` and `msvcrt.dll`
(`x86_64-w64-mingw32-objdump -p libozz_godot.windows.release.x86_64.dll | grep "DLL Name"`);
libstdc++/libgcc/winpthread are statically linked (`-static -static-libgcc -static-libstdc++`).
Linux .so needs only libc/libm (libstdc++ static).

## API

### `OzzPilgrimAnimator` (extends Node, C++)

| Member | |
|---|---|
| `build_default_rig() -> bool` | Builds in C++ with ozz offline `RawSkeleton`/`RawAnimation` + `SkeletonBuilder`/`AnimationBuilder`: 18-joint pilgrim skeleton and clips `walk` (1.0 s loop), `idle` (3.0 s breathing), `sing` (4.0 s, head raised, hands forward on an upright staff, sway). |
| `setup_skeleton(Skeleton3D)` | Clears the Skeleton3D and adds bones with the ozz joint names/parents/rest poses (builds the rig first if needed). |
| `advance(delta) -> bool` | ozz `SamplingJob` ×3 (clips with weight 0 are skipped) → `BlendingJob` (threshold 0.1, normalises weights, rest pose fallback) → `LocalToModelJob`; writes **local** poses to the Skeleton3D at `skeleton_path` via `set_bone_pose_position/rotation/scale`. Walk time advances by `delta * speed`. |
| `walk_weight`, `idle_weight`, `sing_weight` (float) | blend weights (default 0/1/0) |
| `speed` (float) | walk playback rate |
| `skeleton_path` (NodePath) | target Skeleton3D, relative to the animator |
| `get_joint_names() -> PackedStringArray`, `get_joint_parents() -> PackedInt32Array`, `get_joint_count()` | debug |
| `get_joint_model_transform(i) -> Transform3D` | model-space joint matrix from the last LocalToModelJob (handy for attaching lanterns etc.) |
| `get_animation_duration(i)`, `reset_time()`, `is_rig_built()` | consts `ANIM_WALK=0`, `ANIM_IDLE=1`, `ANIM_SING=2` |

Joint order (ozz depth-first): root, hips, spine, chest, neck, head, upperarm_l,
forearm_l, hand_l, upperarm_r, forearm_r, hand_r, thigh_l, shin_l, foot_l,
thigh_r, shin_r, foot_r. Y-up, faces **-Z** (same as `pilgrim.gd`'s
`yaw = atan2(-v.x, -v.z)`), right side = +X, feet at y=0, head joint 1.50 m,
hood tip ≈ 1.73 m. (The existing procedural pilgrim is ~1.3 m — scale the rig
node by ~0.8 if it should match.)

### `OzzPilgrimRig` (GDScript, `class_name OzzPilgrimRig`, extends Node3D)

```gdscript
var rig := OzzPilgrimRig.new()          # builds everything in _ready()
body_pivot.add_child(rig)
if rig.is_active():                      # false if the extension isn't loaded
    old_visuals.visible = false
# each frame (auto_advance = true calls step() in _process):
rig.set_motion(horizontal_speed_mps, is_singing)
```

* `set_motion(speed, singing)`: idle at 0, walk fades in up to `walk_reference_speed*0.5`
  (default ref 1.4 m/s; walk rate = speed/ref clamped 0.5–2.5), sing blends in when singing
  (singing while walking shares weight ~60/40). Weights are smoothed (`blend_sharpness`).
* `snap_weights()` jumps to targets; `step(delta)` for manual advance (`auto_advance=false`).
* Exports: robe/hood/trim/skin/face/staff colours, `with_staff`.
* Children created: `Skeleton3D` (with `PilgrimMesh` MeshInstance3D, skin from rest
  transforms, 4 weights/vertex, vertex-colour material, cull disabled) and `OzzAnimator`.
* Without the extension: builds nothing, `is_active()` false, `set_motion/step/snap_weights` are no-ops.

## Verified

Scratch project `/tmp/claude-0/s/836795451054/scratchpad/ozztest` (addon copied in), three
rigs: idle / walking (turned 90°) / singing.
* Rendered (xvfb + lavapipe, Vulkan): `shots/ozz_test.png` (frame 30) and `shots/ozz_test2.png`
  (frame 34) — figures visible, posed differently, walker's legs/robe/staff move between frames
  (foot_l model z 0.46 → 0.38).
* `--headless` run: exit 0, no errors; fallback with the .gdextension removed: no errors, rigs inactive.

## Gotchas

* **godot-cpp env sharing:** godot-cpp's static lib is built with the same env object returned
  by `SConscript("godot-cpp/SConstruct")`; appending to it changes godot-cpp's compile commands
  and triggers a full rebuild (~1000 files). The SConstruct mirrors Terrain3D's appends
  (`CPPPATH src/ tests/`, `TERRAIN3D_TESTS` for debug) and then `Clone()`s, so the copied
  Terrain3D objects + `.sconsign.dblite` are reused. Pass `match_terrain3d=no` for a clean tree.
* There is no Windows `template_debug` build (would need a debug godot-cpp for mingw); the
  `.gdextension` maps `windows.debug.x86_64` to the release DLL, which loads fine.
* ozz's `SkeletonBuilder` reorders joints (depth-first); RawAnimation tracks must be indexed by
  the *runtime* skeleton order — done by name lookup. Godot bones are created in that same order.
* RawAnimation channels with no keys become identity, so every track keys the rest translation.
* Staff is skinned to `hand_r`; the clips counter-rotate `hand_r` against hips→forearm_r
  (`cancel_arm_chain`) so it stays upright. Blending (nlerp of locals) keeps it only *roughly* upright.
* ozz asserts are live in the debug build (no `NDEBUG`); harmless, but a bad call aborts.
* Engine quirk (also happens with Terrain3D): the very first `godot --headless --import` after a
  new `.gdextension` is registered can abort at exit (exit 134, SIGSEGV inside Godot). Re-run; the
  second import and normal runs are clean.
* SurfaceTool: `set_skin_weight_count()` must be called **before** `begin()`.
