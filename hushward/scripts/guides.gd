class_name Guides
extends Node3D
## Guide lanterns: the player places small lanterns (tool 6); the pilgrims walk through them in
## the order they were placed, then on to the beacon. A lantern goes out once the group reaches it.
## The planned route of the group is drawn on the ground as small glowing dots, so the player can
## always see where they are about to walk.

const COST := 5.0
const REACH := 3.5

var game: Node
var lanterns: Array[Node3D] = []
var route: MeshInstance3D
var _route_t := 0.0
var _dot_mesh: SphereMesh
var _dots: MultiMeshInstance3D


func _ready() -> void:
	_dot_mesh = SphereMesh.new()
	_dot_mesh.radius = 0.14
	_dot_mesh.height = 0.08
	_dot_mesh.radial_segments = 8
	_dot_mesh.rings = 4
	var m := StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.albedo_color = Color(1.0, 0.7, 0.35)
	m.vertex_color_use_as_albedo = true
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.emission_enabled = true
	m.emission = Color(1.0, 0.62, 0.3)
	m.emission_energy_multiplier = 1.6
	_dot_mesh.material = m
	_dots = MultiMeshInstance3D.new()
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_colors = true
	mm.mesh = _dot_mesh
	_dots.multimesh = mm
	_dots.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(_dots)


## The point the group is walking to right now.
func current_goal() -> Vector3:
	if not lanterns.is_empty():
		return lanterns[0].global_position
	return game.current_beacon.global_position if game.current_beacon else Vector3.ZERO


func retarget() -> void:
	for p in game.pilgrims:
		if p.is_alive() and not p.is_in_group("stray"):
			if lanterns.is_empty():
				p.set_target(game.current_beacon.global_position, true)
			else:
				p.set_target(lanterns[0].global_position, false)


func lantern_near(pos: Vector3, r: float) -> int:
	for i in lanterns.size():
		if lanterns[i].global_position.distance_to(pos) < r:
			return i
	return -1


func place(pos: Vector3) -> bool:
	if lanterns.size() >= 8 or not game.spend_echo(COST):
		return false
	var l := _make_lantern(lanterns.size() + 1)
	add_child(l)
	l.global_position = pos
	lanterns.append(l)
	game.audio.sfx("bell", -16.0, 2.2)
	if lanterns.size() == 1:
		retarget()
	_renumber()
	return true


func remove(i: int) -> void:
	var l := lanterns[i]
	lanterns.remove_at(i)
	game.echo = minf(game.echo_max, game.echo + COST * 0.6)  # most of it comes back
	_snuff(l)
	_renumber()
	if i == 0:
		retarget()


func _renumber() -> void:
	for i in lanterns.size():
		var lbl: Label3D = lanterns[i].get_node("Num")
		lbl.text = str(i + 1)


func _snuff(l: Node3D) -> void:
	var tw := l.create_tween()
	tw.tween_property(l, "scale", Vector3(0.01, 0.01, 0.01), 0.5)
	tw.tween_callback(l.queue_free)


func _process(delta: float) -> void:
	if game == null or not game.started:
		_dots.multimesh.instance_count = 0
		return
	# The group reached the next lantern: it goes out and they head for the following one.
	if not lanterns.is_empty():
		var l := lanterns[0]
		for p in game.pilgrims:
			if p.is_alive() and not p.is_in_group("stray") and Vector2(p.global_position.x - l.global_position.x, p.global_position.z - l.global_position.z).length() < REACH:
				lanterns.remove_at(0)
				if OS.get_cmdline_user_args().has("--test-guide"):
					print("GUIDE reached lantern at %s by %s (%d left)" % [l.global_position, p.display_name, lanterns.size()])
				Fx.burst(game, "ef_holy01.efkefc", l.global_position + Vector3.UP * 0.6, 0.12)
				_snuff(l)
				_renumber()
				retarget()
				break
	_route_t -= delta
	if _route_t <= 0.0:
		_route_t = 0.4
		_draw_route()


