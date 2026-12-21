class_name Spirit
extends Node3D
## The player: the will of the mountain. A free orbiting camera plus terrain-shaping tools.
## Controls: WASD pan, right-drag orbit, wheel zoom, 1-4 tools, [ ] radius, F follow pilgrims,
## left mouse to shape. Bridge tool: press at start, release at end.

enum Tool { CARVE, RAISE, BRIDGE, SMOOTH, TUNNEL }
const TOOL_NAMES := ["Carve", "Raise", "Bridge", "Smooth", "Tunnel"]
const TOOL_COST := [3.0, 4.0, 0.9, 1.0, 1.1]  # per application (bridge, tunnel: per metre)

var game: Node
var camera: Camera3D
var focus := Vector3.ZERO
var yaw := 0.4
var pitch := -0.62
var distance := 46.0
var tool := Tool.CARVE
var radius := 2.5
var following := true
var sensitivity := 1.0  # set from the pause menu settings

var cursor: MeshInstance3D
var cursor_mat: StandardMaterial3D
var bridge_line: MeshInstance3D
var _hit := false
var _hit_pos := Vector3.ZERO
var _hit_normal := Vector3.UP
var _apply_t := 0.0
var _orbiting := false
var _bridge_start = null


func _ready() -> void:
	camera = Camera3D.new()
	camera.fov = 55.0
	camera.near = 0.1
	camera.far = 1500.0
	add_child(camera)
	camera.current = true

	cursor = MeshInstance3D.new()
	var sm := SphereMesh.new()
	sm.radius = 1.0
	sm.height = 2.0
	cursor.mesh = sm
	cursor_mat = StandardMaterial3D.new()
	cursor_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	cursor_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	cursor_mat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	cursor_mat.albedo_color = Color(0.5, 0.75, 1.0, 0.18)
	cursor_mat.no_depth_test = false
	cursor.material_override = cursor_mat
	cursor.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(cursor)

	bridge_line = MeshInstance3D.new()
	bridge_line.material_override = cursor_mat
	bridge_line.visible = false
	add_child(bridge_line)


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_RIGHT:
			_orbiting = mb.pressed
		elif mb.button_index == MOUSE_BUTTON_WHEEL_UP and mb.pressed:
			distance = maxf(10.0, distance * 0.9)
		elif mb.button_index == MOUSE_BUTTON_WHEEL_DOWN and mb.pressed:
			distance = minf(160.0, distance * 1.1)
		elif mb.button_index == MOUSE_BUTTON_LEFT and (tool == Tool.BRIDGE or tool == Tool.TUNNEL):
			if mb.pressed and _hit:
				_bridge_start = _hit_pos
			elif not mb.pressed and _bridge_start != null:
				if _hit:
					if tool == Tool.BRIDGE:
						_do_bridge(_bridge_start, _hit_pos)
					else:
						do_tunnel(_bridge_start, _hit_pos)
				_bridge_start = null
				bridge_line.visible = false
	elif event is InputEventMouseMotion and _orbiting:
		var mm := event as InputEventMouseMotion
		yaw -= mm.relative.x * 0.005 * sensitivity
		pitch = clampf(pitch - mm.relative.y * 0.004 * sensitivity, -1.45, -0.12)
	elif event is InputEventKey and event.pressed and not event.echo:
		var k := event as InputEventKey
		match k.keycode:
			KEY_1: tool = Tool.CARVE
			KEY_2: tool = Tool.RAISE
			KEY_3: tool = Tool.BRIDGE
			KEY_4: tool = Tool.SMOOTH
			KEY_5: tool = Tool.TUNNEL
			KEY_BRACKETLEFT: radius = maxf(1.5, radius - 0.5)
			KEY_BRACKETRIGHT: radius = minf(6.0, radius + 0.5)
			KEY_F: following = true


func _process(delta: float) -> void:
	# Pan
	var move := Vector3.ZERO
	if Input.is_key_pressed(KEY_W) or Input.is_key_pressed(KEY_UP): move.z -= 1
	if Input.is_key_pressed(KEY_S) or Input.is_key_pressed(KEY_DOWN): move.z += 1
	if Input.is_key_pressed(KEY_A) or Input.is_key_pressed(KEY_LEFT): move.x -= 1
	if Input.is_key_pressed(KEY_D) or Input.is_key_pressed(KEY_RIGHT): move.x += 1
	if Input.is_key_pressed(KEY_Q): yaw += delta * 1.5
	if Input.is_key_pressed(KEY_E): yaw -= delta * 1.5
	if move != Vector3.ZERO:
		following = false
		move = move.normalized().rotated(Vector3.UP, yaw) * distance * 0.9 * delta
		focus += move
	if following and game.pilgrims_alive() > 0:
		focus = focus.lerp(game.pilgrim_centroid(), clampf(delta * 1.5, 0, 1))
	# keep the focus on the ground
	var space := get_world_3d().direct_space_state
	var gy: float = game.world.surface_y(focus.x, focus.z, space)
	focus.y = lerpf(focus.y, gy, clampf(delta * 3.0, 0, 1))

	var dir := Vector3(0, 0, 1).rotated(Vector3.RIGHT, pitch).rotated(Vector3.UP, yaw)
	var want := focus - dir * -distance
	# don't let the camera sink into the mountain
	var cam_ground: float = game.world.surface_y(want.x, want.z, space)
	want.y = maxf(want.y, cam_ground + 3.0)
	camera.global_position = camera.global_position.lerp(want, clampf(delta * 6.0, 0, 1)) if camera.global_position != Vector3.ZERO else want
	camera.look_at(focus + Vector3(0, 1.5, 0), Vector3.UP)

	_update_cursor(space)
	_apply_t -= delta
	if Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT) and _hit and tool != Tool.BRIDGE and tool != Tool.TUNNEL and _apply_t <= 0.0:
		_apply_t = 0.12
		_apply_tool()
	if (tool == Tool.BRIDGE or tool == Tool.TUNNEL) and _bridge_start != null and _hit:
		_show_bridge_preview(_bridge_start, _hit_pos)


