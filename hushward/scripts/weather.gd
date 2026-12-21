class_name Weather
extends Node3D
## Atmosphere: soft snowfall that follows the camera (and catches lantern light), and slow mist
## wisps rising from the surface of the Hush.

var game: Node
var snow: CPUParticles3D
var mist: CPUParticles3D


func _soft(alpha: float) -> GradientTexture2D:
	var g := Gradient.new()
	g.set_color(0, Color(1, 1, 1, alpha))
	g.set_color(1, Color(1, 1, 1, 0))
	var t := GradientTexture2D.new()
	t.gradient = g
	t.fill = GradientTexture2D.FILL_RADIAL
	t.fill_from = Vector2(0.5, 0.5)
	t.fill_to = Vector2(1.0, 0.5)
	t.width = 64
	t.height = 64
	return t


func _ready() -> void:
	var gs := GPUParticles3D.new()
	gs.amount = 2600
	gs.lifetime = 9.0
	gs.preprocess = 9.0
	gs.visibility_aabb = AABB(Vector3(-40, -40, -40), Vector3(80, 80, 80))
	var pm := ParticleProcessMaterial.new()
	pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	pm.emission_box_extents = Vector3(24, 2, 24)
	pm.direction = Vector3(0.3, -1, 0.1)
	pm.spread = 12.0
	pm.initial_velocity_min = 1.2
	pm.initial_velocity_max = 2.2
	pm.gravity = Vector3(0.25, -0.35, 0.1)
	pm.turbulence_enabled = true
	pm.turbulence_noise_strength = 0.6
	pm.turbulence_noise_scale = 6.0
	pm.scale_min = 0.6
	pm.scale_max = 1.4
	gs.process_material = pm
	var q := QuadMesh.new()
	q.size = Vector2(0.07, 0.07)
	var m := StandardMaterial3D.new()
	m.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED  # lit flakes went black in the dark
	m.proximity_fade_enabled = true  # no big white balls when a flake passes the lens
	m.proximity_fade_distance = 1.0
	m.distance_fade_mode = BaseMaterial3D.DISTANCE_FADE_PIXEL_ALPHA
	m.distance_fade_min_distance = 1.5
	m.distance_fade_max_distance = 4.0
	m.albedo_color = Color(0.9, 0.94, 1.0, 0.95)
	m.albedo_texture = _soft(1.0)
	q.material = m
	gs.draw_pass_1 = q
	snow = _to_cpu(gs)
	add_child(snow)

	var gm := GPUParticles3D.new()
	gm.amount = 90
	gm.lifetime = 14.0
	gm.preprocess = 14.0
	gm.visibility_aabb = AABB(Vector3(-120, -10, -120), Vector3(240, 40, 240))
	var mm := ParticleProcessMaterial.new()
	mm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	mm.emission_box_extents = Vector3(90, 0.5, 90)
	mm.direction = Vector3.UP
	mm.spread = 30.0
	mm.initial_velocity_min = 0.2
	mm.initial_velocity_max = 0.6
	mm.gravity = Vector3(0.15, 0.05, 0.0)
	mm.scale_min = 6.0
	mm.scale_max = 14.0
	var curve := Curve.new()
	curve.add_point(Vector2(0, 0))
	curve.add_point(Vector2(0.3, 1))
	curve.add_point(Vector2(1, 0))
	var ct := CurveTexture.new()
	ct.curve = curve
	mm.alpha_curve = ct
	gm.process_material = mm
	var mq := QuadMesh.new()
	mq.size = Vector2(1, 1)
	var mmat := StandardMaterial3D.new()
	mmat.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	mmat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mmat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mmat.vertex_color_use_as_albedo = true
	mmat.albedo_color = Color(0.25, 0.28, 0.38, 0.22)
	mmat.albedo_texture = _soft(0.8)
	mmat.disable_receive_shadows = true
	mq.material = mmat
	gm.draw_pass_1 = mq
	mist = _to_cpu(gm)
	add_child(mist)


## CPU particles: reliable on every GPU/driver (the GPU version did not draw everywhere).
func _to_cpu(g: GPUParticles3D) -> CPUParticles3D:
	var c := CPUParticles3D.new()
	c.convert_from_particles(g)
	c.amount = g.amount
	c.lifetime = g.lifetime
	c.preprocess = g.preprocess
	g.free()
	return c


func _process(_delta: float) -> void:
	if game == null or game.spirit == null:
		return
	var c: Vector3 = game.spirit.camera.global_position
	snow.global_position = c + Vector3(0, 12, 0) + (game.spirit.pivot.global_position - c) * 0.4
	var f: Vector3 = game.spirit.pivot.global_position
	mist.global_position = Vector3(snappedf(f.x, 8.0), game.hush_level + 0.5, snappedf(f.z, 8.0))


func set_quality(high: bool) -> void:
	snow.amount = 2600 if high else 900
	mist.visible = high
