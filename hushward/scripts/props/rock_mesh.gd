class_name RockMesh
extends RefCounted
## Procedural stylised rocks: a subdivided icosphere pushed around by low-frequency noise, with a
## few flattened facets so it reads as chiselled stone but keeps soft, smooth-shaded silhouettes.
## Meshes are unit radius and cached per variant; scale the MeshInstance3D by the wanted radius.

const VARIANTS := 6
static var _cache := {}
static var _mat: ShaderMaterial
static var _snowless_mat: ShaderMaterial


## A cached unit-radius rock. `variant` is wrapped into VARIANTS; `flat` adds extra squash
## (1.0 = boulder, ~0.4 = cairn slab).
static func get_mesh(variant: int, flat := 1.0) -> ArrayMesh:
	var v := posmod(variant, VARIANTS)
	var key := "%d_%.2f" % [v, flat]
	if _cache.has(key):
		return _cache[key]
	var m := build(v * 7717 + 131, flat)
	_cache[key] = m
	return m


## The shared rock material (triplanar Material Maker rock texture, cold grey, moss/frost on top).
static func material(snow := true) -> ShaderMaterial:
	if snow and _mat != null:
		return _mat
	if not snow and _snowless_mat != null:
		return _snowless_mat
	var sm := ShaderMaterial.new()
	sm.shader = load("res://shaders/props/rock.gdshader")
	sm.set_shader_parameter("albedo_tex", load("res://assets/textures/mm_rock_albedo.png"))
	sm.set_shader_parameter("snow_amount", 1.0 if snow else 0.0)
	if snow:
		_mat = sm
	else:
		_snowless_mat = sm
	return sm


static func build(seed: int, flat := 1.0) -> ArrayMesh:
	var rng := RandomNumberGenerator.new()
	rng.seed = seed
	var verts := PackedVector3Array()
	var tris := PackedInt32Array()
	_icosphere(3, verts, tris)

	var noise := FastNoiseLite.new()
	noise.seed = seed
	noise.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
	noise.frequency = 0.9
	noise.fractal_octaves = 3
	noise.fractal_gain = 0.45
	var detail := FastNoiseLite.new()
	detail.seed = seed + 1
	detail.frequency = 3.2

	# Facets: planes that shave the sphere, blended softly so edges stay rounded.
	var facets: Array[Vector4] = []
	for i in rng.randi_range(4, 7):
		var n := Vector3(rng.randf_range(-1, 1), rng.randf_range(-0.6, 1), rng.randf_range(-1, 1)).normalized()
		facets.append(Vector4(n.x, n.y, n.z, rng.randf_range(0.72, 0.86)))
	# Bottom is always flattened so the rock sits on the ground.
	facets.append(Vector4(0, -1, 0, 0.62))
	var stretch := Vector3(rng.randf_range(0.95, 1.2), rng.randf_range(0.78, 0.92) * flat, rng.randf_range(0.85, 1.1))

	var cavity := PackedFloat32Array()
	cavity.resize(verts.size())
	for i in verts.size():
		var d := verts[i]
		var r := 1.0 + noise.get_noise_3dv(d * 1.3) * 0.22 + detail.get_noise_3dv(d * 2.0) * 0.035
		cavity[i] = clampf((r - 0.84) / 0.26, 0.0, 1.0)  # dips in the surface read darker
		var p := d * r
		for f in facets:
			var n := Vector3(f.x, f.y, f.z)
			var h := p.dot(n)
			# polynomial smooth-min against the plane: shaved, but with rounded edges
			var k := 0.2
			var hh := maxf(k - absf(h - f.w), 0.0) / k
			var target := minf(h, f.w) - hh * hh * k * 0.25
			p -= n * (h - target)
		verts[i] = p * stretch

	# smooth normals: average of incident face normals (area-weighted)
	var normals := PackedVector3Array()
	normals.resize(verts.size())
	for t in range(0, tris.size(), 3):
		var a := verts[tris[t]]
		var b := verts[tris[t + 1]]
		var c := verts[tris[t + 2]]
		var fn := (c - a).cross(b - a)  # clockwise winding -> outward normal
		for k in 3:
			normals[tris[t + k]] += fn
	var colors := PackedColorArray()
	colors.resize(verts.size())
	for i in normals.size():
		normals[i] = normals[i].normalized()
		# vertex colour: slight per-vertex tone variation (stored in r) for the shader
		colors[i] = Color(0.5 + detail.get_noise_3dv(verts[i] * 1.7) * 0.5, cavity[i], 0)

	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_COLOR] = colors
	arrays[Mesh.ARRAY_INDEX] = tris
	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	return mesh


static func _icosphere(subdiv: int, verts: PackedVector3Array, tris: PackedInt32Array) -> void:
	var t := (1.0 + sqrt(5.0)) / 2.0
	for p in [Vector3(-1, t, 0), Vector3(1, t, 0), Vector3(-1, -t, 0), Vector3(1, -t, 0),
			Vector3(0, -1, t), Vector3(0, 1, t), Vector3(0, -1, -t), Vector3(0, 1, -t),
			Vector3(t, 0, -1), Vector3(t, 0, 1), Vector3(-t, 0, -1), Vector3(-t, 0, 1)]:
		verts.append((p as Vector3).normalized())
	var faces := PackedInt32Array([0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11,
		1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
		3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9,
		4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1])
	for s in subdiv:
		var mid := {}
		var nf := PackedInt32Array()
		for i in range(0, faces.size(), 3):
			var a := faces[i]
			var b := faces[i + 1]
			var c := faces[i + 2]
			var ab := _mid(a, b, verts, mid)
			var bc := _mid(b, c, verts, mid)
			var ca := _mid(c, a, verts, mid)
			nf.append_array([a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca])
		faces = nf
	# Godot's front faces are clockwise: flip winding
	for i in range(0, faces.size(), 3):
		tris.append_array([faces[i], faces[i + 2], faces[i + 1]])


static func _mid(a: int, b: int, verts: PackedVector3Array, mid: Dictionary) -> int:
	var key := mini(a, b) * 100000 + maxi(a, b)
	if mid.has(key):
		return mid[key]
	verts.append(((verts[a] + verts[b]) * 0.5).normalized())
	mid[key] = verts.size() - 1
	return verts.size() - 1
