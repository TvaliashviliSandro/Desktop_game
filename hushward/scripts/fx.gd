class_name Fx
extends RefCounted
## Effekseer effects (EffekseerForGodot4 GDExtension). Silently does nothing if the extension
## is not available on this platform, so the game still runs.

const DIR := "res://assets/effects/"
static var _loader: GDScript = null


static func available() -> bool:
	return ClassDB.class_exists("EffekseerEmitter3D")


static func _get_loader() -> GDScript:
	if _loader == null and available():
		_loader = load("res://addons/effekseer/runtime/efk_runtime_loader.gd")
	return _loader


## One-shot effect that frees itself.
static func burst(parent: Node, file: String, pos: Vector3, scale: float) -> Node3D:
	var l := _get_loader()
	if l == null:
		return null
	var em: Node3D = l.spawn(parent, DIR + file, pos)
	if em:
		em.scale = Vector3.ONE * scale
	return em


## Effect that replays forever (e.g. a beacon fire).
static func looping(parent: Node, file: String, local_pos: Vector3, scale: float) -> Node3D:
	var l := _get_loader()
	if l == null:
		return null
	var fx: Node3D = ClassDB.instantiate("EffekseerEmitter3D")
	fx.set("effect", l.load_effect(DIR + file))
	fx.set("autoplay", false)
	fx.position = local_pos
	fx.scale = Vector3.ONE * scale
	parent.add_child(fx)
	fx.call("play")
	fx.connect("finished", func() -> void: fx.call("play"))
	return fx
