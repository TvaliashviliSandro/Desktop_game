class_name Hush
extends Node3D
## The rising silence. A huge fog surface that follows the camera, plus a FogVolume beneath it.

var level := -30.0
var rate := 0.05          # metres per second, grows with every beacon
var recede_to := -INF
var surface: MeshInstance3D
var fog: FogVolume
var follow: Node3D


func _ready() -> void:
	surface = MeshInstance3D.new()
	var pm := PlaneMesh.new()
	pm.size = Vector2(4000, 4000)
	pm.subdivide_width = 1
	pm.subdivide_depth = 1
	surface.mesh = pm
	var mat := ShaderMaterial.new()
	mat.shader = load("res://shaders/hush.gdshader")
	surface.material_override = mat
	surface.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(surface)

	fog = FogVolume.new()
	fog.size = Vector3(1400, 60, 1400)
	var fm := FogMaterial.new()
	fm.density = 0.25
	fm.albedo = Color(0.05, 0.06, 0.09)
	fm.height_falloff = 0.0
	fog.material = fm
	add_child(fog)


func _process(delta: float) -> void:
	if recede_to > -INF and level > recede_to:
		level = maxf(recede_to, level - delta * 1.5)
		if level <= recede_to:
			recede_to = -INF
	else:
		level += rate * delta
	# a surge: the Hush swells fast for a while, then sinks back partway
	if _surge_t > 0.0:
		_surge_t -= delta
		level += _surge_rate * delta
		if _surge_t <= 0.0:
			recede(_surge_back)
	var c := Vector3.ZERO
	if follow:
		c = follow.global_position
	surface.global_position = Vector3(snappedf(c.x, 50.0), level, snappedf(c.z, 50.0))
	fog.global_position = Vector3(surface.global_position.x, level - 30.0, surface.global_position.z)


var _surge_t := 0.0
var _surge_rate := 0.0
var _surge_back := 0.0


func surge(height: float, duration: float) -> void:
	_surge_t = duration
	_surge_rate = height / duration
	_surge_back = height * 0.6


func is_surging() -> bool:
	return _surge_t > 0.0


func recede(amount: float) -> void:
	recede_to = level - amount
