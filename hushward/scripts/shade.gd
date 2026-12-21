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
	body = MeshInstance3D.new()
	var sm := SphereMesh.new()
	sm.radius = 0.55
	sm.height = 1.5
	body.mesh = sm
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.01, 0.01, 0.02)
	m.roughness = 1.0
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.albedo_color.a = 0.9
	body.material_override = m
	body.position.y = 0.75
	add_child(body)
	var eye_mat := StandardMaterial3D.new()
	eye_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	eye_mat.albedo_color = Color(0.6, 0.75, 1.0)
	for side in [-1, 1]:
		var e := MeshInstance3D.new()
		var em := SphereMesh.new()
		em.radius = 0.05
		em.height = 0.1
		e.mesh = em
		e.material_override = eye_mat
		e.position = Vector3(0.14 * side, 1.15, -0.45)
		add_child(e)
		eyes.append(e)
	# trailing smoke
	var smoke := GPUParticles3D.new()
	smoke.amount = 40
	smoke.lifetime = 1.6
	var pm := ParticleProcessMaterial.new()
	pm.direction = Vector3.UP
	pm.spread = 40.0
	pm.initial_velocity_min = 0.2
	pm.initial_velocity_max = 0.6
	pm.gravity = Vector3(0, 0.3, 0)
	pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
	pm.emission_sphere_radius = 0.5
	pm.scale_min = 2.0
	pm.scale_max = 4.0
	smoke.process_material = pm
	var q := QuadMesh.new()
	q.size = Vector2(0.25, 0.25)
	var qm := StandardMaterial3D.new()
	qm.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	qm.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	qm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	qm.albedo_color = Color(0.0, 0.0, 0.02, 0.35)
	var soft := GradientTexture2D.new()  # round, soft-edged puff instead of a hard square
	soft.fill = GradientTexture2D.FILL_RADIAL
	soft.fill_from = Vector2(0.5, 0.5)
	soft.fill_to = Vector2(1.0, 0.5)
	var g := Gradient.new()
	g.set_color(0, Color(1, 1, 1, 1))
	g.set_color(1, Color(1, 1, 1, 0))
	soft.gradient = g
	qm.albedo_texture = soft
	q.material = qm
	smoke.draw_pass_1 = q
	smoke.position.y = 0.6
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
	# Bob and flicker
	body.position.y = 0.75 + sin(_t * 2.3) * 0.08
	body.scale = Vector3(1.0 + sin(_t * 3.1) * 0.06, 1.0 + cos(_t * 2.7) * 0.05, 1.0)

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
