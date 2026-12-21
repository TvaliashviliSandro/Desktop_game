class_name OzzPilgrimRig
extends Node3D
## A hooded, robed pilgrim animated by guillaumeblanc/ozz-animation through the
## ozz_godot GDExtension (OzzPilgrimAnimator).
##
## Builds at runtime: Skeleton3D (bones mirrored from the ozz skeleton), a
## procedurally generated skinned robe/hood/sleeves/staff mesh bound with a
## Skin, and an OzzPilgrimAnimator that samples+blends walk/idle/sing clips.
##
## Usage:
##   var rig := OzzPilgrimRig.new()
##   add_child(rig)
##   if rig.is_active(): rig.set_motion(speed_mps, singing)
##
## If the extension isn't loaded (ClassDB.class_exists("OzzPilgrimAnimator")
## is false) the rig builds nothing and is_active() returns false, so the
## caller can fall back to its own visuals.
## The model faces -Z (Godot forward), feet at y=0, ~1.65 m tall with hood.

## Robe / hood / trim / skin / staff colours (vertex colours).
@export var robe_color := Color(0.42, 0.36, 0.30)
@export var hood_color := Color(0.36, 0.30, 0.25)
@export var trim_color := Color(0.70, 0.58, 0.36)
@export var skin_color := Color(0.80, 0.66, 0.54)
@export var face_shadow_color := Color(0.06, 0.05, 0.05)
@export var staff_color := Color(0.33, 0.22, 0.12)
@export var with_staff := true
## Walk speed (m/s) at which the walk clip plays at 1x and fully replaces idle.
@export var walk_reference_speed := 1.4
## Seconds-ish smoothing for blend-weight changes.
@export var blend_sharpness := 6.0
## Advance automatically in _process using the last set_motion() values.
@export var auto_advance := true

var skeleton: Skeleton3D
var mesh_instance: MeshInstance3D
var animator: Node  # OzzPilgrimAnimator when the extension is present

var _target_speed := 0.0
var _target_singing := false
var _w_walk := 0.0
var _w_idle := 1.0
var _w_sing := 0.0
var _active := false
var _bone_idx := {}


func _ready() -> void:
	_build()


func is_active() -> bool:
	return _active


func _build() -> void:
	if _active or not ClassDB.class_exists("OzzPilgrimAnimator"):
		return
	animator = ClassDB.instantiate("OzzPilgrimAnimator")
	if animator == null or not animator.build_default_rig():
		animator = null
		return
	animator.name = "OzzAnimator"
	skeleton = Skeleton3D.new()
	skeleton.name = "Skeleton3D"
	add_child(skeleton)
	animator.setup_skeleton(skeleton)
	for i in skeleton.get_bone_count():
		_bone_idx[skeleton.get_bone_name(i)] = i

	mesh_instance = MeshInstance3D.new()
	mesh_instance.name = "PilgrimMesh"
	mesh_instance.mesh = _build_mesh()
	mesh_instance.skin = skeleton.create_skin_from_rest_transforms()
	skeleton.add_child(mesh_instance)
	mesh_instance.skeleton = NodePath("..")

	add_child(animator)
	animator.skeleton_path = animator.get_path_to(skeleton)
	animator.idle_weight = 1.0
	animator.walk_weight = 0.0
	animator.sing_weight = 0.0
	animator.advance(0.0)
	_active = true


## speed: horizontal speed in m/s (0 = idle). singing: blend into the sing clip.
func set_motion(speed: float, singing: bool) -> void:
	_target_speed = maxf(speed, 0.0)
	_target_singing = singing


## Snap weights to the current targets (no smoothing), e.g. right after spawn.
func snap_weights() -> void:
	if _active:
		_update_weights(1000.0)


func _process(delta: float) -> void:
	if _active and auto_advance:
		step(delta)


## Updates blend weights toward the set_motion() targets and advances ozz.
func step(delta: float) -> void:
	if not _active:
		return
	_update_weights(delta)
	animator.advance(delta)


