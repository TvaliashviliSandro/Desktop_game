class_name PropMeshes
extends RefCounted
## Small procedural mesh / texture helpers shared by the props (beacon, shade).

static var _soft_tex: GradientTexture2D


## A soft round puff (white centre fading smoothly to transparent) for particles and glows.
static func soft_texture() -> GradientTexture2D:
	if _soft_tex != null:
		return _soft_tex
	var t := GradientTexture2D.new()
	t.width = 64
	t.height = 64
	t.fill = GradientTexture2D.FILL_RADIAL
	t.fill_from = Vector2(0.5, 0.5)
	t.fill_to = Vector2(1.0, 0.5)
	var g := Gradient.new()
	g.offsets = PackedFloat32Array([0.0, 0.35, 0.7, 1.0])
	g.colors = PackedColorArray([Color(1, 1, 1, 1), Color(1, 1, 1, 0.55), Color(1, 1, 1, 0.12), Color(1, 1, 1, 0)])
	t.gradient = g
	_soft_tex = t
	return t


## Surface of revolution around Y. `profile` is (radius, y) from bottom to top. Smooth normals.
static func lathe(profile: PackedVector2Array, segments := 24) -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	st.set_smooth_group(0)
	var rows := profile.size()
	for j in rows:
		for i in segments + 1:
			var a := TAU * float(i) / segments
			st.set_uv(Vector2(float(i) / segments, float(j) / (rows - 1)))
			st.add_vertex(Vector3(cos(a) * profile[j].x, profile[j].y, sin(a) * profile[j].x))
	for j in rows - 1:
		for i in segments:
			var a := j * (segments + 1) + i
			var b := a + segments + 1
			st.add_index(a)
			st.add_index(a + 1)
			st.add_index(b)
			st.add_index(a + 1)
			st.add_index(b + 1)
			st.add_index(b)
	st.generate_normals()
	return st.commit()


## A ragged, hunched hooded cloak (no legs): rings of a noisy cone, leaning forward (-Z), with a
## tattered hem. Height ~1.7, open at the bottom; render double-sided.
static func cloak(seed := 1, segments := 28) -> ArrayMesh:
	var noise := FastNoiseLite.new()
	noise.seed = seed
	noise.frequency = 1.6
	# (height, radius, forward lean) from hem to hood tip
	var prof := [
		Vector3(0.0, 0.62, 0.05), Vector3(0.25, 0.52, 0.02), Vector3(0.55, 0.42, -0.02),
		Vector3(0.85, 0.40, -0.08), Vector3(1.08, 0.44, -0.16), Vector3(1.25, 0.40, -0.25),
		Vector3(1.40, 0.31, -0.33), Vector3(1.52, 0.22, -0.40), Vector3(1.61, 0.12, -0.44),
		Vector3(1.66, 0.02, -0.44),
	]
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var rows := prof.size()
	for j in rows:
		var p: Vector3 = prof[j]
		for i in segments + 1:
			var a := TAU * float(i % segments) / segments
			var d := Vector3(sin(a), 0.0, cos(a))  # seam at the back (+Z); the face is -Z
			var r := p.y * (1.0 + noise.get_noise_2d(a * 1.5, p.x * 2.0) * 0.18)
			# shoulders a bit wider than deep
			var off := Vector3(d.x * r * 1.08, p.x, d.z * r * 0.92 + p.z)
			if j == 0:
				# tattered hem: tongues of cloth reaching to the ground at different lengths
				var tongue := absf(sin(a * 5.0 + noise.get_noise_1d(a * 3.0) * 2.0))
				off.y = tongue * 0.18 + noise.get_noise_1d(a * 7.0 + 3.0) * 0.06
				off.x *= 1.0 + (1.0 - tongue) * 0.12
				off.z = d.z * r * 0.92 * (1.0 + (1.0 - tongue) * 0.12) + p.z
			if j >= 5:
				# the hood: hollow out the front so there is a dark face opening
				var front := maxf(-d.z, 0.0)
				off.z += front * 0.08 * (1.0 - absf(float(j) - 6.5) / 3.0)
			st.set_uv(Vector2(float(i) / segments, float(j) / (rows - 1)))
			st.add_vertex(off)
	for j in rows - 1:
		for i in segments:
			var a := j * (segments + 1) + i
			var b := a + segments + 1
			st.add_index(a)
			st.add_index(b)
			st.add_index(a + 1)
			st.add_index(a + 1)
			st.add_index(b)
			st.add_index(b + 1)
	st.generate_normals()
	return st.commit()
