class_name BakedPilgrimAnimator
extends Node
## Drop-in stand-in for the C++ OzzPilgrimAnimator, for PCs where the ozz_godot extension does not
## load. Plays the walk/idle/sing clips that ozz-animation produced (recorded by
## tools/bake_pilgrim_anim.gd into baked_pilgrim_anim.bin) and blends them by weight, so the
## pilgrims look and move the same either way.

const DATA := "res://addons/ozz_godot/baked_pilgrim_anim.bin"
static var _data: Dictionary = {}

var walk_weight := 0.0
var idle_weight := 1.0
var sing_weight := 0.0
var speed := 1.0
var skeleton_path: NodePath
var _t := {"walk": 0.0, "idle": 0.0, "sing": 0.0}
var _skel: Skeleton3D


func build_default_rig() -> bool:
	if _data.is_empty():
		var fa := FileAccess.open(DATA, FileAccess.READ)
		if fa == null:
			push_warning("Hushward: no baked pilgrim animation data")
			return false
		_data = fa.get_var()
	return not _data.is_empty()


func setup_skeleton(skel: Skeleton3D) -> void:
	for b in _data.bones:
		skel.add_bone(b.name)
	for i in _data.bones.size():
		var b: Dictionary = _data.bones[i]
		skel.set_bone_parent(i, b.parent)
		skel.set_bone_rest(i, b.rest)
		skel.set_bone_pose(i, b.rest)


func reset_time() -> void:
	for k in _t:
		_t[k] = 0.0


func _sample(clip: String, bone: int) -> Array:
	var c: Dictionary = _data.clips[clip]
	var frames: Array = c.frames
	var n := frames.size()
	var u: float = fposmod(_t[clip], c.duration) / c.duration * n
	var f0 := int(floor(u)) % n
	var f1 := (f0 + 1) % n
	var a: float = u - floor(u)
	var p0: Array = frames[f0][bone]
	var p1: Array = frames[f1][bone]
	return [(p0[0] as Vector3).lerp(p1[0], a), (p0[1] as Quaternion).slerp(p1[1], a), (p0[2] as Vector3).lerp(p1[2], a)]


func advance(delta: float) -> bool:
	if _skel == null:
		_skel = get_node_or_null(skeleton_path) as Skeleton3D
		if _skel == null:
			return false
	_t["walk"] += delta * speed
	_t["idle"] += delta
	_t["sing"] += delta
	var ws := {"walk": walk_weight, "idle": idle_weight, "sing": sing_weight}
	var total := walk_weight + idle_weight + sing_weight
	if total <= 0.0001:
		ws.idle = 1.0
		total = 1.0
	for i in _skel.get_bone_count():
		var pos := Vector3.ZERO
		var scl := Vector3.ZERO
		var q := Quaternion(0, 0, 0, 0)
		var first := Quaternion.IDENTITY
		var have_first := false
		for clip in ws:
			var w: float = ws[clip] / total
			if w <= 0.0:
				continue
			var s := _sample(clip, i)
			pos += (s[0] as Vector3) * w
			scl += (s[2] as Vector3) * w
			var r: Quaternion = s[1]
			if not have_first:
				first = r
				have_first = true
			elif first.dot(r) < 0.0:
				r = -r  # keep quaternions in the same hemisphere before averaging
			q += r * w
		_skel.set_bone_pose_position(i, pos)
		_skel.set_bone_pose_rotation(i, q.normalized())
		_skel.set_bone_pose_scale(i, scl)
	return true