func _update_weights(delta: float) -> void:
	var walk_t := clampf(_target_speed / maxf(walk_reference_speed * 0.5, 0.01), 0.0, 1.0)
	var sing_t := 1.0 if _target_singing else 0.0
	# Singing while walking: keep legs walking, but mostly sing upper body is not
	# separable with full-body clips, so share the weight.
	var tw_walk := walk_t * (1.0 - 0.6 * sing_t)
	var tw_sing := sing_t * (1.0 - 0.4 * walk_t)
	var tw_idle := (1.0 - walk_t) * (1.0 - sing_t)
	var k := clampf(delta * blend_sharpness, 0.0, 1.0)
	_w_walk = lerpf(_w_walk, tw_walk, k)
	_w_sing = lerpf(_w_sing, tw_sing, k)
	_w_idle = lerpf(_w_idle, tw_idle, k)
	animator.walk_weight = _w_walk
	animator.sing_weight = _w_sing
	animator.idle_weight = maxf(_w_idle, 0.001)
	animator.speed = clampf(_target_speed / maxf(walk_reference_speed, 0.01), 0.5, 2.5) if _target_speed > 0.05 else 1.0


# ---------------------------------------------------------------- mesh -----

func _rest_pos(bone: String) -> Vector3:
	return skeleton.get_bone_global_rest(_bone_idx[bone]).origin


func _vert(st: SurfaceTool, p: Vector3, n: Vector3, c: Color, w: Dictionary) -> void:
	# w: {bone_name: weight}; up to 4 influences.
	var pairs := []
	for b in w:
		if w[b] > 0.0001:
			pairs.append([_bone_idx[b], float(w[b])])
	pairs.sort_custom(func(a, b): return a[1] > b[1])
	var bones := PackedInt32Array([0, 0, 0, 0])
	var weights := PackedFloat32Array([0, 0, 0, 0])
	var total := 0.0
	for i in mini(4, pairs.size()):
		total += pairs[i][1]
	for i in mini(4, pairs.size()):
		bones[i] = pairs[i][0]
		weights[i] = pairs[i][1] / total
	st.set_color(c)
	st.set_normal(n)
	st.set_bones(bones)
	st.set_weights(weights)
	st.add_vertex(p)


## Generic lathe/tube: rings = [{c: Vector3 centre, r: Vector2 radii(x,z), w: Callable(angle_dir)->Dictionary, col: Color}]
func _tube(st: SurfaceTool, rings: Array, segs: int, cap_top := false, cap_bottom := false) -> void:
	var pts := []
	for ring in rings:
		var row := []
		for s in segs + 1:
			var a := TAU * float(s) / float(segs)
			var d := Vector3(cos(a), 0.0, sin(a))
			var axis_x: Vector3 = ring.get("ax", Vector3.RIGHT)
			var axis_z: Vector3 = ring.get("az", Vector3.BACK)
			var off: Vector3 = axis_x * d.x * ring.r.x + axis_z * d.z * ring.r.y
			row.append({"p": ring.c + off, "n": off.normalized(), "d": d, "ring": ring})
		pts.append(row)
	for i in pts.size() - 1:
		for s in segs:
			var q := [pts[i][s], pts[i][s + 1], pts[i + 1][s + 1], pts[i + 1][s]]
			for idx in [0, 2, 1, 0, 3, 2]:
				var v: Dictionary = q[idx]
				var ring: Dictionary = v.ring
				_vert(st, v.p, v.n, ring.col, ring.w.call(v.p, v.d))
	for capinfo in [[cap_top, pts.size() - 1, 1.0], [cap_bottom, 0, -1.0]]:
		if not capinfo[0]:
			continue
		var row: Array = pts[capinfo[1]]
		var ring: Dictionary = row[0].ring
		var nrm: Vector3 = Vector3.UP * float(capinfo[2])
		var cw: Dictionary = ring.w.call(ring.c, Vector3.ZERO)
		for s in segs:
			var tri := [ring.c, row[s].p, row[s + 1].p] if capinfo[2] < 0.0 else [ring.c, row[s + 1].p, row[s].p]
			for p in tri:
				_vert(st, p, nrm, ring.col, cw)


