extends Node3D
## T1-01 Walkability view (key V): shows where the pilgrims can walk.
## Green = the baked navmesh (ground they can path over). Orange ribbon = its outer edge: walkable
## ground ends there (a drop, a wall too steep to climb, or the edge of the baked area).
## Rebuilt only when NavBaker finishes a bake, and only while the view is on.

var game: Node
var on := false
var _dirty := true
var _fill: MeshInstance3D
var _edge: MeshInstance3D
var _mat: ShaderMaterial

const LIFT := 0.08


func setup() -> void:
	_fill = MeshInstance3D.new()
	_fill.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_mat = ShaderMaterial.new()
	_mat.shader = load("res://shaders/walk_view.gdshader")
	_mat.render_priority = 2
	_fill.material_override = _mat
	add_child(_fill)
	_edge = MeshInstance3D.new()
	_edge.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var em := StandardMaterial3D.new()
	em.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	em.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	em.cull_mode = BaseMaterial3D.CULL_DISABLED
	em.albedo_color = Color(1.0, 0.55, 0.12, 0.85)
	em.disable_fog = true
	em.render_priority = 3
	_edge.material_override = em
	add_child(_edge)
	visible = false
	game.nav.baked.connect(_on_baked)
	if game.get("_args") != null and game._args.has("test-walkview"):
		set_on(true)
		print("TEST walkview on")


func _on_baked() -> void:
	_dirty = true
	if on:
		_rebuild()


func set_on(v: bool) -> void:
	on = v
	visible = v
	if on and _dirty:
		_rebuild()


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo and (event as InputEventKey).keycode == KEY_V:
		set_on(not on)
		if game.hud:
			game.hud.message("Walkability view %s (V)" % ("on" if on else "off"), 2.0)


func _process(_delta: float) -> void:
	if on and _mat:
		_mat.set_shader_parameter("pulse", 0.5 + 0.5 * sin(Time.get_ticks_msec() * 0.003))


func _rebuild() -> void:
	_dirty = false
	var nm: NavigationMesh = game.nav.region.navigation_mesh if game.nav and game.nav.region else null
	if nm == null:
		return
	var t0 := Time.get_ticks_usec()
	var verts := nm.get_vertices()
	var xf: Transform3D = game.nav.region.global_transform
	# count how many polygons use each edge: edges used once are the outer boundary
	var edge_count := {}
	var pc := nm.get_polygon_count()
	for i in pc:
		var poly := nm.get_polygon(i)
		var n := poly.size()
		for k in n:
			var a := poly[k]
			var b := poly[(k + 1) % n]
			var key := Vector2i(mini(a, b), maxi(a, b))
			edge_count[key] = edge_count.get(key, 0) + 1
	var rim := PackedByteArray()
	rim.resize(verts.size())
	rim.fill(0)
	var edges: Array[Vector2i] = []
	for key in edge_count:
		if edge_count[key] == 1:
			edges.append(key)
			rim[key.x] = 1
			rim[key.y] = 1
	# fill: fan-triangulate each convex polygon
	var pv := PackedVector3Array()
	var pcol := PackedColorArray()
	for i in pc:
		var poly := nm.get_polygon(i)
		for k in range(1, poly.size() - 1):
			for idx in [poly[0], poly[k + 1], poly[k]]:
				pv.append(xf * verts[idx] + Vector3(0, LIFT, 0))
				pcol.append(Color(1, 1, 1, 0.0 if rim[idx] == 1 else 1.0))
	if pv.is_empty():
		_fill.mesh = null
		_edge.mesh = null
		return
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = pv
	arr[Mesh.ARRAY_COLOR] = pcol
	var am := ArrayMesh.new()
	am.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	_fill.mesh = am
	# edges: short upright ribbons so they read from any angle
	var ev := PackedVector3Array()
	for e in edges:
		var p: Vector3 = xf * verts[e.x] + Vector3(0, LIFT, 0)
		var q: Vector3 = xf * verts[e.y] + Vector3(0, LIFT, 0)
		var up := Vector3(0, 0.22, 0)
		ev.append_array([p, q, q + up, p, q + up, p + up])
	if ev.size() > 0:
		var ea := []
		ea.resize(Mesh.ARRAY_MAX)
		ea[Mesh.ARRAY_VERTEX] = ev
		var em := ArrayMesh.new()
		em.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, ea)
		_edge.mesh = em
	else:
		_edge.mesh = null
	if game._args.has("test-walkview"):
		print("TEST walkview rebuilt polys=%d tris=%d edges=%d in %.1fms" % [pc, pv.size() / 3, edges.size(), (Time.get_ticks_usec() - t0) / 1000.0])
