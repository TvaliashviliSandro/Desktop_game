class_name FarLands
extends Node3D
## The distant ranges, forests and meadows, drawn with Terrain3D (TokisanGames/Terrain3D).
## Heights are sampled from the same voxel generator as the playable terrain, so the horizon
## matches the mountain under the pilgrims. Sunk 3 m so the voxel terrain covers it up close.
## No collision: it is scenery. Its instancer also scatters pines and grass.

const SPACING := 4.0       # metres per heightmap pixel
const SIZE := 512          # pixels per side -> 2 km square
const SAMPLE_STEP := 4     # sample the generator every 4 px (16 m), upsample the rest
const SINK := 3.0
const HIDE_RADIUS := 200.0   # under the voxel play area the far land is sunk out of sight
const HIDE_DEPTH := 70.0
const MESH_PINE := 0
const MESH_GRASS := 1

var game: Node
var terrain: Node3D  # Terrain3D (typed loosely: the extension may be missing on some platforms)
var center := Vector3.INF
var rng := RandomNumberGenerator.new()


static func available() -> bool:
	return ClassDB.class_exists("Terrain3D")


func _ready() -> void:
	rng.seed = 4242
	if not available():
		push_warning("Terrain3D not available: no far lands")
		return
	terrain = ClassDB.instantiate("Terrain3D")
	terrain.name = "Terrain3D"
	terrain.set("free_editor_textures", false)
	add_child(terrain, true)
	terrain.set("collision_mode", 0)  # disabled: scenery only
	var mat: Object = terrain.get("material")
	mat.set("world_background", 0)    # NONE
	mat.set("auto_shader_enabled", true)
	mat.call("set_shader_param", "auto_slope", 1.6)
	mat.call("set_shader_param", "auto_base_texture", 0)
	mat.call("set_shader_param", "auto_overlay_texture", 1)
	var assets: Object = terrain.get("assets")
	assets.call("set_texture_asset", 0, _tex("Snowmoss", Color(0.42, 0.45, 0.5), Color(0.75, 0.79, 0.86)))
	assets.call("set_texture_asset", 1, _tex("Rock", Color(0.13, 0.13, 0.16), Color(0.3, 0.31, 0.35)))
	assets.call("set_mesh_asset", MESH_PINE, _pine_asset())
	assets.call("set_mesh_asset", MESH_GRASS, _grass_asset())
	terrain.set("region_size", 256)
	terrain.set("vertex_spacing", SPACING)


func _tex(n: String, c0: Color, c1: Color) -> Resource:
	var size := 256
	var fnl := FastNoiseLite.new()
	fnl.frequency = 0.04
	fnl.fractal_octaves = 4
	var alb := Image.create_empty(size, size, false, Image.FORMAT_RGBA8)
	var nrm := Image.create_empty(size, size, false, Image.FORMAT_RGBA8)
	for y in size:
		for x in size:
			var v := fnl.get_noise_2d(x, y) * 0.5 + 0.5
			var c := c0.lerp(c1, v)
			c.a = v
			alb.set_pixel(x, y, c)
			nrm.set_pixel(x, y, Color(0.5, 0.5, 1.0, 0.85))
	alb.generate_mipmaps()
	nrm.generate_mipmaps()
	var ta: Resource = ClassDB.instantiate("Terrain3DTextureAsset")
	ta.set("name", n)
	ta.set("albedo_texture", ImageTexture.create_from_image(alb))
	ta.set("normal_texture", ImageTexture.create_from_image(nrm))
	ta.set("uv_scale", 0.05)
	return ta


func _pine_mesh() -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var seg := 7
	# trunk
	_cone(st, 0.0, 1.4, 0.18, 0.12, seg, Color(0.18, 0.12, 0.08))
	# three needle tiers, darker toward the bottom
	var tiers := [[1.0, 3.6, 1.5], [2.6, 5.4, 1.15], [4.2, 7.2, 0.75]]
	for i in tiers.size():
		var t: Array = tiers[i]
		_cone(st, t[0], t[1], t[2], 0.02, seg, Color(0.07, 0.13, 0.11).lerp(Color(0.12, 0.2, 0.16), i / 2.0))
	st.generate_normals()
	return st.commit()


func _cone(st: SurfaceTool, y0: float, y1: float, r0: float, r1: float, seg: int, col: Color) -> void:
	st.set_color(col)
	for i in seg:
		var a0 := TAU * i / seg
		var a1 := TAU * (i + 1) / seg
		var b0 := Vector3(cos(a0) * r0, y0, sin(a0) * r0)
		var b1 := Vector3(cos(a1) * r0, y0, sin(a1) * r0)
		var t0 := Vector3(cos(a0) * r1, y1, sin(a0) * r1)
		var t1 := Vector3(cos(a1) * r1, y1, sin(a1) * r1)
		for v in [b0, t1, t0, b0, b1, t1]:
			st.add_vertex(v)


func _pine_asset() -> Resource:
	var root := Node3D.new()
	root.name = "Pine"
	var mi := MeshInstance3D.new()
	mi.name = "PineLOD0"
	mi.mesh = _pine_mesh()
	var m := StandardMaterial3D.new()
	m.vertex_color_use_as_albedo = true
	m.roughness = 0.95
	mi.material_override = m
	root.add_child(mi)
	mi.owner = root
	var ps := PackedScene.new()
	ps.pack(root)
	root.free()
	var ma: Resource = ClassDB.instantiate("Terrain3DMeshAsset")
	ma.set("name", "Pine")
	ma.set("scene_file", ps)
	ma.set("lod0_range", 400.0)
	return ma


