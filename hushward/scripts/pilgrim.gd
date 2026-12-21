class_name Pilgrim
extends CharacterBody3D
## An autonomous lantern-bearer. The player never controls them directly.
## Pathfinding: NavigationAgent3D on a Recast navmesh baked from the voxel terrain.
## Brain: a small utility-driven state machine with fatigue, fear and the Hush.

signal arrived(p: Pilgrim)
signal lost(p: Pilgrim)
signal stuck_changed(p: Pilgrim, is_stuck: bool)

enum State { WALK, REST, STUCK, FLEE, SING, WAIT, QUIETED }

const GRAVITY := 18.0
const NAMES := ["Ilse", "Toma", "Varo", "Nadi", "Ossian", "Mirel", "Kesh", "Aune", "Brann",
	"Liv", "Corra", "Edda", "Fenn", "Hale", "Iro", "Jona", "Sela", "Ruun", "Tavi", "Wren"]

var game: Node  # main.gd
var display_name := ""
var state := State.WAIT
var speed := 2.6
var courage := 0.6
var stamina_max := 100.0
var stamina := 100.0
var fear := 0.0
var quiet := 0.0           # 0 = fine, 1 = taken by the Hush
var lantern_color := Color(1.0, 0.68, 0.32)
var target := Vector3.ZERO
var target_offset := Vector3.ZERO
var stuck := false

var agent: NavigationAgent3D
var lantern: OmniLight3D
var lantern_mesh: MeshInstance3D
var body_pivot: Node3D
var cloak: MeshInstance3D
var head: MeshInstance3D
var foot_l: MeshInstance3D
var foot_r: MeshInstance3D
var staff: Node3D
var marker: Label3D
var rig: Node3D  # OzzPilgrimRig (ozz-animation) when the extension is present

var _repath_t := 0.0
var _walk_phase := 0.0
var _no_progress_t := 0.0
var _last_progress_pos := Vector3.ZERO
var _flicker_t := 0.0
var _safe_velocity := Vector3.ZERO
var _rest_t := 0.0
var _fall_start_y := 0.0
var _safety_t := 0.0
var _refusing := false
var _waiting := false
var _air_t := 0.0
var _last_safe := Vector3.ZERO


## Robe, hood, trim, height (0..1). Muted, dyed-wool colours that stay distinct by lantern light.
const LOOKS := [
	[Color(0.42, 0.12, 0.1), Color(0.3, 0.08, 0.07), Color(0.75, 0.6, 0.32), 0.7],    # madder red
	[Color(0.5, 0.38, 0.14), Color(0.38, 0.28, 0.1), Color(0.3, 0.2, 0.1), 0.35],      # ochre
	[Color(0.16, 0.26, 0.17), Color(0.11, 0.18, 0.12), Color(0.62, 0.55, 0.36), 0.9],  # moss green
	[Color(0.16, 0.22, 0.36), Color(0.1, 0.14, 0.25), Color(0.7, 0.72, 0.75), 0.5],    # slate blue
	[Color(0.3, 0.15, 0.3), Color(0.2, 0.1, 0.2), Color(0.8, 0.65, 0.4), 0.2],         # plum
	[Color(0.62, 0.58, 0.5), Color(0.48, 0.44, 0.38), Color(0.32, 0.24, 0.16), 0.6],   # undyed wool
	[Color(0.12, 0.12, 0.13), Color(0.07, 0.07, 0.08), Color(0.72, 0.18, 0.12), 1.0],  # black, red trim
	[Color(0.35, 0.3, 0.12), Color(0.25, 0.22, 0.08), Color(0.2, 0.35, 0.3), 0.1],     # olive
	[Color(0.18, 0.32, 0.36), Color(0.12, 0.22, 0.25), Color(0.85, 0.75, 0.5), 0.8],   # teal
	[Color(0.45, 0.25, 0.15), Color(0.33, 0.17, 0.1), Color(0.9, 0.85, 0.7), 0.4],     # rust
]
var _look_index := 0