func _w_torso(p: Vector3, _d: Vector3) -> Dictionary:
	var y := p.y
	var hips_y := _rest_pos("hips").y
	var spine_y := _rest_pos("spine").y
	var chest_y := _rest_pos("chest").y
	if y >= chest_y:
		return {"chest": 1.0}
	if y >= spine_y:
		var t := (y - spine_y) / (chest_y - spine_y)
		return {"spine": 1.0 - t, "chest": t}
	if y >= hips_y:
		var t2 := (y - hips_y) / (spine_y - hips_y)
		return {"hips": 1.0 - t2, "spine": t2}
	# Skirt: hips blending into the legs on each side, more with depth.
	var f := clampf((hips_y - y) / (hips_y - 0.05), 0.0, 1.0)
	var side := clampf(0.5 + p.x * 3.0, 0.0, 1.0)  # 1 = right (+X)
	var leg := 0.75 * f
	var knee := clampf((f - 0.45) / 0.55, 0.0, 1.0) * 0.45
	return {
		"hips": 1.0 - leg,
		"thigh_r": leg * side * (1.0 - knee),
		"thigh_l": leg * (1.0 - side) * (1.0 - knee),
		"shin_r": leg * side * knee,
		"shin_l": leg * (1.0 - side) * knee,
	}


func _build_mesh() -> ArrayMesh:
	var st := SurfaceTool.new()
	st.set_skin_weight_count(SurfaceTool.SKIN_4_WEIGHTS)
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var segs := 14
	var torso_w := Callable(self, "_w_torso")
	var chest_y := _rest_pos("chest").y

	# Robe: hem -> waist -> chest -> shoulders (lathe).
	var robe_profile := [
		[0.03, 0.40, 0.34, trim_color], [0.10, 0.39, 0.33, trim_color],
		[0.11, 0.38, 0.32, robe_color], [0.45, 0.31, 0.26, robe_color],
		[0.80, 0.24, 0.20, robe_color], [0.98, 0.21, 0.17, robe_color],
		[1.10, 0.21, 0.16, robe_color], [1.25, 0.22, 0.16, robe_color],
		[chest_y + 0.06, 0.22, 0.15, robe_color], [chest_y + 0.12, 0.14, 0.11, robe_color],
	]
	var rings := []
	for e in robe_profile:
		rings.append({"c": Vector3(0, e[0], 0.01), "r": Vector2(e[1], e[2]), "w": torso_w, "col": e[3]})
	_tube(st, rings, segs, true, true)

	# Hood: neck -> cowl -> pointed tip, pushed slightly back.
	var head := _rest_pos("head")
	var hood_w := func(p: Vector3, _d: Vector3) -> Dictionary:
		var t := clampf((p.y - (head.y - 0.12)) / 0.14, 0.0, 1.0)
		return {"chest": (1.0 - t) * 0.5, "neck": (1.0 - t) * 0.5, "head": t}
	var hood_profile := [
		[head.y - 0.13, 0.20, 0.17, 0.02], [head.y - 0.06, 0.15, 0.15, 0.02],
		[head.y + 0.04, 0.135, 0.145, 0.03], [head.y + 0.12, 0.12, 0.13, 0.04],
		[head.y + 0.18, 0.08, 0.09, 0.06], [head.y + 0.23, 0.02, 0.02, 0.09],
	]
	rings = []
	for e in hood_profile:
		rings.append({"c": Vector3(0, e[0], e[3]), "r": Vector2(e[1], e[2]), "w": hood_w, "col": hood_color})
	_tube(st, rings, segs, true, false)

	# Face: a dark recessed oval in the hood opening (bound to head), with a
	# hint of skin at the chin.
	var head_w := func(_p: Vector3, _d: Vector3) -> Dictionary: return {"head": 1.0}
	var fc := head + Vector3(0, 0.0, -0.135)
	_disc(st, fc, Vector2(0.085, 0.11), Vector3(0, 0, -1), face_shadow_color, head_w, 12)
	_disc(st, fc + Vector3(0, -0.07, -0.004), Vector2(0.05, 0.03), Vector3(0, 0, -1), skin_color.darkened(0.35), head_w, 10)

	# Sleeves (bell sleeves) + hands, for each side.
	for side: String in ["l", "r"]:
		var ua := _rest_pos("upperarm_" + side)
		var fa := _rest_pos("forearm_" + side)
		var hd := _rest_pos("hand_" + side)
		var ub: String = "upperarm_" + side
		var fb: String = "forearm_" + side
		var hb: String = "hand_" + side
		var sleeve_w := func(p: Vector3, _d: Vector3) -> Dictionary:
			if p.y >= ua.y - 0.02:
				return {"chest": 0.5, ub: 0.5}
			if p.y >= fa.y + 0.03:
				var t := clampf((ua.y - p.y) / (ua.y - fa.y), 0.0, 1.0)
				return {ub: 1.0 - t * 0.3, fb: t * 0.3}
			if p.y >= fa.y - 0.03:
				return {ub: 0.5, fb: 0.5}
			return {fb: 1.0}
		var sx := 1.0 if side == "r" else -1.0
		var sleeve := [
			[ua + Vector3(-0.02 * sx, 0.02, 0), 0.085, robe_color],
			[ua + Vector3(0.0, -0.10, 0), 0.075, robe_color],
			[fa, 0.07, robe_color],
			[fa.lerp(hd, 0.6), 0.085, robe_color],
			[hd + Vector3(0, 0.03, 0), 0.105, trim_color],
			[hd + Vector3(0, 0.01, 0), 0.10, trim_color],
		]
		rings = []
		for e in sleeve:
			rings.append({"c": e[0], "r": Vector2(e[1], e[1]), "w": sleeve_w, "col": e[2]})
		_tube(st, rings, 10, false, false)
		var hand_w := func(_p: Vector3, _d: Vector3) -> Dictionary: return {hb: 1.0}
		_blob(st, hd + Vector3(0, -0.05, 0), Vector3(0.04, 0.06, 0.045), skin_color, hand_w)

		# Feet poking out under the hem.
		var ft := _rest_pos("foot_" + side)
		var fb2: String = "foot_" + side
		var foot_w := func(_p: Vector3, _d: Vector3) -> Dictionary: return {fb2: 1.0}
		_blob(st, ft + Vector3(0, -0.02, -0.06), Vector3(0.055, 0.04, 0.12), Color(0.18, 0.13, 0.10), foot_w)

	# Staff, skinned to the right hand (the clips keep it upright).
	if with_staff:
		var grip := _rest_pos("hand_r") + Vector3(0, -0.06, -0.01)
		var staff_w := func(_p: Vector3, _d: Vector3) -> Dictionary: return {"hand_r": 1.0}
		rings = []
		for e in [[-0.80, 0.016], [0.70, 0.019], [0.86, 0.024], [0.92, 0.03], [0.97, 0.012]]:
			rings.append({"c": grip + Vector3(0, e[0], 0), "r": Vector2(e[1], e[1]), "w": staff_w, "col": staff_color})
		_tube(st, rings, 6, true, true)

	st.index()
	var mesh := st.commit()
	var mat := StandardMaterial3D.new()
	mat.vertex_color_use_as_albedo = true
	mat.roughness = 0.92
	mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	mesh.surface_set_material(0, mat)
	return mesh


