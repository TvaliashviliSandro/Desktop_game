class_name Beacon
extends Node3D
## A stone cairn with a cold brazier. Pilgrims who reach it sing; the song lights it.

signal lit(b: Beacon)

var index := 0
enum Kind { CAIRN, DEEP_BELL, GATHERING, CROWN }
var kind := Kind.CAIRN
const KIND_NAMES := ["Cairn", "Deep Bell", "Gathering Fire", "The Crown"]
const KIND_COLORS := [Color(1.0, 0.6, 0.3), Color(0.55, 0.75, 1.0), Color(1.0, 0.82, 0.35), Color(1.0, 0.95, 0.8)]
var is_lit := false
var singers := 0
var fire_light: OmniLight3D
var beam: MeshInstance3D
var flame: Node3D
var embers: GPUParticles3D
var _glow := 0.0


func _ready() -> void:
	var kc: Color = KIND_COLORS[kind]
	var rng := RandomNumberGenerator.new()
	rng.seed = index * 7919 + 17
	var rock_mat := RockMesh.material()
	# Cairn: a stack of flat, rounded, irregular stones, each a little smaller and offset.
	var y := 0.0
	var n_stones := rng.randi_range(6, 8)
	for i in n_stones:
		var f := float(i) / float(n_stones - 1)
		var r := lerpf(1.3, 0.62, f) + rng.randf_range(-0.07, 0.07)
		var th := r * rng.randf_range(0.42, 0.55)  # half thickness of this slab
		var m := MeshInstance3D.new()
		m.mesh = RockMesh.get_mesh(rng.randi(), 0.55)
		m.material_override = rock_mat
		m.scale = Vector3(r, th / 0.5, r * rng.randf_range(0.85, 1.0))
		m.rotation = Vector3(rng.randf_range(-0.06, 0.06), rng.randf() * TAU, rng.randf_range(-0.06, 0.06))
		m.position = Vector3(rng.randf_range(-0.09, 0.09), y + th * 0.75, rng.randf_range(-0.09, 0.09))
		add_child(m)
		y += th * 1.45
	# pebbles and fallen stones around the foot of the cairn
	for i in rng.randi_range(6, 9):
		var a := rng.randf() * TAU
		var d := rng.randf_range(1.3, 2.4)
		var r := rng.randf_range(0.16, 0.42)
		var m := MeshInstance3D.new()
		m.mesh = RockMesh.get_mesh(rng.randi(), rng.randf_range(0.6, 1.0))
		m.material_override = rock_mat
		m.scale = Vector3.ONE * r
		m.rotation.y = rng.randf() * TAU
		m.position = Vector3(cos(a) * d, r * 0.25, sin(a) * d)
		add_child(m)

	# Iron brazier on three splayed legs, standing in a dip on the top stone.
	var iron := StandardMaterial3D.new()
	iron.albedo_color = Color(0.2, 0.17, 0.15)
	iron.metallic = 0.5
	iron.roughness = 0.5
	iron.rim_enabled = true
	iron.rim = 0.4
	var top := y - 0.05
	var leg_h := 0.42
	for i in 3:
		var a := TAU * i / 3.0 + 0.4
		var leg := MeshInstance3D.new()
		var cm := CylinderMesh.new()
		cm.top_radius = 0.045
		cm.bottom_radius = 0.06
		cm.height = leg_h * 1.08
		cm.radial_segments = 10
		cm.rings = 1
		leg.mesh = cm
		leg.material_override = iron
		var foot := Vector3(cos(a) * 0.42, top, sin(a) * 0.42)
		var head := Vector3(cos(a) * 0.24, top + leg_h, sin(a) * 0.24)
		leg.position = (foot + head) * 0.5
		var up := (head - foot).normalized()
		var side := up.cross(Vector3(-sin(a), 0, cos(a))).normalized()
		leg.basis = Basis(side, up, side.cross(up)).orthonormalized()
		add_child(leg)
	var bowl := MeshInstance3D.new()
	bowl.mesh = PropMeshes.lathe(PackedVector2Array([
		Vector2(0.0, -0.02), Vector2(0.16, -0.01), Vector2(0.32, 0.06), Vector2(0.46, 0.2),
		Vector2(0.56, 0.34), Vector2(0.6, 0.38), Vector2(0.57, 0.4), Vector2(0.5, 0.33),
		Vector2(0.38, 0.2), Vector2(0.18, 0.12), Vector2(0.0, 0.1)]), 32)
	bowl.material_override = iron
	bowl.position.y = top + leg_h - 0.04
	add_child(bowl)
	# a bed of dark coals in the bowl (glows when lit)
	var coal_mat := StandardMaterial3D.new()
	coal_mat.albedo_color = Color(0.05, 0.04, 0.04)
	coal_mat.roughness = 1.0
	coal_mat.emission_enabled = true
	coal_mat.emission = kc
	coal_mat.emission_energy_multiplier = 0.0
	for i in 7:
		var c := MeshInstance3D.new()
		c.mesh = RockMesh.get_mesh(i, 0.7)
		c.material_override = coal_mat
		var a := TAU * i / 7.0
		var d := 0.0 if i == 0 else 0.24
		c.scale = Vector3.ONE * (0.16 if i == 0 else 0.12)
		c.position = Vector3(cos(a) * d, bowl.position.y + 0.17, sin(a) * d)
		add_child(c)
	set_meta("coal_mat", coal_mat)
	y = bowl.position.y + 0.25

	# Fallback flame (only shown when Effekseer is unavailable): soft additive particle fire.
	flame = Node3D.new()
	flame.position.y = y
	flame.visible = false
	add_child(flame)
	var fire := GPUParticles3D.new()
	fire.amount = 36
	fire.lifetime = 0.9
	fire.local_coords = false
	var fpm := ParticleProcessMaterial.new()
	fpm.direction = Vector3.UP
	fpm.spread = 12.0
	fpm.initial_velocity_min = 1.2
	fpm.initial_velocity_max = 2.2
	fpm.gravity = Vector3(0, 1.2, 0)
	fpm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
	fpm.emission_sphere_radius = 0.22
	fpm.scale_min = 0.8
	fpm.scale_max = 1.3
	var sc := Curve.new()
	sc.add_point(Vector2(0, 0.6))
	sc.add_point(Vector2(0.25, 1.0))
	sc.add_point(Vector2(1, 0.15))
	var sct := CurveTexture.new()
	sct.curve = sc
	fpm.scale_curve = sct
	var ramp := Gradient.new()
	ramp.offsets = PackedFloat32Array([0.0, 0.25, 0.6, 1.0])
	ramp.colors = PackedColorArray([Color(1.0, 0.8, 0.45, 0.0), Color(1.0, 0.7, 0.3, 0.8),
		Color(kc.r, kc.g * 0.55, kc.b * 0.3, 0.45), Color(kc.r * 0.5, kc.g * 0.15, kc.b * 0.05, 0.0)])
	var rt := GradientTexture1D.new()
	rt.gradient = ramp
	fpm.color_ramp = rt
	fpm.turbulence_enabled = true
	fpm.turbulence_noise_strength = 0.6
	fpm.turbulence_noise_scale = 2.0
	fire.process_material = fpm
	var fq := QuadMesh.new()
	fq.size = Vector2(0.55, 0.7)
	var fmat := StandardMaterial3D.new()
	fmat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	fmat.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	fmat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	fmat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	fmat.vertex_color_use_as_albedo = true
	fmat.albedo_texture = PropMeshes.soft_texture()
	fmat.albedo_color = Color(1.0, 1.0, 1.0, 0.55)
	fmat.disable_receive_shadows = true
	fq.material = fmat
	fire.draw_pass_1 = fq
	fire.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	flame.add_child(fire)
	# a soft halo behind the fire so it glows rather than reading as separate sprites
	var halo := MeshInstance3D.new()
	var hq := QuadMesh.new()
	hq.size = Vector2(2.0, 2.0)
	halo.mesh = hq
	var hmat := StandardMaterial3D.new()
	hmat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	hmat.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	hmat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	hmat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	hmat.albedo_texture = PropMeshes.soft_texture()
	hmat.albedo_color = Color(kc.r, kc.g * 0.7, kc.b * 0.45, 0.22)
	halo.material_override = hmat
	halo.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	halo.position.y = y + 0.4
	halo.visible = false  # shown once lit, with Effekseer fire or the fallback
	add_child(halo)
	set_meta("halo", halo)

	fire_light = OmniLight3D.new()
	fire_light.light_color = kc
	fire_light.light_energy = 0.0
	fire_light.omni_range = 26.0
	fire_light.shadow_enabled = true
	fire_light.position.y = y + 0.6
	add_child(fire_light)

	# A faint pale shaft marks an unlit beacon so the player can find it from afar.
	beam = MeshInstance3D.new()
	var bm := CylinderMesh.new()
	bm.top_radius = 0.9
	bm.bottom_radius = 0.5
	bm.height = 120.0
	bm.cap_top = false
	bm.cap_bottom = false
	bm.radial_segments = 24
	beam.mesh = bm
	var beam_mat := ShaderMaterial.new()
	beam_mat.shader = load("res://shaders/props/beam.gdshader")
	beam_mat.set_shader_parameter("color", Color(kc.r * 0.5 + 0.35, kc.g * 0.5 + 0.4, kc.b * 0.5 + 0.5, 1.0))
	beam_mat.set_shader_parameter("strength", 0.11 if kind != Kind.CAIRN else 0.08)
	beam.material_override = beam_mat
	beam.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	beam.position.y = 60.0 + y + 0.5
	add_child(beam)

	embers = GPUParticles3D.new()
	embers.amount = 60
	embers.lifetime = 2.5
	embers.emitting = false
	embers.position.y = y
	var pm := ParticleProcessMaterial.new()
	pm.direction = Vector3.UP
	pm.spread = 25.0
	pm.initial_velocity_min = 1.5
	pm.initial_velocity_max = 3.5
	pm.gravity = Vector3(0, 0.6, 0)
	pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
	pm.emission_sphere_radius = 0.35
	pm.scale_min = 0.5
	pm.scale_max = 1.2
	pm.turbulence_enabled = true
	pm.turbulence_noise_strength = 1.5
	var er := Gradient.new()
	er.colors = PackedColorArray([Color(1, 0.9, 0.6, 1), Color(kc.r, kc.g * 0.6, kc.b * 0.3, 0)])
	var ert := GradientTexture1D.new()
	ert.gradient = er
	pm.color_ramp = ert
	embers.process_material = pm
	var quad := QuadMesh.new()
	quad.size = Vector2(0.12, 0.12)
	var emat := StandardMaterial3D.new()
	emat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	emat.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	emat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	emat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	emat.vertex_color_use_as_albedo = true
	emat.albedo_texture = PropMeshes.soft_texture()
	emat.albedo_color = Color(2.0, 1.6, 1.2)
	quad.material = emat
	embers.draw_pass_1 = quad
	add_child(embers)


