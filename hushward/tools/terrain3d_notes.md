# Terrain3D (TokisanGames/Terrain3D) — build & runtime notes

Installed at `res://addons/terrain_3d/` (copied from `/home/user/deps/terrain3d/project/addons/terrain_3d`).
Terrain3D version string: `1.2.0-dev` (commit `ea9067b`), godot-cpp `10.0.1-stable` (submodule), built with
`api_version=4.6` (SConstruct default; `compatibility_minimum = 4.6`) → loads fine in our Godot 4.7.2 editor binary.
The editor plugin is NOT enabled in project.godot (not needed; all classes are usable from code).

## Built libraries
- `addons/terrain_3d/bin/libterrain.linux.debug.x86_64.so`   (template_debug; also used by the **editor binary**, which
  matches the `linux.debug.x86_64` key — no separate editor target exists/needed)
- `addons/terrain_3d/bin/libterrain.linux.release.x86_64.so` (template_release, for exported release builds)

## Build commands (exact)
```bash
cd /home/user/deps/terrain3d            # git clone --recursive https://github.com/TokisanGames/Terrain3D
scons platform=linux target=template_debug   arch=x86_64 -j2   # 8m57s wall (incl. godot-cpp bindings)
scons platform=linux target=template_release arch=x86_64 -j2   # 8m59s wall (godot-cpp rebuilt w/ release flags)
# after editing src/shaders/*.glsl: incremental rebuild ~45s each
cp -r project/addons/terrain_3d /home/user/hushward/addons/
```
Output goes to `project/addons/terrain_3d/bin/`. Shaders (`src/shaders/*.glsl`) are compiled INTO the .so.

## LOCAL PATCH (required for lavapipe / software Vulkan) — already applied in the installed .so files
Stock Terrain3D's shader reads `_region_map[pos.y * _region_map_size + pos.x]` and `_region_locations[-1]`
**out of bounds** for vertices outside the region grid (it masks the result with `bounds` afterwards). Real GPUs
tolerate it; **llvmpipe/lavapipe segfaults in its JIT shader code** (crash on the lavapipe queue thread, Godot prints a
bogus "`/root: The caller thread can't call propagate_notification()`" just before `signal 11`). Compatibility (GL)
renderer was unaffected. Fix = clamp the indices (harmless on real GPUs):
```
src/shaders/main.glsl, backgrounds.glsl, displacement_buffer.glsl:
  _region_map[pos.y * _region_map_size + pos.x]
    -> _region_map[clamp(pos.y * _region_map_size + pos.x, 0, _region_map_size * _region_map_size - 1)] * bounds
  _region_locations[layer_index] -> _region_locations[max(layer_index, 0)]
  _region_locations[index.z]     -> _region_locations[max(index.z, 0)]
```
Diff: `git -C /home/user/deps/terrain3d diff` (copy in scratch: terrain3d_lavapipe_clamp.patch). If you ever re-copy a
stock/prebuilt Terrain3D, Forward+/Mobile screenshots under lavapipe will crash again.

