class_name Spirit
extends Node3D
## The player: the will of the mountain. A smooth orbiting camera rig and terrain-sculpting tools.
## Camera: right-drag orbit, middle-drag pan, WASD/arrows pan, Q/E rotate, wheel zoom, F follow.
## Tools: 1 Carve, 2 Raise, 4 Smooth (hold left mouse: soft continuous brushes);
##        3 Bridge, 5 Tunnel (press at one end, release at the other). [ ] brush size.

enum Tool { CARVE, RAISE, BRIDGE, SMOOTH, TUNNEL, LANTERN, STAIRS, FLATTEN }
const TOOL_NAMES := ["Carve", "Raise", "Bridge", "Smooth", "Tunnel", "Lantern", "Stairs", "Flatten"]
## Echo per cubic metre actually moved (brushes), per metre (Bridge/Tunnel), per lantern
const TOOL_COST := [0.3, 0.35, 0.9, 0.2, 1.1, 5.0, 1.0, 0.25]
const TOOL_COLORS := [Color(1.0, 0.55, 0.35), Color(0.5, 1.0, 0.65), Color(0.55, 0.78, 1.0), Color(0.92, 0.92, 0.95), Color(1.0, 0.78, 0.35), Color(1.0, 0.86, 0.5), Color(0.8, 0.65, 1.0), Color(0.6, 0.9, 0.95)]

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
var follow_target: Node3D = null  # a single pilgrim to follow (click one); null = the whole group
var sensitivity := 1.0  # set from the pause menu settings

var cursor: Decal
var cursor_glow: OmniLight3D
var preview: MeshInstance3D
var preview_mat: StandardMaterial3D
var cost_label: Label3D
var _undo: Array[Dictionary] = []  # last edits: {tiles: [[origin, buf]], cost, center, r}
var _flat_y := 0.0  # Flatten: the height where the stroke began
## Touch (extras/touch_controls.gd): while two or more fingers are down the camera moves and nothing is edited.
var touch_block := false
## Move mode (phones start in it): dragging only moves the camera; nothing on the mountain changes.
## Picking a tool in the tool bar leaves Move mode; the Move button returns to it.
var nav_mode := false
## On touch screens a brush waits this long after the finger lands, so a camera gesture never digs a hole.
var touch_hold := 0.15 if DisplayServer.is_touchscreen_available() else 0.0
var _press_age := 0.0
var _stroke: Dictionary = {}  # brush stroke being recorded (mouse held)
const TILE := 8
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
	# (no emission texture: its white RGB lit the whole projection box as a big glowing blob)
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

	# live length + cost while dragging a Bridge or Tunnel
	cost_label = Label3D.new()
	cost_label.font_size = 56
	cost_label.outline_size = 14
	cost_label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	cost_label.no_depth_test = true
	cost_label.fixed_size = true
	cost_label.pixel_size = 0.0006
	cost_label.visible = false
	add_child(cost_label)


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
				if touch_block:
					return  # a two-finger camera gesture is in progress
				if mb.pressed and _click_pilgrim(mb.position):
					get_viewport().set_input_as_handled()
					return
				if nav_mode:
					return  # Move mode: look, never shape
				if tool == Tool.BRIDGE or tool == Tool.TUNNEL or tool == Tool.STAIRS:
					if mb.pressed and _hit:
						_bridge_start = _hit_pos
					elif not mb.pressed and _bridge_start != null:
						if _hit:
							if tool == Tool.BRIDGE:
								_do_bridge(_bridge_start, _hit_pos)
							elif tool == Tool.STAIRS:
								do_stairs(_bridge_start, _hit_pos)
							else:
								do_tunnel(_bridge_start, _hit_pos)
						_bridge_start = null
						preview.visible = false
				elif tool == Tool.LANTERN:
					if mb.pressed and _hit:
						var i: int = game.guides.lantern_near(_hit_pos, 2.0)
						if i >= 0:
							game.guides.remove(i)
						else:
							game.guides.place(_hit_pos)
				elif mb.pressed:
					_flat_y = _hit_pos.y
					_stroke = {"tiles": [], "saved": {}, "cost": 0.0, "center": Vector3.ZERO, "r": radius * 2.0}
				else:
					_flush_edits()
					if not _stroke.is_empty() and not _stroke.tiles.is_empty():
						_undo.append({"tiles": _stroke.tiles, "cost": _stroke.cost, "center": _stroke.center, "r": _stroke.r})
						if _undo.size() > 8:
							_undo.pop_front()
					_stroke = {}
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
			KEY_6: tool = Tool.LANTERN
			KEY_7: tool = Tool.STAIRS
			KEY_8: tool = Tool.FLATTEN
			KEY_BRACKETLEFT: radius = maxf(1.5, radius - 0.5)
			KEY_BRACKETRIGHT: radius = minf(6.0, radius + 0.5)
			KEY_F:
				following = true
				follow_target = null
			KEY_Z:
				if k.ctrl_pressed:
					undo_last()


