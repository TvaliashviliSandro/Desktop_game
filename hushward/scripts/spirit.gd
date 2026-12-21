class_name Spirit
extends Node3D
## The player: the will of the mountain. A smooth orbiting camera rig and terrain-sculpting tools.
## Camera: right-drag orbit, middle-drag pan, WASD/arrows pan, Q/E rotate, wheel zoom, F follow.
## Tools: 1 Carve, 2 Raise, 4 Smooth (hold left mouse: soft continuous brushes);
##        3 Bridge, 5 Tunnel (press at one end, release at the other). [ ] brush size.

enum Tool { CARVE, RAISE, BRIDGE, SMOOTH, TUNNEL }
const TOOL_NAMES := ["Carve", "Raise", "Bridge", "Smooth", "Tunnel"]
## Echo per second for brushes (at radius 2.5), per metre for Bridge/Tunnel
const TOOL_COST := [9.0, 11.0, 0.9, 3.0, 1.1]
const TOOL_COLORS := [Color(1.0, 0.55, 0.35), Color(0.5, 1.0, 0.65), Color(0.55, 0.78, 1.0), Color(0.92, 0.92, 0.95), Color(1.0, 0.78, 0.35)]

var game: Node
var camera: Camera3D
var pivot: Node3D        # follows the smoothed focus, carries yaw
var tilt: Node3D         # carries pitch
var arm: SpringArm3D     # keeps the camera out of the rock, sliding smoothly

## Targets (input writes these); the rig eases toward them every frame.
var focus := Vector3.ZERO
var yaw := 0.4
var pitch := -0.55
var distance := 40.0
var _focus_s := Vector3.ZERO
var _yaw_s := 0.4
var _pitch_s := -0.55
var _dist_s := 40.0
var _ground_y := 0.0
var _rig_ready := false

var tool := Tool.CARVE
var radius := 2.5
var following := true
var sensitivity := 1.0  # set from the pause menu settings

var cursor: Decal
var cursor_glow: OmniLight3D
var preview: MeshInstance3D
var preview_mat: StandardMaterial3D
var _hit := false
var _hit_pos := Vector3.ZERO
var _hit_normal := Vector3.UP
var _orbiting := false
var _panning := false
var _bridge_start = null
var _sfx_t := 0.0
var _nav_t := 0.0
var _edit_acc := Vector3.ZERO
var _edit_n := 0


func _ready() -> void:
	pivot = Node3D.new()
	add_child(pivot)
	tilt = Node3D.new()
	pivot.add_child(tilt)
	arm = SpringArm3D.new()
	arm.collision_mask = 1
	var probe := SphereShape3D.new()
	probe.radius = 0.6
	arm.shape = probe
	arm.margin = 0.5
	tilt.add_child(arm)
	camera = Camera3D.new()
	camera.fov = 55.0
	camera.near = 0.1
	camera.far = 1600.0
	arm.add_child(camera)
	camera.current = true

	# Brush cursor: a soft ring projected onto the ground (Decal), plus a faint light.
	cursor = Decal.new()
	cursor.texture_albedo = _ring_texture()
	cursor.size = Vector3(5, 6, 5)
	cursor.upper_fade = 0.3
	cursor.lower_fade = 0.3
	cursor.emission_energy = 2.0
	cursor.texture_emission = cursor.texture_albedo
	add_child(cursor)
	cursor_glow = OmniLight3D.new()
	cursor_glow.light_energy = 0.6
	cursor_glow.omni_range = 4.0
	cursor_glow.shadow_enabled = false
	add_child(cursor_glow)

	preview_mat = StandardMaterial3D.new()
	preview_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	preview_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	preview_mat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	preview_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	preview_mat.vertex_color_use_as_albedo = true
	preview = MeshInstance3D.new()
	preview.material_override = preview_mat
	preview.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	preview.visible = false
	add_child(preview)


func _ring_texture() -> GradientTexture2D:
	var g := Gradient.new()
	g.offsets = PackedFloat32Array([0.0, 0.72, 0.86, 0.93, 1.0])
	g.colors = PackedColorArray([Color(1, 1, 1, 0.06), Color(1, 1, 1, 0.1), Color(1, 1, 1, 0.9), Color(1, 1, 1, 0.25), Color(1, 1, 1, 0)])
	var t := GradientTexture2D.new()
	t.gradient = g
	t.fill = GradientTexture2D.FILL_RADIAL
	t.fill_from = Vector2(0.5, 0.5)
	t.fill_to = Vector2(1.0, 0.5)
	t.width = 256
	t.height = 256
	return t