enum Role { WANDERER, LAMPBEARER, SCOUT, ELDER, CHILD }
const ROLE_NAMES := ["Wanderer", "Lampbearer", "Scout", "Elder", "Child"]
var role := Role.WANDERER
var name_label: Label3D


func setup(p_game: Node, rng: RandomNumberGenerator, index: int) -> void:
	game = p_game
	_look_index = index
	# the first four of every group have a role; the rest are wanderers
	role = [Role.LAMPBEARER, Role.SCOUT, Role.ELDER, Role.CHILD, Role.WANDERER, Role.WANDERER][index % 6]
	match role:
		Role.SCOUT:
			speed *= 1.25
			courage = maxf(courage, 0.85)
		Role.ELDER:
			speed *= 0.8
			stamina_max *= 0.8
			stamina = stamina_max
		Role.CHILD:
			courage = minf(courage, 0.35)
		Role.LAMPBEARER:
			courage = maxf(courage, 0.7)
	display_name = NAMES[index % NAMES.size()]
	speed = rng.randf_range(2.2, 3.0)
	courage = rng.randf_range(0.3, 1.0)
	stamina_max = rng.randf_range(80.0, 130.0)
	stamina = stamina_max
	target_offset = Vector3(rng.randf_range(-1.8, 1.8), 0, rng.randf_range(-1.8, 1.8))
	lantern_color = Color.from_hsv(rng.randf_range(0.06, 0.11), rng.randf_range(0.55, 0.75), 1.0)
	if not restore_next.is_empty():  # a pilgrim coming back (extras/rescue.gd): same name, role, look
		display_name = restore_next.get("name", display_name)
		role = restore_next.get("role", role)
		_look_index = restore_next.get("look", _look_index)
		lantern_color = restore_next.get("lantern", lantern_color)


## Set by extras/rescue.gd right before game._add_pilgrim(): the next setup() takes these over.
static var restore_next := {}


## What it takes to bring this pilgrim back exactly as they were.
func identity() -> Dictionary:
	return {"name": display_name, "role": role, "look": _look_index, "lantern": lantern_color}


func _ready() -> void:
	collision_layer = 2
	collision_mask = 1 | 4  # terrain + boulders
	floor_max_angle = deg_to_rad(58)
	floor_snap_length = 0.4
	var shape := CollisionShape3D.new()
	var cap := CapsuleShape3D.new()
	cap.radius = 0.28
	cap.height = 1.4
	shape.shape = cap
	shape.position.y = 0.7
	add_child(shape)

	agent = NavigationAgent3D.new()
	agent.path_desired_distance = 0.9
	agent.path_height_offset = 0.6
	agent.target_desired_distance = 1.2
	agent.radius = 0.4
	agent.height = 1.5
	agent.avoidance_enabled = false
	agent.neighbor_distance = 6.0
	agent.max_speed = 3.5
	agent.path_max_distance = 4.0
	agent.velocity_computed.connect(func(v: Vector3) -> void: _safe_velocity = v)
	add_child(agent)

	_build_visual()
	_last_progress_pos = global_position


