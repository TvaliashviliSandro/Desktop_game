class_name Shade
extends Node3D
## A shade of the Hush. It crawls up from the fog toward the nearest lantern along the navmesh
## (Recast, via NavigationServer3D), slower than a walking pilgrim. Touching a pilgrim drains their
## light. A rolling boulder destroys it; the light of a lit beacon drives it back into the Hush.

const SPEED := 1.25
const DRAIN_RANGE := 1.3

var game: Node
var path := PackedVector3Array()
var _path_i := 0
var _repath_t := 0.0
var _t := 0.0
var body: MeshInstance3D
var eyes: Array[MeshInstance3D] = []
var dying := false


func _ready() -> void:
	# A hunched, hooded wisp of cloth with no legs; it leans toward what it hunts.
	body = MeshInstance3D.new()
	body.mesh = PropMeshes.cloak(get_instance_id() % 5 + 1)
	var m := ShaderMaterial.new()
	m.shader = load("res://shaders/props/shade_cloak.gdshader")
	body.material_override = m
	body.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	body.position.y = 0.0
	add_child(body)
	# dark void inside the hood, so the face opening reads as an empty hole
	var void_mi := MeshInstance3D.new()
	var vs := SphereMesh.new()
	vs.radius = 0.2
	vs.height = 0.36
	void_mi.mesh = vs
	var vmat := StandardMaterial3D.new()
	vmat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	vmat.albedo_color = Color(0, 0, 0)
	void_mi.material_override = vmat
	void_mi.position = Vector3(0, 1.3, -0.2)
	body.add_child(void_mi)
	var eye_mat := StandardMaterial3D.new()
	eye_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	eye_mat.albedo_color = Color(0.75, 0.88, 1.0)
	var glow_mat := StandardMaterial3D.new()
	glow_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	glow_mat.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	glow_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	glow_mat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	glow_mat.albedo_texture = PropMeshes.soft_texture()
	glow_mat.albedo_color = Color(0.4, 0.6, 1.0, 0.55)
	glow_mat.no_depth_test = false
	for side in [-1, 1]:
		var e := MeshInstance3D.new()
		var em := SphereMesh.new()
		em.radius = 0.028
		em.height = 0.04
		em.radial_segments = 8
		em.rings = 4
		e.mesh = em
		e.material_override = eye_mat
		e.position = Vector3(0.075 * side, 1.31, -0.47)
		body.add_child(e)
		var glow := MeshInstance3D.new()
		var gq := QuadMesh.new()
		gq.size = Vector2(0.13, 0.13)
		glow.mesh = gq
		glow.material_override = glow_mat
		glow.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		e.add_child(glow)
		eyes.append(e)
	# trailing smoke
	var smoke := GPUParticles3D.new()
	smoke.amount = 40
	smoke.lifetime = 1.8
	var pm := ParticleProcessMaterial.new()
	pm.direction = Vector3.UP
	pm.spread = 40.0
	pm.initial_velocity_min = 0.2
	pm.initial_velocity_max = 0.5
	pm.gravity = Vector3(0, 0.3, 0)
	pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_RING
	pm.emission_ring_axis = Vector3.UP
	pm.emission_ring_radius = 0.5
	pm.emission_ring_inner_radius = 0.2
	pm.emission_ring_height = 0.2
	pm.scale_min = 2.0
	pm.scale_max = 4.0
	var sc := Curve.new()
	sc.add_point(Vector2(0, 0.4))
	sc.add_point(Vector2(1, 1.0))
	var sct := CurveTexture.new()
	sct.curve = sc
	pm.scale_curve = sct
	var ramp := Gradient.new()
	ramp.offsets = PackedFloat32Array([0.0, 0.3, 1.0])
	ramp.colors = PackedColorArray([Color(1, 1, 1, 0), Color(1, 1, 1, 1), Color(1, 1, 1, 0)])
	var rt := GradientTexture1D.new()
	rt.gradient = ramp
	pm.color_ramp = rt
	smoke.process_material = pm
	var q := QuadMesh.new()
	q.size = Vector2(0.3, 0.3)
	var qm := StandardMaterial3D.new()
	qm.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	qm.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	qm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	qm.vertex_color_use_as_albedo = true
	qm.albedo_color = Color(0.0, 0.0, 0.03, 0.4)
	qm.albedo_texture = PropMeshes.soft_texture()  # round, soft-edged puff instead of a hard square
	q.material = qm
	smoke.draw_pass_1 = q
	smoke.position.y = 0.15
	add_child(smoke)