## Dots along the route the group will take: navmesh path from the group to each guide lantern
## in turn and on to the beacon (or as far as the path reaches).
func _draw_route() -> void:
	var pts := PackedVector3Array()
	if game.pilgrims_alive() > 0 and game.current_beacon:
		var map := get_world_3d().navigation_map
		var from: Vector3 = game.pilgrim_centroid()
		var goals: Array[Vector3] = []
		for l in lanterns:
			goals.append(l.global_position)
		goals.append(game.current_beacon.global_position)
		for g in goals:
			var path := NavigationServer3D.map_get_path(map, from, g, true)
			if path.size() < 2:
				break
			pts.append_array(path)
			from = path[path.size() - 1]
			if from.distance_to(g) > 3.0:
				break  # the route ends short of this goal: that's where they'll get stuck
	# resample every 1.6 m
	var dots: Array[Vector3] = []
	var carry := -3.0  # start a few metres ahead of the group
	for i in range(1, pts.size()):
		var a := pts[i - 1]
		var b := pts[i]
		var seg := a.distance_to(b)
		var d := 1.6 - carry
		while d < seg:
			dots.append(a.lerp(b, d / seg))
			d += 1.6
		carry = seg - (d - 1.6)
		if dots.size() > 220:
			break
	var mm := _dots.multimesh
	mm.instance_count = dots.size()
	for i in dots.size():
		mm.set_instance_transform(i, Transform3D(Basis(), dots[i] + Vector3(0, -0.45, 0)))  # navmesh sits ~0.5 m above ground
		var fade := 1.0 - float(i) / maxf(1.0, dots.size())
		mm.set_instance_color(i, Color(1.0, 0.75, 0.45, 0.25 + 0.6 * fade))


func _make_lantern(n: int) -> Node3D:
	var root := Node3D.new()
	var post := MeshInstance3D.new()
	var pm := CylinderMesh.new()
	pm.top_radius = 0.03
	pm.bottom_radius = 0.05
	pm.height = 1.1
	pm.radial_segments = 8
	post.mesh = pm
	var wood := StandardMaterial3D.new()
	wood.albedo_color = Color(0.28, 0.2, 0.13)
	wood.roughness = 0.9
	post.material_override = wood
	post.position.y = 0.55
	root.add_child(post)
	var glass := MeshInstance3D.new()
	var gm := CylinderMesh.new()
	gm.top_radius = 0.09
	gm.bottom_radius = 0.11
	gm.height = 0.22
	gm.radial_segments = 6
	glass.mesh = gm
	var gl := StandardMaterial3D.new()
	gl.albedo_color = Color(1.0, 0.8, 0.45)
	gl.emission_enabled = true
	gl.emission = Color(1.0, 0.7, 0.35)
	gl.emission_energy_multiplier = 5.0
	glass.material_override = gl
	glass.position.y = 1.2
	root.add_child(glass)
	var cap := MeshInstance3D.new()
	var cm := CylinderMesh.new()
	cm.top_radius = 0.02
	cm.bottom_radius = 0.13
	cm.height = 0.08
	cm.radial_segments = 6
	cap.mesh = cm
	var iron := StandardMaterial3D.new()
	iron.albedo_color = Color(0.12, 0.11, 0.1)
	iron.metallic = 0.5
	cap.material_override = iron
	cap.position.y = 1.35
	root.add_child(cap)
	var light := OmniLight3D.new()
	light.light_color = Color(1.0, 0.72, 0.4)
	light.light_energy = 1.4
	light.omni_range = 5.0
	light.omni_attenuation = 1.8
	light.position.y = 1.2
	root.add_child(light)
	var num := Label3D.new()
	num.name = "Num"
	num.text = str(n)
	num.font_size = 64
	num.outline_size = 14
	num.modulate = Color(1.0, 0.88, 0.6)
	num.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	num.no_depth_test = true
	num.fixed_size = true
	num.pixel_size = 0.0005
	num.position.y = 1.75
	root.add_child(num)
	return root