func _process(delta: float) -> void:
	var space := get_world_3d().direct_space_state
	delta = delta / maxf(Engine.time_scale, 0.01)  # the camera moves in real time, whatever the game speed
	# --- keyboard pan / rotate / fly (targets only)
	var move := Vector3.ZERO
	if Input.is_key_pressed(KEY_W) or Input.is_key_pressed(KEY_UP): move.z -= 1
	if Input.is_key_pressed(KEY_S) or Input.is_key_pressed(KEY_DOWN): move.z += 1
	if Input.is_key_pressed(KEY_A) or Input.is_key_pressed(KEY_LEFT): move.x -= 1
	if Input.is_key_pressed(KEY_D) or Input.is_key_pressed(KEY_RIGHT): move.x += 1
	if Input.is_key_pressed(KEY_Q): yaw += delta * 1.6
	if Input.is_key_pressed(KEY_E): yaw -= delta * 1.6
	var lift := 0.0
	if Input.is_key_pressed(KEY_SHIFT) or Input.is_key_pressed(KEY_PAGEUP): lift += 1.0
	# Ctrl flies down, but not while it is part of Ctrl+Z (undo)
	if (Input.is_key_pressed(KEY_CTRL) and not Input.is_key_pressed(KEY_Z)) or Input.is_key_pressed(KEY_PAGEDOWN): lift -= 1.0
	if move != Vector3.ZERO or lift != 0.0:
		following = false
		follow_target = null
		focus += move.normalized().rotated(Vector3.UP, _yaw_s) * maxf(12.0, distance) * 0.8 * delta
		focus.y += lift * maxf(8.0, distance * 0.5) * delta
	if following:
		if follow_target and is_instance_valid(follow_target) and follow_target.is_alive():
			focus = follow_target.global_position
		elif game.pilgrims_alive() > 0:
			follow_target = null
			focus = game.pilgrim_centroid()
	# free camera: anywhere, but the focus never goes into the mountain
	# look for ground just below the focus only, so flying under a bridge or overhang doesn't pop it on top
	var g: float = game.world.ground_hit(focus.x, focus.z, space, focus.y + 1.0)
	if not is_nan(g) and focus.y < g + 0.5:
		focus.y = g + 0.5
	# never inside the rock (flying down into a hill, or panning into a slope): rise to open air
	var tries := 0
	while tries < 120 and game.world.tool.get_voxel_f(Vector3i((focus + Vector3.UP * 0.5).floor())) < 0.0:
		focus.y += 0.5
		tries += 1

	# --- ease the rig toward the targets (frame-rate independent, real time)
	if not _rig_ready:
		snap()
	var k_pos := 1.0 - exp(-delta * (3.5 if following else 9.0))
	var k_rot := 1.0 - exp(-delta * 12.0)
	var k_zoom := 1.0 - exp(-delta * 8.0)
	_focus_s = _focus_s.lerp(focus, k_pos)
	_ground_y = _focus_s.y
	_yaw_s = lerp_angle(_yaw_s, yaw, k_rot)
	_pitch_s = lerpf(_pitch_s, pitch, k_rot)
	_dist_s = lerpf(_dist_s, distance, k_zoom)

	pivot.global_position = Vector3(_focus_s.x, _ground_y + 1.5, _focus_s.z)
	pivot.rotation = Vector3(0, _yaw_s, 0)
	tilt.rotation = Vector3(_pitch_s, 0, 0)
	arm.spring_length = _dist_s

	_update_cursor(space)
	_press_age = _press_age + delta if Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT) else 0.0
	if Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT) and not touch_block and not _stroke.is_empty() and _press_age >= touch_hold and _hit and ((tool <= Tool.SMOOTH and tool != Tool.BRIDGE) or tool == Tool.FLATTEN):
		_brush(delta)
	if (tool == Tool.BRIDGE or tool == Tool.TUNNEL or tool == Tool.STAIRS) and _bridge_start != null and _hit:
		_show_preview(_bridge_start, _hit_pos)
	elif not (tool == Tool.CARVE or tool == Tool.RAISE or tool == Tool.FLATTEN):
		cost_label.visible = false
	_nav_t -= delta
	if _edit_n > 0 and _nav_t <= 0.0:
		_flush_edits()