func _nearest_pilgrim() -> Pilgrim:
	var best: Pilgrim = null
	var bd := INF
	for p in game.pilgrims:
		if p.is_alive():
			var d := global_position.distance_to(p.global_position)
			if d < bd:
				bd = d
				best = p
	return best


func _physics_process(delta: float) -> void:
	if dying:
		return
	_t += delta
	# Hover, slow sway and breathing
	body.position.y = 0.05 + sin(_t * 1.6) * 0.05
	body.rotation = Vector3(sin(_t * 0.9) * 0.06, sin(_t * 0.5) * 0.08, sin(_t * 0.7 + 1.0) * 0.07)
	body.scale = Vector3(1.0 + sin(_t * 2.1) * 0.03, 1.0 + cos(_t * 1.9) * 0.025, 1.0 + sin(_t * 2.1) * 0.03)

	# Driven back by the light of a lit beacon
	for b in game.beacons:
		if b.is_lit and b.global_position.distance_to(global_position) < 18.0:
			dissolve()
			return
	# Crushed by a rolling boulder
	for rb in get_tree().get_nodes_in_group("boulder"):
		var r: RigidBody3D = rb
		if not r.freeze and r.linear_velocity.length() > 2.0 and r.global_position.distance_to(global_position + Vector3.UP * 0.7) < float(r.get_meta("radius")) + 0.8:
			game.on_shade_crushed(self)
			dissolve()
			return

	var target := _nearest_pilgrim()
	if target == null:
		return
	# A Lampbearer's bright lantern keeps shades at bay: they hang back, wavering.
	for p in game.pilgrims:
		if p.is_alive() and p.role == Pilgrim.Role.LAMPBEARER and p.global_position.distance_to(global_position) < 6.0:
			var away: Vector3 = global_position - p.global_position
			away.y = 0
			global_position += away.normalized() * SPEED * 0.6 * delta
			return
	var to_t := target.global_position - global_position
	if to_t.length() < DRAIN_RANGE:
		target.drain(delta)
		look_at(Vector3(target.global_position.x, global_position.y, target.global_position.z), Vector3.UP)
		return

	_repath_t -= delta
	if _repath_t <= 0.0 or _path_i >= path.size():
		_repath_t = 1.0
		path = NavigationServer3D.map_get_path(get_world_3d().navigation_map, global_position, target.global_position, true)
		_path_i = 0
	var goal := target.global_position
	while _path_i < path.size() and Vector2(path[_path_i].x - global_position.x, path[_path_i].z - global_position.z).length() < 0.6:
		_path_i += 1
	if _path_i < path.size():
		goal = path[_path_i]
	var step := goal - global_position
	if step.length() > 0.01:
		var v := step.normalized() * SPEED * delta
		global_position += v
		var flat := Vector3(step.x, 0, step.z)
		if flat.length() > 0.05:
			look_at(global_position + flat, Vector3.UP)
	# hug the ground
	var space := get_world_3d().direct_space_state
	var g: float = game.world.ground_hit(global_position.x, global_position.z, space, global_position.y + 2.0)
	if not is_nan(g):
		global_position.y = lerpf(global_position.y, g, clampf(delta * 6.0, 0, 1))


func dissolve() -> void:
	if dying:
		return
	dying = true
	Fx.burst(get_parent(), "ef_holy01.efkefc", global_position + Vector3.UP, 0.15)
	var tw := create_tween()
	tw.tween_property(self, "scale", Vector3(1.6, 0.05, 1.6), 0.8)
	tw.tween_callback(queue_free)