func _grass_asset() -> Resource:
	var ma: Resource = ClassDB.instantiate("Terrain3DMeshAsset")
	ma.set("name", "Grass")
	ma.set("generated_type", 1)  # TYPE_TEXTURE_CARD
	ma.set("generated_faces", 2)
	ma.set("generated_size", Vector2(0.7, 0.5))
	ma.set("height_offset", 0.25)
	ma.set("lod0_range", 70.0)
	var m := ma.get("material_override") as StandardMaterial3D
	if m:
		m.albedo_color = Color(0.3, 0.38, 0.27)
		m.albedo_texture = _blade_texture()
		m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR
		m.alpha_scissor_threshold = 0.5
		m.cull_mode = BaseMaterial3D.CULL_DISABLED
	return ma


## A tuft of thin grass blades with alpha, drawn procedurally.
func _blade_texture() -> ImageTexture:
	var w := 64
	var h := 64
	var img := Image.create_empty(w, h, false, Image.FORMAT_RGBA8)
	img.fill(Color(0, 0, 0, 0))
	var r := RandomNumberGenerator.new()
	r.seed = 7
	for b in 14:
		var x0 := r.randf_range(8, w - 8)
		var lean := r.randf_range(-14, 14)
		var tall := r.randf_range(0.45, 1.0) * h
		var shade := r.randf_range(0.6, 1.0)
		for yy in int(tall):
			var t := yy / tall
			var x := x0 + lean * t * t
			var half := lerpf(1.6, 0.3, t)
			for xx in range(int(x - half), int(x + half) + 1):
				if xx >= 0 and xx < w:
					img.set_pixel(xx, h - 1 - yy, Color(shade * (0.6 + t * 0.4), shade, shade * 0.8, 1.0))
	img.generate_mipmaps()
	return ImageTexture.create_from_image(img)


## Build (or rebuild) the 2 km landscape centred on `c`.
func build_around(c: Vector3) -> void:
	if terrain == null:
		return
	var t0 := Time.get_ticks_msec()
	center = Vector3(snappedf(c.x, 256.0), 0, snappedf(c.z, 256.0))
	var n := SIZE / SAMPLE_STEP + 1
	var coarse := Image.create_empty(n, n, false, Image.FORMAT_RF)
	var origin := center - Vector3(SIZE * SPACING * 0.5, 0, SIZE * SPACING * 0.5)
	for j in n:
		for i in n:
			var x := origin.x + i * SAMPLE_STEP * SPACING
			var z := origin.z + j * SAMPLE_STEP * SPACING
			var d := Vector2(x - c.x, z - c.z).length()
			var hide := HIDE_DEPTH * (1.0 - smoothstep(HIDE_RADIUS, HIDE_RADIUS + 90.0, d))
			coarse.set_pixel(i, j, Color(game.world.generated_height(x, z) - SINK - hide, 0, 0, 1))
	coarse.resize(SIZE + SAMPLE_STEP, SIZE + SAMPLE_STEP, Image.INTERPOLATE_CUBIC)
	var img := coarse.get_region(Rect2i(0, 0, SIZE, SIZE))
	var data: Object = terrain.get("data")
	var inst: Object = terrain.get("instancer")
	inst.call("clear_by_mesh", MESH_PINE)
	data.call("import_images", [img, null, null], origin, 0.0, 1.0)
	_scatter(origin, c)
	print("FARLANDS built at %s in %d ms" % [center, Time.get_ticks_msec() - t0])


func _scatter(origin: Vector3, c: Vector3) -> void:
	var data: Object = terrain.get("data")
	var pines: Array[Transform3D] = []
	var extent := SIZE * SPACING
	for i in 9000:
		var p := origin + Vector3(rng.randf() * extent, 0, rng.randf() * extent)
		var h: float = data.call("get_height", p)
		if is_nan(h):
			continue
		var nrm: Vector3 = data.call("get_normal", p)
		var rel := h + p.z * WorldTerrain.RISE_PER_METER  # height above the local ramp
		if nrm.y < 0.82 or rel > 26.0:
			continue  # no trees on cliffs or above the tree line
		if Vector2(p.x - c.x, p.z - c.z).length() < HIDE_RADIUS + 60.0:
			continue  # keep the play area readable
		p.y = h - 0.3
		var s := rng.randf_range(0.8, 1.7)
		pines.append(Transform3D(Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3(s, s * rng.randf_range(0.9, 1.3), s)), p))
	terrain.get("instancer").call("add_transforms", MESH_PINE, pines)


## Grass tufts on the real (voxel) surface of gentle low ground near a point.
func grass_near(c: Vector3, count: int) -> void:
	if terrain == null:
		return
	var space := get_world_3d().direct_space_state
	var xf: Array[Transform3D] = []
	for i in count:
		var p := c + Vector3(rng.randf_range(-45, 45), 0, rng.randf_range(-45, 45))
		var q := PhysicsRayQueryParameters3D.create(p + Vector3(0, 300, 0) - Vector3(0, p.z * WorldTerrain.RISE_PER_METER, 0), p - Vector3(0, 300, 0) - Vector3(0, p.z * WorldTerrain.RISE_PER_METER, 0), 1)
		var hit := space.intersect_ray(q)
		if hit.is_empty() or hit.normal.y < 0.85:
			continue
		if hit.position.y + p.z * WorldTerrain.RISE_PER_METER > 20.0:
			continue
		xf.append(Transform3D(Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3.ONE * rng.randf_range(0.7, 1.4)), hit.position))
	terrain.get("instancer").call("add_transforms", MESH_GRASS, xf)