## Verified runtime-from-code snippet (tested: Forward+ + lavapipe + xvfb, also GL compatibility)
Screenshot: `shots/terrain3d_test.png` (512x512 m noise terrain, 2 textures with slope auto-shader, 6000 grass cards,
shadows). Build of terrain+grass took ~0.8 s on this CPU.
```gdscript
extends Node3D
var terrain: Terrain3D

func make_texture_asset(asset_name: String, c0: Color, c1: Color, size := 256) -> Terrain3DTextureAsset:
	# All albedo textures must share size+format; same for all normal textures. Mipmaps required.
	var fnl := FastNoiseLite.new(); fnl.frequency = 0.05
	var alb := Image.create_empty(size, size, false, Image.FORMAT_RGBA8)
	var nrm := Image.create_empty(size, size, false, Image.FORMAT_RGBA8)
	for y in size:
		for x in size:
			var n := fnl.get_noise_2d(x, y) * 0.5 + 0.5
			var c := c0.lerp(c1, n); c.a = n            # albedo RGB, A = height (for blending)
			alb.set_pixel(x, y, c)
			nrm.set_pixel(x, y, Color(0.5, 0.5, 1.0, 0.8)) # normal RGB (OpenGL +Y), A = roughness
	alb.generate_mipmaps(); nrm.generate_mipmaps()
	var ta := Terrain3DTextureAsset.new()
	ta.name = asset_name
	ta.albedo_texture = ImageTexture.create_from_image(alb)
	ta.normal_texture = ImageTexture.create_from_image(nrm)
	ta.uv_scale = 0.1
	return ta

func _ready() -> void:
	var grass_tex := make_texture_asset("Grass", Color(0.18, 0.32, 0.12), Color(0.28, 0.45, 0.18))
	var rock_tex  := make_texture_asset("Rock",  Color(0.35, 0.32, 0.30), Color(0.55, 0.52, 0.48))

	# Instanced foliage: generated texture card (QuadMesh cross). Only TYPE_TEXTURE_CARD is implemented
	# for generated meshes; for real models set ma.scene_file = load("res://tree.glb") (PackedScene;
	# MeshInstance3D children named *LOD0, *LOD1 ... become LODs; one mesh per asset).
	var grass := Terrain3DMeshAsset.new()
	grass.name = "GrassCard"
	grass.generated_type = Terrain3DMeshAsset.TYPE_TEXTURE_CARD   # creates a default StandardMaterial3D override
	grass.generated_faces = 2
	grass.generated_size = Vector2(1, 1)
	grass.height_offset = 0.5          # applied along local Y by add_transforms
	grass.lod0_range = 128.0
	(grass.material_override as StandardMaterial3D).albedo_color = Color(0.3, 0.6, 0.2)

	terrain = Terrain3D.new()
	terrain.name = "Terrain3D"
	terrain.free_editor_textures = false
	add_child(terrain, true)           # material/assets/data exist after Terrain3D.new()
	terrain.material.world_background = Terrain3DMaterial.NONE   # no infinite flat ground outside regions
	terrain.material.auto_shader_enabled = true                  # slope-based texturing w/o painting
	terrain.material.set_shader_param("auto_slope", 1.0)
	terrain.material.set_shader_param("auto_base_texture", 0)
	terrain.material.set_shader_param("auto_overlay_texture", 1)
	terrain.assets.set_texture_asset(0, grass_tex)
	terrain.assets.set_texture_asset(1, rock_tex)
	terrain.assets.set_mesh_asset(0, grass)

	# Set region size / vertex spacing BEFORE importing data.
	terrain.region_size = Terrain3D.SIZE_256      # SIZE_64..SIZE_2048 (pixels per region side)
	terrain.vertex_spacing = 1.0                  # metres between vertices (world scale of 1 pixel)
	var noise := FastNoiseLite.new()
	noise.frequency = 0.004; noise.fractal_octaves = 5
	var size := 512
	var img := Image.create_empty(size, size, false, Image.FORMAT_RF)   # 32-bit float heights
	for y in size:
		for x in size:
			img.set_pixel(x, y, Color(noise.get_noise_2d(x, y), 0, 0, 1))
	# import_images([height, control, color], global_position, offset, scale): height = (v + offset) * scale.
	# Creates the needed regions (here 2x2 of 256). Position range: vertex_spacing*region_size*(+/-16).
	terrain.data.import_images([img, null, null], Vector3(-size / 2.0, 0, -size / 2.0), 0.0, 80.0)

	# Place instances: transforms in GLOBAL space; ground height from data.get_height (NaN outside regions/holes)
	var xforms: Array[Transform3D] = []
	var rng := RandomNumberGenerator.new()
	for i in 6000:
		var p := Vector3(rng.randf_range(-60, 60), 0, rng.randf_range(-60, 60))
		p.y = terrain.data.get_height(p)
		if is_nan(p.y): continue
		var b := Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3.ONE * rng.randf_range(0.6, 1.3))
		xforms.append(Transform3D(b, p))
	terrain.instancer.add_transforms(0, xforms)   # (mesh_id, transforms, colors=[], update=true)
```
Other useful API (from doc/doc_classes):
- `terrain.data.get_height(pos)`, `get_normal(pos)`, `get_surface_height(pos)` (NaN outside regions / holes).
- Edit at runtime: `data.set_height(pos, h)`, `set_control_hole(pos, true)`, `set_color(pos, c)`, then
  `var r := data.get_regionp(pos); r.set_edited(true); data.update_maps(Terrain3DRegion.TYPE_HEIGHT, false); r.set_edited(false)`.
- Blank region: `data.add_region_blankp(global_pos)`; `data.get_region_count()`.
- Instancer: `add_multimesh(mesh_id, multimesh, xform)`, `clear_by_mesh(id)`, `clear_by_location(region_loc, id)`,
  `remove_instances(pos, params)`, `update_mmis()`.
- Collision: `terrain.collision_mode = Terrain3DCollision.DYNAMIC_GAME` (default; shapes follow
  `collision_target`/camera within `collision_radius`=64) or `FULL_GAME` (whole terrain). Works with any physics server.
- `terrain.clipmap_target = player` (else uses current camera), `terrain.mesh_size`, `mesh_lods`.
- Navigation: `terrain.generate_nav_mesh_source_geometry(aabb, false)` → PackedVector3Array faces for Recast/NavigationMesh.
- Logging: `terrain.debug_level = Terrain3D.DEBUG` (prints to console).

## Gotchas
- **Lavapipe crash** without the clamp patch above (Forward+ and Mobile). Patched build is installed.
- `grass.get_instance_count()` reads 0 right after `add_transforms`: MMIs are built on the next
  `RenderingServer.frame_pre_draw`. Instances do render (see screenshot).
- `get_height` works immediately after `import_images` (no frame wait needed).
- Heights are NOT normalized: pass the right `offset`/`scale` to `import_images` (noise -1..1 * 80 → ±80 m).
- `terrain.data` has no setter; set `region_size`/`vertex_spacing` before importing. `data_directory` empty =
  nothing is saved to disk (fine for procedural worlds).
- All texture assets in the list must share albedo size/format and normal size/format, with mipmaps.
- `--headless` runs fine (terrain data, heights, instancer work); only viewport screenshots are unavailable.
- First `godot --headless --import` of a project containing the addon (fresh `.godot/`) exits with SIGSEGV/rc=134
  during editor shutdown (inside Godot, after the import finished). Re-running the import returns rc=0; harmless.
- Addon's editor GDScripts register global class names (Terrain3DObjects etc.) even with plugin disabled — harmless.