func _build_visual() -> void:
	body_pivot = Node3D.new()
	add_child(body_pivot)

	var cloth := StandardMaterial3D.new()
	# fallback body (when the ozz animation plugin is missing): still this pilgrim's own colours
	var look: Array = LOOKS[_look_index % LOOKS.size()]
	cloth.albedo_color = look[0]
	cloth.rim_enabled = true
	cloth.rim = 0.4
	cloth.rim_tint = 0.25
	body_pivot.scale = Vector3.ONE * (0.92 + float(look[3]) * 0.16)
	cloth.roughness = 0.95
	cloak = MeshInstance3D.new()
	var cone := CylinderMesh.new()
	cone.top_radius = 0.12
	cone.bottom_radius = 0.36
	cone.height = 1.05
	cone.radial_segments = 24
	cloak.mesh = cone
	cloak.material_override = cloth
	cloak.position.y = 0.62
	body_pivot.add_child(cloak)

	head = MeshInstance3D.new()
	var hood := SphereMesh.new()
	hood.radius = 0.17
	hood.height = 0.38
	head.mesh = hood
	var hood_mat := cloth.duplicate() as StandardMaterial3D
	hood_mat.albedo_color = look[1]
	head.material_override = hood_mat
	head.position.y = 1.22
	body_pivot.add_child(head)
	# face shadow: a dark disc inside the hood
	var face := MeshInstance3D.new()
	var fm := SphereMesh.new()
	fm.radius = 0.11
	fm.height = 0.2
	face.mesh = fm
	var dark := StandardMaterial3D.new()
	dark.albedo_color = Color(0.02, 0.02, 0.03)
	face.material_override = dark
	face.position = Vector3(0, -0.02, -0.09)
	head.add_child(face)

	var shoe := StandardMaterial3D.new()
	shoe.albedo_color = Color(0.12, 0.1, 0.09)
	for side in [-1, 1]:
		var foot := MeshInstance3D.new()
		var bm := BoxMesh.new()
		bm.size = Vector3(0.11, 0.08, 0.2)
		foot.mesh = bm
		foot.material_override = shoe
		foot.position = Vector3(0.11 * side, 0.04, 0)
		body_pivot.add_child(foot)
		if side < 0:
			foot_l = foot
		else:
			foot_r = foot

	staff = Node3D.new()
	staff.position = Vector3(0.3, 0, -0.1)
	body_pivot.add_child(staff)
	var pole := MeshInstance3D.new()
	var pm := CylinderMesh.new()
	pm.top_radius = 0.02
	pm.bottom_radius = 0.025
	pm.height = 1.75
	pole.mesh = pm
	var wood := StandardMaterial3D.new()
	wood.albedo_color = Color(0.25, 0.17, 0.1)
	pole.material_override = wood
	pole.position.y = 0.875
	staff.add_child(pole)

	lantern_mesh = MeshInstance3D.new()
	var lm := SphereMesh.new()
	lm.radius = 0.08
	lm.height = 0.16
	lantern_mesh.mesh = lm
	var glow := StandardMaterial3D.new()
	glow.emission_enabled = true
	glow.emission = lantern_color
	glow.emission_energy_multiplier = 6.0
	glow.albedo_color = lantern_color
	lantern_mesh.material_override = glow
	lantern_mesh.position = Vector3(0.12, 1.62, 0)
	staff.add_child(lantern_mesh)

	lantern = OmniLight3D.new()
	lantern.light_color = lantern_color
	lantern.light_energy = 2.2
	lantern.omni_range = 9.0 if role != Role.LAMPBEARER else 15.0
	lantern.omni_attenuation = 1.9
	lantern.shadow_enabled = false
	lantern.position = lantern_mesh.position
	staff.add_child(lantern)

	# ozz-animation body: a skinned robed figure driven by ozz-sampled, ozz-blended clips.
	if true:  # ozz plugin, or the recorded ozz clips when the plugin can't load (see pilgrim_rig.gd)
		rig = load("res://addons/ozz_godot/pilgrim_rig.gd").new()
		# Every pilgrim looks different: their own robe, hood and trim colours, and height.
		look = LOOKS[_look_index % LOOKS.size()]
		rig.scale = Vector3.ONE * ((0.72 + float(look[3]) * 0.18) if role != Role.CHILD else 0.6)
		rig.set("robe_color", look[0])
		rig.set("hood_color", look[1])
		rig.set("trim_color", look[2])
		rig.set("skin_color", Color(0.55, 0.45, 0.38).lerp(Color(0.38, 0.27, 0.2), float(look[3])))
		rig.set("lantern_color", lantern_color)
		rig.set("lantern_glow_energy", 2.2)  # a warm glass, not a white-hot blob
		body_pivot.add_child(rig)
		if rig.is_active():
			body_pivot.scale = Vector3.ONE  # the rig carries its own height
			for n in [cloak, head, foot_l, foot_r, staff.get_child(0), lantern_mesh]:
				n.visible = false
			# the real light rides the rig's own swinging crook lantern
			var ln: Node3D = rig.get_lantern_node()
			if ln:
				lantern.reparent(ln, false)
				lantern.position = Vector3(0.1, -0.1, -0.35)  # light a little in front, off the hood
		else:
			rig.queue_free()
			rig = null

	name_label = Label3D.new()
	name_label.text = display_name + ("" if role == Role.WANDERER else "  ·  " + ROLE_NAMES[role])
	name_label.font_size = 40
	name_label.outline_size = 10
	name_label.modulate = Color(1.0, 0.92, 0.78, 0.0)
	name_label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	name_label.no_depth_test = true
	name_label.fixed_size = true
	name_label.pixel_size = 0.0004
	name_label.position.y = 2.05
	add_child(name_label)

	marker = Label3D.new()
	marker.text = "?"
	marker.font_size = 96
	marker.outline_size = 18
	marker.modulate = Color(1, 0.85, 0.5)
	marker.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	marker.no_depth_test = true
	marker.fixed_size = true
	marker.pixel_size = 0.0006
	marker.position.y = 2.3
	marker.visible = false
	add_child(marker)