## Clicking a pilgrim focuses the camera on them and follows them (F returns to the group).
func _click_pilgrim(mp: Vector2) -> bool:
	var from := camera.project_ray_origin(mp)
	var to := from + camera.project_ray_normal(mp) * 400.0
	var q := PhysicsRayQueryParameters3D.create(from, to, 1 | 2)
	var hit := get_world_3d().direct_space_state.intersect_ray(q)
	var best: Node3D = null
	if not hit.is_empty() and hit.collider is Pilgrim:
		best = hit.collider
	else:
		# a little forgiving: nearest pilgrim to the ray within 1 m
		var bd := 1.0
		for p in game.pilgrims:
			if not p.is_alive():
				continue
			var c: Vector3 = p.global_position + Vector3.UP * 0.9
			var t := (c - from).dot((to - from).normalized())
			if t <= 0.0:
				continue
			var d := c.distance_to(from + (to - from).normalized() * t)
			if d < bd and (hit.is_empty() or t < from.distance_to(hit.position) + 1.0):
				bd = d
				best = p
	if best == null:
		return false
	follow_target = best
	following = true
	distance = minf(distance, 22.0)
	game.hud.message("Following %s. F to follow the whole group." % best.display_name, 2.5)
	return true


func _update_cursor(space: PhysicsDirectSpaceState3D) -> void:
	var mp := get_viewport().get_mouse_position()
	var from := camera.project_ray_origin(mp)
	var to := from + camera.project_ray_normal(mp) * 800.0
	var q := PhysicsRayQueryParameters3D.create(from, to, 1)
	var hit := space.intersect_ray(q)
	_hit = not hit.is_empty()
	var show: bool = _hit and not game._args.has("shot") and not nav_mode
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
	# brush preview: what a full stroke here would cost (half a sphere of ground moved)
	if (tool == Tool.CARVE or tool == Tool.RAISE or tool == Tool.FLATTEN) and _bridge_start == null and not game._args.has("shot"):
		var full: float = (2.0 / 3.0) * PI * radius * radius * radius * TOOL_COST[tool]
		cost_label.text = "~%d Echo for a full %s" % [ceili(full), ["bowl", "dome", "", "", "", "", "", "flat"][tool]]
		cost_label.modulate = TOOL_COLORS[tool].lightened(0.25) if game.echo >= full else Color(1.0, 0.55, 0.45)
		cost_label.global_position = _hit_pos + Vector3(0, radius + 1.2, 0)
		cost_label.visible = not Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT)