func _update_cursor(space: PhysicsDirectSpaceState3D) -> void:
	var mp := get_viewport().get_mouse_position()
	var from := camera.project_ray_origin(mp)
	var to := from + camera.project_ray_normal(mp) * 600.0
	var q := PhysicsRayQueryParameters3D.create(from, to, 1)
	var hit := space.intersect_ray(q)
	_hit = not hit.is_empty()
	cursor.visible = _hit and not game._args.has("shot")
	if _hit:
		_hit_pos = hit.position
		_hit_normal = hit.normal
		cursor.global_position = _hit_pos
		cursor.scale = Vector3.ONE * radius
		var c: Color = [Color(1.0, 0.5, 0.35, 0.2), Color(0.45, 1.0, 0.6, 0.2), Color(0.5, 0.75, 1.0, 0.2), Color(0.9, 0.9, 0.9, 0.15), Color(1.0, 0.75, 0.3, 0.2)][tool]
		if game.echo < TOOL_COST[tool]:
			c = Color(0.5, 0.5, 0.5, 0.1)
		cursor_mat.albedo_color = c


func _apply_tool() -> void:
	var cost: float = TOOL_COST[tool] * (radius / 2.5) * (radius / 2.5)
	if not game.spend_echo(cost):
		return
	match tool:
		Tool.CARVE:
			game.audio.sfx("rumble", -10.0, randf_range(0.85, 1.15))
			# carve slightly into the surface so repeated clicks tunnel along the view
			game.world.dig(_hit_pos - _hit_normal * radius * 0.35, radius)
			Fx.burst(game, "ef_parts_hit01.efkefc", _hit_pos, 0.05 * radius)
		Tool.RAISE:
			game.audio.sfx("grind", -10.0, randf_range(0.85, 1.15))
			game.world.raise(_hit_pos + _hit_normal * radius * 0.2, radius)
		Tool.SMOOTH:
			game.world.smooth(_hit_pos, radius * 1.4)
	game.on_terrain_edited(_hit_pos, radius * 1.5)
	# The mountain shrugs: shaping the ground under a shade throws it off.
	if tool == Tool.CARVE or tool == Tool.RAISE:
		for sh in get_tree().get_nodes_in_group("shade"):
			if (sh as Node3D).global_position.distance_to(_hit_pos) < radius + 1.5:
				game.on_shade_crushed(sh)
				sh.dissolve()


func _do_bridge(a: Vector3, b: Vector3) -> void:
	var length := a.distance_to(b)
	if length < 1.0:
		return
	var cost := length * TOOL_COST[Tool.BRIDGE]
	if not game.spend_echo(cost):
		return
	var pts := PackedVector3Array()
	var n := maxi(2, int(length / 1.5))
	for i in n + 1:
		var t := float(i) / n
		# a gentle arch, and set slightly below the click points so the deck is walkable
		var p := a.lerp(b, t) + Vector3(0, sin(t * PI) * length * 0.04 - 1.1, 0)
		pts.append(p)
	game.world.build_path(pts, 1.6)
	game.audio.sfx("grind", -4.0, 0.8)
	game.on_terrain_edited((a + b) * 0.5, length * 0.5 + 3.0)


## Tunnel: a walkable corridor carved from a to b. The floor follows the straight line between the
## two points, limited to a ~28 degree slope so pilgrims can climb it.
func do_tunnel(a: Vector3, b: Vector3) -> bool:
	var flat := Vector2(b.x - a.x, b.z - a.z).length()
	if flat < 1.0:
		return false
	var max_rise := flat * 0.53
	b.y = clampf(b.y, a.y - max_rise, a.y + max_rise)
	var length := a.distance_to(b)
	if not game.spend_echo(length * TOOL_COST[Tool.TUNNEL]):
		return false
	game.world.tool.mode = VoxelTool.MODE_REMOVE
	var n := maxi(2, int(length / 0.9))
	for i in n + 1:
		var p := a.lerp(b, float(i) / n)
		game.world.tool.do_sphere(p + Vector3(0, 1.45, 0), 1.6)
	Fx.burst(game, "ef_parts_hit01.efkefc", a, 0.1)
	game.audio.sfx("rumble", -3.0, 0.7)
	game.on_terrain_edited((a + b) * 0.5, length * 0.5 + 3.0)
	return true


func _show_bridge_preview(a: Vector3, b: Vector3) -> void:
	var im := ImmediateMesh.new()
	im.surface_begin(Mesh.PRIMITIVE_LINE_STRIP)
	var length := a.distance_to(b)
	for i in 21:
		var t := i / 20.0
		im.surface_add_vertex(a.lerp(b, t) + Vector3(0, sin(t * PI) * length * 0.04 + 0.3, 0))
	im.surface_end()
	bridge_line.mesh = im
	bridge_line.global_transform = Transform3D.IDENTITY
	bridge_line.visible = true
