class_name WorldTerrain
extends Node3D
## Endless destructible mountain range.
## godot_voxel VoxelTerrain + a VoxelGeneratorGraph driven by FastNoiseLite (ZN_FastNoiseLite).
## The range climbs toward -Z ("north"): the further the pilgrims get, the higher they are.

const RISE_PER_METER := 0.10   # how much the range climbs per meter travelled north
const CHANNEL_SDF := 1

var terrain: VoxelTerrain
var generator: VoxelGeneratorGraph
var tool: VoxelToolTerrain
var mesher: VoxelMesherTransvoxel
var seed_value := 1337


## Edited chunks of the current run are kept in their own file, so Continue (SaveGame) brings back the
## player's bridges, stairs and tunnels. A new run gets a fresh file; old ones are cleaned up, except the
## one the saved checkpoint needs.
var edits_file := ""


func build(p_seed: int, edits_name := "", keep_name := "") -> void:
	seed_value = p_seed
	generator = _make_generator()
	mesher = VoxelMesherTransvoxel.new()
	# meshoptimizer (zeux) simplification is available here, but it merged the surface into large flat
	# triangles (sharp facets). Smooth terrain matters more: keep full-detail meshes.
	mesher.mesh_optimization_enabled = false

	terrain = VoxelTerrain.new()
	terrain.name = "VoxelTerrain"
	terrain.generator = generator
	terrain.mesher = mesher
	if edits_name == "":
		edits_name = "hushward_world_%d.sqlite" % Time.get_unix_time_from_system()
	edits_file = edits_name
	var dir := ProjectSettings.globalize_path("user://")
	for f in DirAccess.get_files_at(dir):
		if f.begins_with("hushward_world_") and f != edits_name and f != keep_name:
			DirAccess.remove_absolute(dir.path_join(f))
	var db := dir.path_join(edits_name)
	var st := VoxelStreamSQLite.new()  # edits persist while chunks unload/reload, and across Continue
	st.database_path = db
	terrain.stream = st
	terrain.max_view_distance = 256
	terrain.generate_collisions = true
	terrain.collision_layer = 1
	terrain.material_override = _make_material()
	add_child(terrain)
	tool = terrain.get_voxel_tool()
	tool.channel = VoxelBuffer.CHANNEL_SDF
	tool.sdf_scale = 0.5


func _noise(period: float, fractal: int, octaves: int, s: int) -> ZN_FastNoiseLite:
	var n := ZN_FastNoiseLite.new()
	n.noise_type = ZN_FastNoiseLite.TYPE_OPEN_SIMPLEX_2
	n.fractal_type = fractal
	n.fractal_octaves = octaves
	n.period = period
	n.seed = s
	return n


func _make_generator() -> VoxelGeneratorGraph:
	var g := VoxelGeneratorGraph.new()
	var f: VoxelGraphFunction = g.get_main_function()
	var ix := f.create_node(VoxelGraphFunction.NODE_INPUT_X, Vector2(0, 0))
	var iy := f.create_node(VoxelGraphFunction.NODE_INPUT_Y, Vector2(0, 100))
	var iz := f.create_node(VoxelGraphFunction.NODE_INPUT_Z, Vector2(0, 200))

	# a: big ridged mountain spines, b: rolling detail, c: 3D crags/overhangs, d: valley mask
	var na := f.create_node(VoxelGraphFunction.NODE_FAST_NOISE_2D, Vector2(200, 0))
	f.set_node_param_by_name(na, "noise", _noise(380.0, ZN_FastNoiseLite.FRACTAL_RIDGED, 4, seed_value))
	var nb := f.create_node(VoxelGraphFunction.NODE_FAST_NOISE_2D, Vector2(200, 150))
	f.set_node_param_by_name(nb, "noise", _noise(70.0, ZN_FastNoiseLite.FRACTAL_FBM, 3, seed_value + 1))
	var nc := f.create_node(VoxelGraphFunction.NODE_FAST_NOISE_3D, Vector2(200, 300))
	f.set_node_param_by_name(nc, "noise", _noise(14.0, ZN_FastNoiseLite.FRACTAL_FBM, 3, seed_value + 2))
	var nd := f.create_node(VoxelGraphFunction.NODE_FAST_NOISE_2D, Vector2(200, 450))
	f.set_node_param_by_name(nd, "noise", _noise(900.0, ZN_FastNoiseLite.FRACTAL_FBM, 2, seed_value + 3))
	for n in [na, nb, nd]:
		f.add_connection(ix, 0, n, 0)
		f.add_connection(iz, 0, n, 1)
	f.add_connection(ix, 0, nc, 0)
	f.add_connection(iy, 0, nc, 1)
	f.add_connection(iz, 0, nc, 2)

	var ex := f.create_node(VoxelGraphFunction.NODE_EXPRESSION, Vector2(500, 200))
	# Surface height: rising ramp northward + ridged spines (scaled by a slow mask so some areas
	# are gentle high valleys and others are savage peaks) + detail. Crags carve the walls.
	# r: ridge strength 0..1, cubed so valleys stay walkable and peaks turn savage.
	# Terraced mountains: the height is partly snapped to 7 m steps, giving ledges and cliff bands
	# (readable mountain shapes, and natural paths for the pilgrims); small crags roughen the walls.
	var expr := "y - lerp((clamp(a*0.5 + 0.55, 0, 1)*clamp(a*0.5 + 0.55, 0, 1)*clamp(a*0.5 + 0.55, 0, 1)*(80 + d*45) + d*20 + b*6 - z*%f), stepify((clamp(a*0.5 + 0.55, 0, 1)*clamp(a*0.5 + 0.55, 0, 1)*clamp(a*0.5 + 0.55, 0, 1)*(80 + d*45) + d*20 + b*6 - z*%f), 7.0), 0.4) + c*2.8" % [RISE_PER_METER, RISE_PER_METER]
	f.set_node_param_by_name(ex, "expression", expr)
	f.set_expression_node_inputs(ex, PackedStringArray(["y", "z", "a", "b", "c", "d"]))
	f.add_connection(iy, 0, ex, 0)
	f.add_connection(iz, 0, ex, 1)
	f.add_connection(na, 0, ex, 2)
	f.add_connection(nb, 0, ex, 3)
	f.add_connection(nc, 0, ex, 4)
	f.add_connection(nd, 0, ex, 5)

	var out := f.create_node(VoxelGraphFunction.NODE_OUTPUT_SDF, Vector2(800, 200))
	f.add_connection(ex, 0, out, 0)
	var res: Dictionary = g.compile()
	if not res.get("success", false):
		push_error("Voxel graph compile failed: %s" % str(res))
	return g