## Snap the rig to its targets (no easing), e.g. at start or after a restart.
func snap() -> void:
	_focus_s = focus
	_yaw_s = yaw
	_pitch_s = pitch
	_dist_s = distance
	_ground_y = focus.y
	_rig_ready = true


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		match mb.button_index:
			MOUSE_BUTTON_RIGHT:
				_orbiting = mb.pressed
			MOUSE_BUTTON_MIDDLE:
				_panning = mb.pressed
			MOUSE_BUTTON_WHEEL_UP:
				if mb.pressed:
					distance = maxf(8.0, distance * 0.88)
			MOUSE_BUTTON_WHEEL_DOWN:
				if mb.pressed:
					distance = minf(150.0, distance * 1.12)
			MOUSE_BUTTON_LEFT:
				if tool == Tool.BRIDGE or tool == Tool.TUNNEL:
					if mb.pressed and _hit:
						_bridge_start = _hit_pos
					elif not mb.pressed and _bridge_start != null:
						if _hit:
							if tool == Tool.BRIDGE:
								_do_bridge(_bridge_start, _hit_pos)
							else:
								do_tunnel(_bridge_start, _hit_pos)
						_bridge_start = null
						preview.visible = false
				elif not mb.pressed:
					_flush_edits()
	elif event is InputEventMouseMotion:
		var mm := event as InputEventMouseMotion
		if _orbiting:
			yaw -= mm.relative.x * 0.0045 * sensitivity
			pitch = clampf(pitch - mm.relative.y * 0.0035 * sensitivity, -1.35, -0.08)
		elif _panning:
			following = false
			var right := Vector3.RIGHT.rotated(Vector3.UP, _yaw_s)
			var fwd := Vector3.FORWARD.rotated(Vector3.UP, _yaw_s)
			focus += (-right * mm.relative.x + fwd * mm.relative.y) * _dist_s * 0.0022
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
	var space := get_world_3d().direct_space_state
	# --- keyboard pan / rotate (targets only)
	var move := Vector3.ZERO
	if Input.is_key_pressed(KEY_W) or Input.is_key_pressed(KEY_UP): move.z -= 1
	if Input.is_key_pressed(KEY_S) or Input.is_key_pressed(KEY_DOWN): move.z += 1
	if Input.is_key_pressed(KEY_A) or Input.is_key_pressed(KEY_LEFT): move.x -= 1
	if Input.is_key_pressed(KEY_D) or Input.is_key_pressed(KEY_RIGHT): move.x += 1
	if Input.is_key_pressed(KEY_Q): yaw += delta * 1.6
	if Input.is_key_pressed(KEY_E): yaw -= delta * 1.6
	if move != Vector3.ZERO:
		following = false
		focus += move.normalized().rotated(Vector3.UP, _yaw_s) * maxf(12.0, distance) * 0.8 * delta
	if following and game.pilgrims_alive() > 0:
		focus = game.pilgrim_centroid()
	else:
		# free camera: hold the focus on the ground, averaged over a few samples so it glides
		var sum := 0.0
		var n := 0
		for o in [Vector2.ZERO, Vector2(5, 0), Vector2(-5, 0), Vector2(0, 5), Vector2(0, -5)]:
			var g: float = game.world.ground_hit(focus.x + o.x, focus.z + o.y, space, focus.y + 80.0)
			if not is_nan(g):
				sum += g
				n += 1
		if n > 0:
			focus.y = sum / n

	# --- ease the rig toward the targets (frame-rate independent)
	if not _rig_ready:
		snap()
	var k_pos := 1.0 - exp(-delta * (3.5 if following else 9.0))
	var k_rot := 1.0 - exp(-delta * 12.0)
	var k_zoom := 1.0 - exp(-delta * 8.0)
	_focus_s = _focus_s.lerp(focus, k_pos)
	_ground_y = lerpf(_ground_y, _focus_s.y, 1.0 - exp(-delta * 2.5))  # height glides more slowly
	_yaw_s = lerp_angle(_yaw_s, yaw, k_rot)
	_pitch_s = lerpf(_pitch_s, pitch, k_rot)
	_dist_s = lerpf(_dist_s, distance, k_zoom)

	pivot.global_position = Vector3(_focus_s.x, _ground_y + 1.5, _focus_s.z)
	pivot.rotation = Vector3(0, _yaw_s, 0)
	tilt.rotation = Vector3(_pitch_s, 0, 0)
	arm.spring_length = _dist_s

	_update_cursor(space)
	if Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT) and _hit and tool != Tool.BRIDGE and tool != Tool.TUNNEL:
		_brush(delta)
	if (tool == Tool.BRIDGE or tool == Tool.TUNNEL) and _bridge_start != null and _hit:
		_show_preview(_bridge_start, _hit_pos)
	_nav_t -= delta
	if _edit_n > 0 and _nav_t <= 0.0:
		_flush_edits()