func light() -> void:
	if is_lit:
		return
	is_lit = true
	flame.visible = true
	Fx.burst(get_parent(), "ef_holy01.efkefc", global_position + Vector3(0, 3.5, 0), 0.6)
	if Fx.looping(self, "ef_fire01.efkefc", Vector3(0, fire_light.position.y - 0.6, 0), 0.35) != null:
		flame.visible = false  # the Effekseer fire replaces the placeholder flame
	embers.emitting = true
	var tw := create_tween()
	tw.tween_property(fire_light, "light_energy", 6.0, 1.2).set_trans(Tween.TRANS_EXPO)
	tw.parallel().tween_property(beam, "transparency", 1.0, 2.0)
	lit.emit(self)


func _process(delta: float) -> void:
	if is_lit:
		_glow += delta
		fire_light.light_energy = 5.0 + sin(_glow * 9.0) * 0.6 + sin(_glow * 23.0) * 0.3
		flame.scale = Vector3(1, 1.0 + sin(_glow * 11.0) * 0.08, 1)
		var cm: StandardMaterial3D = get_meta("coal_mat")
		cm.emission_energy_multiplier = minf(_glow * 2.0, 2.5) + sin(_glow * 5.0) * 0.4
		(get_meta("halo") as Node3D).visible = true
		if beam.visible and beam.transparency >= 0.99:
			beam.visible = false