## Sculpting while the mouse is held. Each frame the ground eases toward a full sphere: a dome
## (Raise, centred a little below the surface) or a bowl (Carve, a little above), so strokes come
## out round, never pointy, and Raise also fills the downhill side of a slope. Echo is charged
## only for the ground that actually changed (measured before/after), never for nothing.
func _brush(delta: float) -> void:
	if game.echo < 0.3:
		return
	var vt: VoxelToolTerrain = game.world.tool
	vt.sdf_scale = 0.5
	_save_tiles(_hit_pos, radius * 1.4)
	var before := _solid_count(_hit_pos, radius)
	match tool:
		Tool.CARVE:
			vt.mode = VoxelTool.MODE_REMOVE
			vt.sdf_strength = clampf(delta * 3.0, 0.0, 1.0)
			vt.do_sphere(_hit_pos + _hit_normal * radius * 0.3, radius)
			_throttled_sfx("rumble", -14.0)
			if randf() < delta * 4.0:
				Fx.burst(game, "ef_parts_hit01.efkefc", _hit_pos, 0.04 * radius)
		Tool.RAISE:
			vt.mode = VoxelTool.MODE_ADD
			vt.sdf_strength = clampf(delta * 3.0, 0.0, 1.0)
			vt.do_sphere(_hit_pos - _hit_normal * radius * 0.3, radius)
			if game.dangers.is_inside_tree():
				game.dangers.on_edit(_hit_pos, radius, true)  # raising shores up cracked ledges
			_throttled_sfx("grind", -14.0)
		Tool.SMOOTH:
			vt.smooth_sphere(_hit_pos, radius * 1.3, 2)
		Tool.FLATTEN:
			# fill below the plane where the stroke began, shave above it
			var c := Vector3(_hit_pos.x, _flat_y, _hit_pos.z)
			vt.sdf_strength = clampf(delta * 4.0, 0.0, 1.0)
			vt.mode = VoxelTool.MODE_ADD
			vt.do_sphere(c - Vector3(0, radius * 1.6, 0), radius * 1.6)
			vt.mode = VoxelTool.MODE_REMOVE
			vt.do_sphere(c + Vector3(0, radius * 1.65, 0), radius * 1.6)
			_throttled_sfx("grind", -16.0)
	vt.sdf_strength = 1.0
	var moved: float = absf(_solid_count(_hit_pos, radius) - before) * _cell_volume(radius)
	if moved > 0.0:
		var c: float = minf(game.echo, moved * TOOL_COST[tool])
		game.spend_echo(c)
		if not _stroke.is_empty():
			_stroke.cost += c
			_stroke.center = _hit_pos
	game.unbury(_hit_pos, radius)
	_edit_acc += _hit_pos
	_edit_n += 1
	# The mountain shrugs: shaping the ground under a shade throws it off.
	if tool == Tool.CARVE or tool == Tool.RAISE:
		for sh in get_tree().get_nodes_in_group("shade"):
			if not sh.dying and (sh as Node3D).global_position.distance_to(_hit_pos) < radius + 1.5:
				game.on_shade_crushed(sh)
				sh.dissolve()


const SAMPLES := 7

## How many sample points in the brush's box are solid rock (voxel SDF < 0).
func _solid_count(c: Vector3, r: float) -> int:
	var vt: VoxelToolTerrain = game.world.tool
	var ext := r * 1.35
	var step := ext * 2.0 / SAMPLES
	var n := 0
	for i in SAMPLES:
		for j in SAMPLES:
			for k in SAMPLES:
				var p := c + Vector3(-ext + (i + 0.5) * step, -ext + (j + 0.5) * step, -ext + (k + 0.5) * step)
				if vt.get_voxel_f(Vector3i(p.floor())) < 0.0:
					n += 1
	return n


func _cell_volume(r: float) -> float:
	var step := r * 1.35 * 2.0 / SAMPLES
	return step * step * step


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
	_snapshot(a, b, length * TOOL_COST[Tool.BRIDGE])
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


## Save (once) every 8 m tile of ground an edit is about to touch, so Ctrl+Z can restore it.
func _save_tiles(center: Vector3, r: float, rec: Dictionary = {}) -> void:
	var target := rec if not rec.is_empty() else _stroke
	if target.is_empty():
		return
	var lo := Vector3i(((center - Vector3.ONE * r) / TILE).floor())
	var hi := Vector3i(((center + Vector3.ONE * r) / TILE).floor())
	for x in range(lo.x, hi.x + 1):
		for y in range(lo.y, hi.y + 1):
			for z in range(lo.z, hi.z + 1):
				var key := Vector3i(x, y, z)
				if target.saved.has(key):
					continue
				target.saved[key] = true
				var buf := VoxelBuffer.new()
				buf.create(TILE, TILE, TILE)
				game.world.tool.copy(key * TILE, buf, 1 << WorldTerrain.CHANNEL_SDF)
				target.tiles.append([key * TILE, buf])


## Remember the ground a Bridge/Tunnel is about to change.
func _snapshot(a: Vector3, b: Vector3, cost: float) -> void:
	var rec := {"tiles": [], "saved": {}, "cost": cost, "center": (a + b) * 0.5, "r": a.distance_to(b) * 0.5 + 4.0}
	var n := maxi(1, int(a.distance_to(b) / 4.0))
	for i in n + 1:
		_save_tiles(a.lerp(b, float(i) / n) + Vector3(0, 1.0, 0), 4.5, rec)
	_undo.append({"tiles": rec.tiles, "cost": cost, "center": rec.center, "r": rec.r})
	if _undo.size() > 8:
		_undo.pop_front()