func _update_cursor(space: PhysicsDirectSpaceState3D) -> void:
	var mp := get_viewport().get_mouse_position()
	var from := camera.project_ray_origin(mp)
	var to := from + camera.project_ray_normal(mp) * 800.0
	var q := PhysicsRayQueryParameters3D.create(from, to, 1)
	var hit := space.intersect_ray(q)
	_hit = not hit.is_empty()
	var show: bool = _hit and not game._args.has("shot")
	cursor.visible = show
	cursor_glow.visible = show
	if not _hit:
		return
	_hit_pos = hit.position
	_hit_normal = hit.normal
	var r := radius if (tool != Tool.BRIDGE and tool != Tool.TUNNEL) else 1.6
	cursor.global_position = _hit_pos
	cursor.size = Vector3(r * 2.2, r * 2.0 + 2.0, r * 2.2)
	var c: Color = TOOL_COLORS[tool]
	if game.echo < 1.0:
		c = Color(0.5, 0.5, 0.55)
	cursor.modulate = c
	cursor_glow.light_color = c
	cursor_glow.global_position = _hit_pos + _hit_normal * 1.2


## Soft, continuous sculpting while the mouse is held. Small strength each frame, falloff to the
## edge of the brush (VoxelTool.grow_sphere), a light smoothing pass, and a lower SDF scale: no
## blocky craters or blobs.
func _brush(delta: float) -> void:
	var scale_r := (radius / 2.5) * (radius / 2.5)
	var cost: float = TOOL_COST[tool] * scale_r * delta
	if not game.spend_echo(cost):
		return
	var vt: VoxelToolTerrain = game.world.tool
	vt.sdf_scale = 0.5
	match tool:
		Tool.CARVE:
			# grow_sphere: soft falloff to the brush edge (no extra smoothing: near cliffs a blur
			# pass pulled the cliff into the hole and filled it)
			vt.mode = VoxelTool.MODE_REMOVE
			vt.grow_sphere(_hit_pos, radius, 3.0 * delta)
			_throttled_sfx("rumble", -14.0)
			if randf() < delta * 4.0:
				Fx.burst(game, "ef_parts_hit01.efkefc", _hit_pos, 0.04 * radius)
		Tool.RAISE:
			vt.mode = VoxelTool.MODE_ADD
			vt.grow_sphere(_hit_pos, radius, 3.0 * delta)
			_throttled_sfx("grind", -14.0)
		Tool.SMOOTH:
			vt.smooth_sphere(_hit_pos, radius * 1.3, 2)
	_edit_acc += _hit_pos
	_edit_n += 1
	# The mountain shrugs: shaping the ground under a shade throws it off.
	if tool == Tool.CARVE or tool == Tool.RAISE:
		for sh in get_tree().get_nodes_in_group("shade"):
			if not sh.dying and (sh as Node3D).global_position.distance_to(_hit_pos) < radius + 1.5:
				game.on_shade_crushed(sh)
				sh.dissolve()


## Tell the game (navmesh, boulders) about the edits, at most ~4 times a second while sculpting.
func _flush_edits() -> void:
	if _edit_n == 0:
		return
	var c := _edit_acc / _edit_n
	game.on_terrain_edited(c, radius * 2.5)
	_edit_acc = Vector3.ZERO
	_edit_n = 0
	_nav_t = 0.25


func _throttled_sfx(name: String, db: float) -> void:
	_sfx_t -= get_process_delta_time()
	if _sfx_t <= 0.0:
		_sfx_t = 0.35
		game.audio.sfx(name, db, randf_range(0.85, 1.15))