var to_beacon := true  # false while walking to one of the player's guide lanterns


func set_target(pos: Vector3, beacon := true) -> void:
	to_beacon = beacon
	target = pos + (target_offset if beacon else target_offset * 0.6)
	agent.target_position = target
	if state == State.WAIT or state == State.SING or state == State.STUCK:
		state = State.WALK
	_repath_t = 0.0


func is_alive() -> bool:
	return state != State.QUIETED


func _physics_process(delta: float) -> void:
	if state == State.QUIETED:
		return
	_safety_check(delta)
	_update_needs(delta)
	if game.halted and state != State.SING:
		# the player told them to wait: stand still, no stuck timers, but gravity still applies
		_no_progress_t = 0.0
		_set_stuck(false)
		velocity.x = 0.0
		velocity.z = 0.0
		velocity.y = -0.5 if is_on_floor() else velocity.y - GRAVITY * delta
		move_and_slide()
		_animate(delta, 0.0)
		return
	_think(delta)

	var desired := Vector3.ZERO
	var has_nav: bool = game.nav.bake_count > 0 and agent.get_current_navigation_path().size() > 0
	if (state == State.WALK or state == State.FLEE) and has_nav and not _refusing and not _waiting:
		if not agent.is_navigation_finished():
			var next := agent.get_next_path_position()
			var to := next - global_position
			to.y = 0
			if to.length() > 0.05:
				var mul := 1.0
				if state == State.FLEE:
					mul = 1.35
				elif stamina < stamina_max * 0.25:
					mul = 0.65
				mul *= 1.0 + game.trails.worn(global_position) * 0.35  # worn paths are easier
				if game.dangers.is_inside_tree():
					mul *= game.dangers.speed_factor()  # blizzards slow everyone down
				desired = to.normalized() * speed * mul
		desired += _separation() * speed
	

	velocity.x = lerpf(velocity.x, desired.x, clampf(delta * 8.0, 0, 1))
	velocity.z = lerpf(velocity.z, desired.z, clampf(delta * 8.0, 0, 1))
	if is_on_floor():
		# impact speed tells a stumble from a real fall (v^2 = 2gh: 13 m/s ~ 4.7 m drop)
		if _fall_start_y > 13.0:
			_on_hard_landing(_fall_start_y * _fall_start_y / (2.0 * GRAVITY))
		_fall_start_y = 0.0
		_air_t = 0.0
		velocity.y = -0.5
	else:
		velocity.y -= GRAVITY * delta
		_fall_start_y = maxf(_fall_start_y, -velocity.y)
		_air_t += delta
		# Failsafe: a body caught inside freshly rebuilt voxel collision can drop through the
		# world. Nobody falls freely for 2.5 s on this mountain: put them back.
		if _air_t > 2.5 and _last_safe != Vector3.ZERO:
			global_position = _last_safe + Vector3(0, 0.4, 0)
			velocity = Vector3.ZERO
			_fall_start_y = 0.0
			_air_t = 0.0
	# Step up ledges the navmesh calls walkable (Recast agent_max_climb) but the capsule can't
	# simply slide over: if there is room up and slightly ahead, step there.
	move_and_slide()
	if desired.length() > 0.5 and is_on_wall():
		_try_step(desired)
	_animate(delta, Vector2(velocity.x, velocity.z).length())