func _disc(st: SurfaceTool, c: Vector3, r: Vector2, n: Vector3, col: Color, w: Callable, segs: int) -> void:
	var right := n.cross(Vector3.UP).normalized()
	var up := right.cross(n).normalized()
	var ww: Dictionary = w.call(c, Vector3.ZERO)
	for s in segs:
		var a0 := TAU * float(s) / float(segs)
		var a1 := TAU * float(s + 1) / float(segs)
		var p0 := c + right * cos(a0) * r.x + up * sin(a0) * r.y
		var p1 := c + right * cos(a1) * r.x + up * sin(a1) * r.y
		for p in [c, p1, p0]:
			_vert(st, p, n, col, ww)


func _blob(st: SurfaceTool, c: Vector3, r: Vector3, col: Color, w: Callable) -> void:
	# Low-poly ellipsoid.
	var ww: Dictionary = w.call(c, Vector3.ZERO)
	var lat := 5
	var lon := 8
	for i in lat:
		var t0 := PI * float(i) / lat - PI * 0.5
		var t1 := PI * float(i + 1) / lat - PI * 0.5
		for j in lon:
			var p0 := TAU * float(j) / lon
			var p1 := TAU * float(j + 1) / lon
			var q := [
				Vector3(cos(t0) * cos(p0), sin(t0), cos(t0) * sin(p0)),
				Vector3(cos(t0) * cos(p1), sin(t0), cos(t0) * sin(p1)),
				Vector3(cos(t1) * cos(p1), sin(t1), cos(t1) * sin(p1)),
				Vector3(cos(t1) * cos(p0), sin(t1), cos(t1) * sin(p0)),
			]
			for idx in [0, 2, 1, 0, 3, 2]:
				var u: Vector3 = q[idx]
				_vert(st, c + u * r, u, col, ww)