func _make_material() -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = load("res://shaders/mountain.gdshader")
	# Rock detail texture made with Material Maker (RodZill4/material-maker, examples/rock.ptex)
	var tex := load("res://assets/textures/mm_rock_albedo.png") as Texture2D
	if tex:
		m.set_shader_parameter("rock_albedo", tex)
		m.set_shader_parameter("has_rock_textures", true)
		m.set_shader_parameter("tex_scale", 0.09)
	return m


## Ground height at (x, z), found by asking the generator for a column of voxels.
## Ignores player edits (use surface_y() for the live surface).
func generated_height(x: float, z: float) -> float:
	var approx := -z * RISE_PER_METER
	var top := int(approx + 140.0)
	var bottom := int(approx - 30.0)
	var size := top - bottom
	var buf := VoxelBuffer.new()
	buf.create(1, size, 1)
	generator.generate_block(buf, Vector3i(int(floor(x)), bottom, int(floor(z))), 0)
	for i in range(size - 1, -1, -1):
		var v := buf.get_voxel_f(0, i, 0, CHANNEL_SDF)
		if v < 0.0:
			var above := buf.get_voxel_f(0, mini(i + 1, size - 1), 0, CHANNEL_SDF)
			var t := 0.0 if absf(above - v) < 0.0001 else v / (v - above)
			return bottom + i + t
	return bottom


## Live surface height using physics (includes edits). Falls back to the generator.
func surface_y(x: float, z: float, space: PhysicsDirectSpaceState3D) -> float:
	var top := -z * RISE_PER_METER + 200.0
	var q := PhysicsRayQueryParameters3D.create(Vector3(x, top, z), Vector3(x, top - 400.0, z), 1)
	var hit := space.intersect_ray(q)
	if hit.is_empty():
		return generated_height(x, z)
	return hit.position.y


## Physics ground under (x, z), or NAN if its collision is not loaded yet.
func ground_hit(x: float, z: float, space: PhysicsDirectSpaceState3D, from_y := INF) -> float:
	var top := -z * RISE_PER_METER + 200.0 if from_y == INF else from_y
	var q := PhysicsRayQueryParameters3D.create(Vector3(x, top, z), Vector3(x, top - 400.0, z), 1)
	var hit := space.intersect_ray(q)
	return NAN if hit.is_empty() else hit.position.y


func dig(center: Vector3, radius: float) -> void:
	tool.mode = VoxelTool.MODE_REMOVE
	tool.do_sphere(center, radius)


func raise(center: Vector3, radius: float) -> void:
	tool.mode = VoxelTool.MODE_ADD
	tool.do_sphere(center, radius)


## Builds a solid stepped ramp between two points: the "stair" tool.
func build_path(points: PackedVector3Array, radius: float) -> void:
	tool.mode = VoxelTool.MODE_ADD
	var radii := PackedFloat32Array()
	radii.resize(points.size())
	radii.fill(radius)
	tool.do_path(points, radii)


func smooth(center: Vector3, radius: float) -> void:
	tool.smooth_sphere(center, radius, 2)


## Copies the live voxels of a box (main thread). Pair with faces_from_copy() on any thread.
func copy_box(origin: Vector3i, size: Vector3i) -> VoxelBuffer:
	var pad_min := mesher.get_minimum_padding()
	var pad_max := mesher.get_maximum_padding()
	var buf := VoxelBuffer.new()
	buf.create(size.x + pad_min + pad_max, size.y + pad_min + pad_max, size.z + pad_min + pad_max)
	tool.copy(origin - Vector3i(pad_min, pad_min, pad_min), buf, 1 << CHANNEL_SDF)
	return buf


## Triangle positions of the surface in a copied box (thread-safe; uses Hushward's voxel patch).
func faces_from_copy(buf: VoxelBuffer) -> PackedVector3Array:
	return mesher.build_mesh_faces(buf)


## Returns a triangle mesh of the voxel surface inside the box, for Recast navmesh baking.
func extract_mesh(origin: Vector3i, size: Vector3i) -> Mesh:
	var pad_min := mesher.get_minimum_padding()
	var pad_max := mesher.get_maximum_padding()
	var buf := VoxelBuffer.new()
	buf.create(size.x + pad_min + pad_max, size.y + pad_min + pad_max, size.z + pad_min + pad_max)
	tool.copy(origin - Vector3i(pad_min, pad_min, pad_min), buf, 1 << CHANNEL_SDF)
	return mesher.build_mesh(buf, [])


## Write every edited chunk still in memory to the edits file (called at each checkpoint).
func save_edits() -> void:
	terrain.save_modified_blocks()