## Failsafe: if streaming or an edit ever drops a pilgrim inside the mountain, put them back.
func _safety_check(delta: float) -> void:
	_safety_t -= delta
	if _safety_t > 0.0:
		return
	_safety_t = 0.5
	var space := get_world_3d().direct_space_state
	var g: float = game.world.ground_hit(global_position.x, global_position.z, space, global_position.y + 60.0)
	if is_nan(g):
		return  # no collision here yet; nothing to compare against
	# Inside solid rock (an edit or streaming put us there)? The voxel SDF knows: negative = matter.
	var chest := Vector3i((global_position + Vector3.UP * 1.0).floor())
	if game.world.tool.get_voxel_f(chest) < -0.4 and global_position.y < g - 1.0:
		global_position = _last_safe if _last_safe != Vector3.ZERO else Vector3(global_position.x, g + 0.3, global_position.z)
		velocity = Vector3.ZERO
		_fall_start_y = 0.0
	elif is_on_floor():
		_last_safe = global_position


func _try_step(desired: Vector3) -> void:
	var fwd := Vector3(desired.x, 0, desired.z).normalized() * 0.4
	for h: float in [0.45, 0.85]:
		var up := Vector3.UP * h
		if test_move(global_transform, up):
			continue  # ceiling
		if test_move(global_transform.translated(up), fwd):
			continue  # still blocked at this height
		global_position += up + fwd
		velocity.y = 0.0
		return


func _path_unsafe() -> bool:
	var path := agent.get_current_navigation_path()
	var idx := agent.get_current_navigation_path_index()
	var floor_y: float = game.hush_level + 2.5
	if global_position.y < floor_y + 0.5:
		return false  # already low: keep moving, it is the only way out
	var limit := minf(floor_y, global_position.y - 2.5)  # only a real descent toward the Hush counts
	for i in range(idx, mini(path.size(), idx + 40)):
		if path[i].y - 0.6 < limit:
			return true
	return false


func flat_distance_to_target() -> float:
	return Vector2(global_position.x - target.x, global_position.z - target.z).length()


## Soft crowd separation: step aside from pilgrims that are too close.
func _separation() -> Vector3:
	var push := Vector3.ZERO
	for o in game.pilgrims:
		if o == self or not o.is_alive():
			continue
		var d: Vector3 = global_position - o.global_position
		d.y = 0
		var l := d.length()
		if l < 1.1 and l > 0.001:
			push += d / l * (1.1 - l)
	return push


func _update_needs(delta: float) -> void:
	# Fatigue: climbing costs more than walking flat.
	var horiz := Vector2(velocity.x, velocity.z).length()
	if state == State.WALK or state == State.FLEE:
		var climb := maxf(get_real_velocity().y, 0.0)
		stamina -= (horiz * 0.35 + climb * 4.0) * delta
	else:
		stamina = minf(stamina_max, stamina + 9.0 * delta)
	stamina = clampf(stamina, 0.0, stamina_max)

	# Fear: the Hush below, and darkness (no other lantern close by).
	var hush_gap: float = global_position.y - game.hush_level
	var target_fear := 0.0
	if hush_gap < 8.0:
		target_fear += (8.0 - hush_gap) / 8.0
	if game.lanterns_near(global_position, 9.0, self) == 0:
		target_fear += 0.35
	target_fear *= (1.3 - courage)
	# Singing together gives courage.
	target_fear *= 1.0 - minf(0.5, 0.12 * game.lanterns_near(global_position, 8.0, self))
	if role == Role.CHILD:
		target_fear *= 1.4
	elif game.role_near(Role.CHILD, global_position, 8.0, self):
		target_fear *= 0.75  # the child's song calms the others
	fear = lerpf(fear, clampf(target_fear, 0.0, 1.0), clampf(delta * 1.5, 0, 1))

	# The Hush quiets those it touches.
	if hush_gap < 0.2:
		quiet += delta / 2.8
	else:
		quiet = maxf(0.0, quiet - delta / 4.0)
	if quiet >= 1.0:
		print("LOST %s to the Hush at %s (hush %.1f)" % [display_name, global_position, game.hush_level])
		_be_quieted()