## Bridge: a walkable deck with a gentle arch: a thick path, its top shaved flat, then smoothed.
func _do_bridge(a: Vector3, b: Vector3) -> void:
	var length := a.distance_to(b)
	if length < 1.0:
		return
	if not game.spend_echo(length * TOOL_COST[Tool.BRIDGE]):
		return
	var vt: VoxelToolTerrain = game.world.tool
	vt.sdf_scale = 0.5
	var n := maxi(3, int(length / 1.0))
	var deck := PackedVector3Array()
	var radii := PackedFloat32Array()
	for i in n + 1:
		var t := float(i) / n
		deck.append(_bridge_point(a, b, t) + Vector3(0, -1.0, 0))
		radii.append(1.6 if i != 0 and i != n else 1.9)
	vt.mode = VoxelTool.MODE_ADD
	vt.do_path(deck, radii)
	# shave the top so the deck is flat enough to walk (removes the tube's crown)
	var shave := PackedVector3Array()
	var shave_r := PackedFloat32Array()
	for i in range(1, n):
		shave.append(_bridge_point(a, b, float(i) / n) + Vector3(0, 1.7, 0))
		shave_r.append(1.6)
	if shave.size() >= 2:
		vt.mode = VoxelTool.MODE_REMOVE
		vt.do_path(shave, shave_r)
	for i in n + 1:
		vt.smooth_sphere(_bridge_point(a, b, float(i) / n), 2.2, 1)
	game.audio.sfx("grind", -4.0, 0.8)
	game.on_terrain_edited((a + b) * 0.5, length * 0.5 + 3.0)


func _bridge_point(a: Vector3, b: Vector3, t: float) -> Vector3:
	return a.lerp(b, t) + Vector3(0, sin(t * PI) * a.distance_to(b) * 0.04, 0)


## Tunnel: a smooth walkable corridor carved from a to b (max ~28 degrees so pilgrims can climb it).
func do_tunnel(a: Vector3, b: Vector3) -> bool:
	var flat := Vector2(b.x - a.x, b.z - a.z).length()
	if flat < 1.0:
		return false
	var max_rise := flat * 0.53
	b.y = clampf(b.y, a.y - max_rise, a.y + max_rise)
	var length := a.distance_to(b)
	if not game.spend_echo(length * TOOL_COST[Tool.TUNNEL]):
		return false
	var vt: VoxelToolTerrain = game.world.tool
	vt.sdf_scale = 0.5
	var n := maxi(3, int(length / 1.5))
	var pts := PackedVector3Array()
	var radii := PackedFloat32Array()
	for i in n + 1:
		pts.append(a.lerp(b, float(i) / n) + Vector3(0, 1.45, 0))
		radii.append(1.7)
	vt.mode = VoxelTool.MODE_REMOVE
	vt.do_path(pts, radii)
	# a flatter floor: carve a second, lower and wider pass, then smooth
	var floor_pts := PackedVector3Array()
	var floor_r := PackedFloat32Array()
	for i in n + 1:
		floor_pts.append(a.lerp(b, float(i) / n) + Vector3(0, 0.95, 0))
		floor_r.append(1.3)
	vt.do_path(floor_pts, floor_r)
	for i in n + 1:
		vt.smooth_sphere(a.lerp(b, float(i) / n) + Vector3(0, 1.2, 0), 2.4, 1)
	Fx.burst(game, "ef_parts_hit01.efkefc", a, 0.1)
	game.audio.sfx("rumble", -3.0, 0.7)
	game.on_terrain_edited((a + b) * 0.5, length * 0.5 + 3.0)
	return true


## A glowing ribbon showing where the bridge or tunnel will go.
func _show_preview(a: Vector3, b: Vector3) -> void:
	var im := ImmediateMesh.new()
	im.surface_begin(Mesh.PRIMITIVE_TRIANGLE_STRIP)
	var c: Color = TOOL_COLORS[tool]
	var side := (b - a).cross(Vector3.UP).normalized() * 1.2
	if side == Vector3.ZERO:
		side = Vector3.RIGHT * 1.2
	var steps := 24
	for i in steps + 1:
		var t := float(i) / steps
		var p := (_bridge_point(a, b, t) if tool == Tool.BRIDGE else a.lerp(b, t)) + Vector3(0, 0.35, 0)
		var alpha := 0.35 * sin(t * PI) + 0.1
		im.surface_set_color(Color(c.r, c.g, c.b, alpha))
		im.surface_add_vertex(p - side)
		im.surface_set_color(Color(c.r, c.g, c.b, alpha))
		im.surface_add_vertex(p + side)
	im.surface_end()
	preview.mesh = im
	preview.global_transform = Transform3D.IDENTITY
	preview.visible = true