## Drop the edit in progress (a second finger landed): put the ground back and return its Echo.
func cancel_stroke() -> void:
	_flush_edits()
	if not _stroke.is_empty() and not _stroke.tiles.is_empty():
		_undo.append({"tiles": _stroke.tiles, "cost": _stroke.cost, "center": _stroke.center, "r": _stroke.r})
		var u: Dictionary = _undo.pop_back()
		for t in u.tiles:
			game.world.tool.paste(t[0], t[1], 1 << WorldTerrain.CHANNEL_SDF)
		game.echo = minf(game.echo_max, game.echo + float(u.cost))
		game.on_terrain_edited(u.center, u.r)
	_stroke = {}
	_bridge_start = null
	preview.visible = false


func undo_last() -> void:
	if _undo.is_empty():
		game.hud.message("Nothing to undo.", 1.5)
		return
	var u: Dictionary = _undo.pop_back()
	for t in u.tiles:
		game.world.tool.paste(t[0], t[1], 1 << WorldTerrain.CHANNEL_SDF)
	game.echo = minf(game.echo_max, game.echo + float(u.cost))
	game.on_terrain_edited(u.center, u.r)
	game.hud.message("Undone. %d Echo returned." % int(u.cost), 2.0)


## Stairs: drag from the bottom to the top. Builds a stepped ramp (0.45 m steps, ~1.3 m wide) and
## cuts headroom through any rock in the way, so pilgrims can climb it.
func do_stairs(a: Vector3, b: Vector3) -> bool:
	var flat := Vector2(b.x - a.x, b.z - a.z).length()
	if flat < 1.0:
		return false
	b.y = clampf(b.y, a.y - flat * 1.1, a.y + flat * 1.1)  # at most ~48 degrees overall
	var length := a.distance_to(b)
	var cost: float = length * TOOL_COST[Tool.STAIRS]
	if not game.spend_echo(cost):
		return false
	_snapshot(a, b, cost)
	var vt: VoxelToolTerrain = game.world.tool
	vt.sdf_scale = 0.5
	vt.sdf_strength = 1.0
	var rise := b.y - a.y
	var n := maxi(2, ceili(absf(rise) / 0.45))
	var dir := Vector3(b.x - a.x, 0, b.z - a.z) / float(n)
	# all treads first, then all headroom, so later steps don't refill earlier headroom
	vt.mode = VoxelTool.MODE_ADD
	for i in n:
		var top := a.y + rise * float(i + 1) / n
		var c := Vector3(a.x, 0, a.z) + dir * (i + 0.5)
		vt.do_path(PackedVector3Array([Vector3(c.x, top - 1.1, c.z) - dir * 0.45, Vector3(c.x, top - 1.1, c.z) + dir * 0.45]), PackedFloat32Array([1.05, 1.05]))
	vt.mode = VoxelTool.MODE_REMOVE
	for i in n:
		var top := a.y + rise * float(i + 1) / n
		var c := Vector3(a.x, 0, a.z) + dir * (i + 0.5)
		vt.do_path(PackedVector3Array([Vector3(c.x, top + 1.5, c.z) - dir * 0.4, Vector3(c.x, top + 1.5, c.z) + dir * 0.4]), PackedFloat32Array([1.2, 1.2]))
	game.audio.sfx("grind", -4.0, 1.1)
	game.on_terrain_edited((a + b) * 0.5, length * 0.5 + 3.0)
	return true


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
	_snapshot(a, b, length * TOOL_COST[Tool.TUNNEL])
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
	var length := a.distance_to(b)
	if tool == Tool.STAIRS:
		var fl := Vector2(b.x - a.x, b.z - a.z).length()
		var b3 := b
		b3.y = clampf(b.y, a.y - fl * 1.1, a.y + fl * 1.1)
		length = a.distance_to(b3)
	if tool == Tool.TUNNEL:
		var flat := Vector2(b.x - a.x, b.z - a.z).length()
		var b2 := b
		b2.y = clampf(b.y, a.y - flat * 0.53, a.y + flat * 0.53)
		length = a.distance_to(b2)
	var cost: float = length * TOOL_COST[tool]
	var ok: bool = game.echo >= cost
	cost_label.text = "%d m  ·  %d Echo%s" % [roundi(length), ceili(cost), "" if ok else "  (not enough)"]
	cost_label.modulate = TOOL_COLORS[tool].lightened(0.2) if ok else Color(1.0, 0.4, 0.35)
	cost_label.global_position = b + Vector3(0, 2.2, 0)
	cost_label.visible = true