func _think(delta: float) -> void:
	_repath_t -= delta
	match state:
		State.WALK, State.FLEE:
			if state == State.WALK and fear > 0.55:
				state = State.FLEE
			elif state == State.FLEE and fear < 0.3:
				state = State.WALK
			# Nobody is left behind: the ones far ahead stop and wait (and look back).
			if state == State.WALK and not _waiting and fear < 0.5 and game.group_back - flat_distance_to_target() > 24.0:
				_waiting = true
			elif _waiting and (game.group_back - flat_distance_to_target() < 12.0 or fear > 0.5):
				_waiting = false
			if _waiting:
				velocity.x = 0.0
				velocity.z = 0.0
				return
			if state == State.WALK and stamina < 8.0 and fear < 0.3:
				state = State.REST
				_rest_t = 0.0
				return
			if _repath_t <= 0.0:
				_repath_t = 1.2
				agent.target_position = target
			# Refuse routes that dip into (or just above) the Hush: wait on high ground instead.
			var unsafe := _path_unsafe()
			if unsafe != _refusing:
				_refusing = unsafe
				marker.text = "!" if unsafe else "?"
				_set_stuck(unsafe)
			if _refusing:
				velocity.x = 0.0
				velocity.z = 0.0
				return
			# Arrival
			var flat := Vector2(global_position.x - target.x, global_position.z - target.z)
			if not to_beacon and flat.length() < 2.0:
				velocity.x = 0.0  # at a guide lantern: wait for the group to move on (Guides retargets)
				velocity.z = 0.0
				return
			if to_beacon and flat.length() < 3.2 and absf(global_position.y - target.y) < 3.0:
				state = State.SING
				_set_stuck(false)
				arrived.emit(self)
				return
			# Progress watchdog: if no real progress for a while, we're stuck.
			if global_position.distance_to(_last_progress_pos) > 1.5:
				_last_progress_pos = global_position
				_no_progress_t = 0.0
				_set_stuck(false)
			else:
				_no_progress_t += delta
			if agent.is_navigation_finished() and flat.length() > 4.0:
				_no_progress_t += delta * 2.0
			if _no_progress_t > 7.0:
				_set_stuck(true)
			# At the end of the best route and the beacon is still out of reach: that's stuck.
			elif game.nav.bake_count > 0 and not agent.is_target_reachable() \
					and Vector2(global_position.x - agent.get_final_position().x, global_position.z - agent.get_final_position().z).length() < 2.5:
				_set_stuck(true)
		State.REST:
			_rest_t += delta
			if fear > 0.45 or (stamina > stamina_max * 0.8 and _rest_t > 2.0):
				state = State.WALK
		State.STUCK:
			pass
		State.SING, State.WAIT:
			pass


func _set_stuck(v: bool) -> void:
	if v == stuck:
		return
	stuck = v
	marker.visible = v
	if v:
		# keep trying, slowly: the player may open a way at any moment
		_no_progress_t = 0.0
	stuck_changed.emit(self, v)


func _on_hard_landing(h: float) -> void:
	# A rough fall tires a pilgrim badly; a very long one takes the lantern-light out of them.
	stamina = maxf(0.0, stamina - h * 6.0)
	fear = minf(1.0, fear + 0.3)
	if h > 16.0:
		print("LOST %s hard landing h=%.1f at %s" % [display_name, h, global_position])
		_be_quieted()


