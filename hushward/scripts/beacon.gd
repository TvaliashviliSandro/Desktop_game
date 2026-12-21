class_name Beacon
extends Node3D
## A stone cairn with a cold brazier. Pilgrims who reach it sing; the song lights it.

signal lit(b: Beacon)

var index := 0
enum Kind { CAIRN, DEEP_BELL, GATHERING }
var kind := Kind.CAIRN
const KIND_NAMES := ["Cairn", "Deep Bell", "Gathering Fire"]
const KIND_COLORS := [Color(1.0, 0.6, 0.3), Color(0.55, 0.75, 1.0), Color(1.0, 0.82, 0.35)]
var is_lit := false
var singers := 0
var fire_light: OmniLight3D
var beam: MeshInstance3D
var flame: MeshInstance3D
var embers: GPUParticles3D
var _glow := 0.0


func _ready() -> void:
	var stone := StandardMaterial3D.new()
	stone.albedo_color = Color(0.34, 0.34, 0.37)
	stone.roughness = 0.9
	var rng := RandomNumberGenerator.new()
	rng.seed = index * 7919 + 17
	# stacked cairn stones
	var y := 0.0
	for i in 6:
		var r := 1.25 - i * 0.17 + rng.randf_range(-0.08, 0.08)
		var m := MeshInstance3D.new()
		var sm := SphereMesh.new()
		sm.radius = r
		sm.height = r * 0.9
		sm.radial_segments = 9
		sm.rings = 5
		m.mesh = sm
		m.material_override = stone
		m.position = Vector3(rng.randf_range(-0.1, 0.1), y + r * 0.35, rng.randf_range(-0.1, 0.1))
		m.rotation.y = rng.randf() * TAU
		add_child(m)
		y += r * 0.62
	# brazier bowl
	var bowl := MeshInstance3D.new()
	var cm := CylinderMesh.new()
	cm.top_radius = 0.55
	cm.bottom_radius = 0.25
	cm.height = 0.35
	bowl.mesh = cm
	var iron := StandardMaterial3D.new()
	iron.albedo_color = Color(0.1, 0.09, 0.08)
	iron.metallic = 0.6
	iron.roughness = 0.5
	bowl.material_override = iron
	bowl.position.y = y + 0.15
	add_child(bowl)

	flame = MeshInstance3D.new()
	var fm := SphereMesh.new()
	fm.radius = 0.4
	fm.height = 1.3
	flame.mesh = fm
	var fmat := StandardMaterial3D.new()
	fmat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	fmat.albedo_color = Color(1.0, 0.55, 0.2)
	fmat.emission_enabled = true
	fmat.emission = Color(1.0, 0.5, 0.15)
	fmat.emission_energy_multiplier = 8.0
	flame.material_override = fmat
	flame.position.y = y + 0.8
	flame.visible = false
	add_child(flame)

	fire_light = OmniLight3D.new()
	fire_light.light_color = Color(1.0, 0.6, 0.3)
	fire_light.light_energy = 0.0
	fire_light.omni_range = 26.0
	fire_light.shadow_enabled = true
	fire_light.position.y = y + 1.0
	add_child(fire_light)

	# A faint pale beam marks an unlit beacon so the player can find it from afar.
	beam = MeshInstance3D.new()
	var bm := CylinderMesh.new()
	bm.top_radius = 0.6
	bm.bottom_radius = 0.6
	bm.height = 120.0
	bm.cap_top = false
	bm.cap_bottom = false
	beam.mesh = bm
	var beam_mat := StandardMaterial3D.new()
	beam_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	beam_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	beam_mat.albedo_color = Color(0.7, 0.8, 1.0, 0.07)
	beam_mat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	beam_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	beam.material_override = beam_mat
	beam.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	beam.position.y = 60.0
	add_child(beam)

	embers = GPUParticles3D.new()
	embers.amount = 90
	embers.lifetime = 2.5
	embers.emitting = false
	embers.position.y = y + 0.6
	var pm := ParticleProcessMaterial.new()
	pm.direction = Vector3.UP
	pm.spread = 25.0
	pm.initial_velocity_min = 1.5
	pm.initial_velocity_max = 4.0
	pm.gravity = Vector3(0, 0.6, 0)
	pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
	pm.emission_sphere_radius = 0.4
	pm.scale_min = 0.5
	pm.scale_max = 1.2
	pm.turbulence_enabled = true
	pm.turbulence_noise_strength = 1.5
	embers.process_material = pm
	var quad := QuadMesh.new()
	quad.size = Vector2(0.07, 0.07)
	var emat := StandardMaterial3D.new()
	emat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	emat.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	emat.albedo_color = Color(1.0, 0.6, 0.25)
	emat.emission_enabled = true
	emat.emission = Color(1.0, 0.55, 0.2)
	emat.emission_energy_multiplier = 6.0
	quad.material = emat
	embers.draw_pass_1 = quad
	add_child(embers)
	var kc: Color = KIND_COLORS[kind]
	fire_light.light_color = kc
	(flame.material_override as StandardMaterial3D).emission = kc
	(flame.material_override as StandardMaterial3D).albedo_color = kc
	var bmat := beam.material_override as StandardMaterial3D
	bmat.albedo_color = Color(kc.r, kc.g, kc.b, 0.09 if kind != Kind.CAIRN else 0.07)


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
		flame.scale = Vector3(1, 1.0 + sin(_glow * 11.0) * 0.12, 1)