## A shade of the Hush is touching us: our light drains and we panic.
func drain(delta: float) -> void:
	if state == State.QUIETED:
		return
	quiet += delta / 3.2
	fear = 1.0
	if quiet >= 1.0:
		print("LOST %s to a shade" % display_name)
		_be_quieted()


## Hit by a rolling boulder.
func struck(v: Vector3) -> void:
	if state == State.QUIETED:
		return
	if v.length() > 7.5:
		print("LOST %s crushed by a boulder" % display_name)
		_be_quieted()
		return
	velocity = v * 0.8 + Vector3.UP * 3.0
	stamina = maxf(0.0, stamina - 40.0)
	fear = 1.0


func _be_quieted() -> void:
	if state == State.QUIETED:
		return
	state = State.QUIETED
	_set_stuck(false)
	marker.visible = false
	lost.emit(self)
	Fx.burst(get_parent(), "ef_holy01.efkefc", global_position + Vector3(0, 1.0, 0), 0.25)
	var tw := create_tween()
	tw.tween_property(lantern, "light_energy", 0.0, 1.5)
	tw.parallel().tween_property(body_pivot, "scale", Vector3(1, 0.05, 1), 2.0)
	tw.tween_callback(queue_free)


func _animate(delta: float, spd: float) -> void:
	# Procedural animation: step cycle, bob, lean into slopes, lantern sway.
	var moving := spd > 0.2
	if moving:
		_walk_phase += delta * spd * 3.2
		if is_on_floor():
			game.trails.wear(global_position, Trails.WEAR * delta * spd)
		var face := Vector3(velocity.x, 0, velocity.z)
		if face.length() > 0.1:
			var yaw := atan2(-face.x, -face.z)
			body_pivot.rotation.y = lerp_angle(body_pivot.rotation.y, yaw, clampf(delta * 8.0, 0, 1))
	if rig:
		rig.set_motion(spd if moving else 0.0, state == State.SING)
	var s := sin(_walk_phase)
	var amp := 1.0 if moving else 0.0
	foot_l.position.z = s * 0.16 * amp
	foot_r.position.z = -s * 0.16 * amp
	foot_l.position.y = 0.04 + maxf(0.0, s) * 0.07 * amp
	foot_r.position.y = 0.04 + maxf(0.0, -s) * 0.07 * amp
	cloak.position.y = 0.62 + absf(cos(_walk_phase)) * 0.03 * amp
	head.position.y = 1.22 + absf(cos(_walk_phase)) * 0.035 * amp
	var lean := -0.12 * amp
	if state == State.FLEE:
		lean = -0.25
	if state == State.REST:
		lean = 0.25  # hunched
	cloak.rotation.x = lerpf(cloak.rotation.x, lean, clampf(delta * 5.0, 0, 1))
	staff.rotation.z = sin(_walk_phase * 0.5) * 0.06 * amp
	if state == State.SING:
		staff.rotation.x = lerpf(staff.rotation.x, -0.5, clampf(delta * 3.0, 0, 1))
		head.position.y = 1.24 + sin(Time.get_ticks_msec() * 0.003 + target_offset.x) * 0.02
	else:
		staff.rotation.x = lerpf(staff.rotation.x, 0.0, clampf(delta * 3.0, 0, 1))
	# Lantern flicker, dimmed by fear and by the Hush
	_flicker_t += delta
	var flick := 0.9 + 0.1 * sin(_flicker_t * 13.0) * sin(_flicker_t * 7.3 + 1.0)
	lantern.light_energy = (1.6 if role != Role.LAMPBEARER else 2.4) * flick * (1.0 - quiet) * (1.0 - fear * 0.3)
	if name_label and game.spirit:
		# name + role only for the pilgrim under the cursor: no clutter when they bunch up
		var want := 0.9 if game.hovered_pilgrim == self else 0.0
		name_label.modulate.a = move_toward(name_label.modulate.a, want, delta * 4.0)
