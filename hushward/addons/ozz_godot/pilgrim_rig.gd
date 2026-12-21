class_name OzzPilgrimRig
extends Node3D
## A hooded, robed pilgrim animated by guillaumeblanc/ozz-animation through the
## ozz_godot GDExtension (OzzPilgrimAnimator).
##
## Builds at runtime: Skeleton3D (bones mirrored from the ozz skeleton), a
## procedurally generated, smooth-shaded skinned mesh (robe with folds, shoulder
## mantle, deep pointed hood with a dark face and two faint eyes, bell sleeves,
## belt + sash + satchel + prayer beads, legs and boots, crooked staff) bound
## with a Skin, a small hanging lantern that swings on the staff's crook, and an
## OzzPilgrimAnimator that samples+blends walk/idle/sing clips.
##
## Usage:
##   var rig := OzzPilgrimRig.new()
##   add_child(rig)
##   if rig.is_active(): rig.set_motion(speed_mps, singing)
##
## If the extension isn't loaded (ClassDB.class_exists("OzzPilgrimAnimator")
## is false) the rig builds nothing and is_active() returns false, so the
## caller can fall back to its own visuals.
## The model faces -Z (Godot forward), feet at y=0, ~1.75 m tall with hood.
##
## The geometry (positions, normals, skin weights) is generated once and cached
## per with_staff value; each instance only recolours it, so spawning many
## pilgrims is cheap. get_lantern_node() returns a Node3D at the centre of the
## glowing lantern glass (it swings), handy for parenting an OmniLight3D.

## Robe / hood / trim / skin / staff colours (vertex colours).
@export var robe_color := Color(0.42, 0.36, 0.30)
@export var hood_color := Color(0.36, 0.30, 0.25)
@export var trim_color := Color(0.70, 0.58, 0.36)
@export var skin_color := Color(0.80, 0.66, 0.54)
@export var face_shadow_color := Color(0.06, 0.05, 0.05)
@export var staff_color := Color(0.33, 0.22, 0.12)
@export var with_staff := true
## The small lantern hanging from the staff's crook (needs with_staff).
@export var with_lantern := true
## Glow colour of the lantern glass.
@export var lantern_color := Color(1.0, 0.70, 0.36)
@export var lantern_glow_energy := 5.0
## Glow colour of the two faint eyes inside the hood (alpha 0 = no eyes).
@export var eye_color := Color(1.0, 0.86, 0.62, 1.0)
## Walk speed (m/s) at which the walk clip plays at 1x and fully replaces idle.
@export var walk_reference_speed := 1.4
## Seconds-ish smoothing for blend-weight changes.
@export var blend_sharpness := 6.0
## Advance automatically in _process using the last set_motion() values.
@export var auto_advance := true

var skeleton: Skeleton3D
var mesh_instance: MeshInstance3D
var animator: Node  # OzzPilgrimAnimator when the extension is present
var lantern_pivot: Node3D  # hang point on the crook; swings (pendulum)
var lantern_center: Node3D  # centre of the glowing glass, child of lantern_pivot

var _target_speed := 0.0
var _target_singing := false
var _w_walk := 0.0
var _w_idle := 1.0
var _w_sing := 0.0
var _active := false
var _bone_idx := {}

var _hand_r := -1
var _hang_offset := Vector3.ZERO  # crook tip, in hand_r rest-local space
var _swing := Vector2.ZERO  # pendulum angles (about local X, about local Z)
var _swing_vel := Vector2.ZERO
var _prev_hang := Vector3.ZERO
var _prev_vel := Vector3.ZERO
var _swing_frames := 0

const ID_ROBE := 0
const ID_HOOD := 1
const ID_TRIM := 2
const ID_SKIN := 3
const ID_FACE := 4
const ID_STAFF := 5
const ID_BOOT := 6
const ID_LEG := 7
const ID_LEATHER := 8
const ID_BEAD := 9
const ID_METAL := 10
const ID_EYE := 11

const SEGS := 28  # radial segments of the big cloth shapes

static var _template_cache := {}
static var _mat_cloth: StandardMaterial3D
static var _mat_metal: StandardMaterial3D
static var _glow_mats := {}


func _ready() -> void:
	_build()


func is_active() -> bool:
	return _active


## Node3D at the centre of the lantern glass (null without staff/lantern).
func get_lantern_node() -> Node3D:
	return lantern_center


func _build() -> void:
	if _active:
		return
	# ozz-animation (C++ GDExtension) when it loads; otherwise the same clips, recorded from ozz,
	# played back in GDScript, so the pilgrims look and move the same on every PC.
	if ClassDB.class_exists("OzzPilgrimAnimator"):
		animator = ClassDB.instantiate("OzzPilgrimAnimator")
	else:
		animator = load("res://addons/ozz_godot/baked_pilgrim_animator.gd").new()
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
	_hand_r = _bone_idx.get("hand_r", -1)

	var key := "staff" if with_staff else "plain"
	if not _template_cache.has(key):
		_template_cache[key] = _build_template(with_staff)
	var tpl: Dictionary = _template_cache[key]
	_hang_offset = tpl.hang_offset

	mesh_instance = MeshInstance3D.new()
	mesh_instance.name = "PilgrimMesh"
	mesh_instance.mesh = _instance_mesh(tpl)
	mesh_instance.skin = skeleton.create_skin_from_rest_transforms()
	skeleton.add_child(mesh_instance)
	mesh_instance.skeleton = NodePath("..")

	if with_staff and with_lantern:
		_build_lantern(tpl)

	add_child(animator)
	animator.skeleton_path = animator.get_path_to(skeleton)
	animator.idle_weight = 1.0
	animator.walk_weight = 0.0
	animator.sing_weight = 0.0
	animator.advance(0.0)
	_active = true
	_update_lantern(0.0)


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
	_update_lantern(delta)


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


# ------------------------------------------------------------- lantern -----

func _build_lantern(tpl: Dictionary) -> void:
	lantern_pivot = Node3D.new()
	lantern_pivot.name = "LanternPivot"
	add_child(lantern_pivot)
	var mi := MeshInstance3D.new()
	mi.name = "LanternMesh"
	mi.mesh = _lantern_mesh(tpl)
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	lantern_pivot.add_child(mi)
	lantern_center = Node3D.new()
	lantern_center.name = "LanternCenter"
	lantern_center.position = tpl.lantern_center
	lantern_pivot.add_child(lantern_center)


## Places the lantern at the crook tip and swings it like a damped pendulum
## driven by the hang point's acceleration (in the rig's yaw frame).
func _update_lantern(delta: float) -> void:
	if lantern_pivot == null or _hand_r < 0 or not is_inside_tree():
		return
	var hand := skeleton.get_bone_global_pose(_hand_r)
	var gx := skeleton.global_transform
	var hang := gx * (hand * _hang_offset)
	var gb := global_transform.basis
	var q := gb.get_rotation_quaternion()
	if delta > 0.0001 and _swing_frames > 1:
		var vel := (hang - _prev_hang) / delta
		var acc := (vel - _prev_vel) / delta * 0.6
		_prev_vel = vel
		acc = acc.limit_length(25.0)
		var la := q.inverse() * acc
		var length := 0.11 * gb.get_scale().y
		var g := 9.8 / maxf(length, 0.02)
		var t := minf(delta, 0.05)
		var target_acc := Vector2(la.z / length - g * _swing.x, -la.x / length - g * _swing.y)
		_swing_vel += (target_acc - _swing_vel * 5.0) * t
		_swing += _swing_vel * t
		_swing = _swing.clamp(Vector2(-0.45, -0.45), Vector2(0.45, 0.45))
	elif delta > 0.0001:
		_prev_vel = (hang - _prev_hang) / delta
	_swing_frames += 1
	_prev_hang = hang
	var b := Basis(q * Quaternion.from_euler(Vector3(_swing.x, 0.0, _swing.y))).scaled(gb.get_scale())
	lantern_pivot.global_transform = Transform3D(b, hang)


# ------------------------------------------------------------ materials ----

static func _cloth_material() -> StandardMaterial3D:
	if _mat_cloth == null:
		var m := StandardMaterial3D.new()
		m.vertex_color_use_as_albedo = true
		m.vertex_color_is_srgb = true
		m.roughness = 0.95
		m.metallic_specular = 0.25
		m.diffuse_mode = BaseMaterial3D.DIFFUSE_LAMBERT_WRAP
		m.rim_enabled = true
		m.rim = 0.4  # cool rim from the moon: silhouettes read against the dark
		m.rim_tint = 0.25
		m.cull_mode = BaseMaterial3D.CULL_DISABLED
		_mat_cloth = m
	return _mat_cloth


static func _metal_material() -> StandardMaterial3D:
	if _mat_metal == null:
		var m := StandardMaterial3D.new()
		m.vertex_color_use_as_albedo = true
		m.metallic = 0.7
		m.roughness = 0.42
		_mat_metal = m
	return _mat_metal


static func _shadow_material(c: Color) -> StandardMaterial3D:
	var key := "shadow|" + c.to_html(false)
	if not _glow_mats.has(key):
		var m := StandardMaterial3D.new()
		m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		m.albedo_color = Color(c, 1.0)
		_glow_mats[key] = m
	return _glow_mats[key]


static func _glow_material(c: Color, energy: float) -> StandardMaterial3D:
	var key := "%s|%.2f" % [c.to_html(false), energy]
	if not _glow_mats.has(key):
		var m := StandardMaterial3D.new()
		m.albedo_color = c
		m.emission_enabled = true
		m.emission = c
		m.emission_energy_multiplier = energy
		m.roughness = 0.3
		m.cull_mode = BaseMaterial3D.CULL_DISABLED
		_glow_mats[key] = m
	return _glow_mats[key]


func _palette() -> Array:
	return [
		robe_color, hood_color, trim_color, skin_color, face_shadow_color, staff_color,
		Color(0.15, 0.105, 0.075), Color(0.10, 0.085, 0.08), Color(0.30, 0.19, 0.10),
		Color(0.66, 0.60, 0.50), Color(0.30, 0.22, 0.13), eye_color,
	]


func _colors_for(ids: PackedInt32Array, shade: PackedFloat32Array) -> PackedColorArray:
	var pal := _palette()
	var out := PackedColorArray()
	out.resize(ids.size())
	for i in ids.size():
		var c: Color = pal[ids[i]]
		var s := shade[i]
		out[i] = Color(c.r * s, c.g * s, c.b * s, 1.0)
	return out


func _instance_mesh(tpl: Dictionary) -> ArrayMesh:
	var mesh := ArrayMesh.new()
	var body: Dictionary = tpl.body
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = body.P
	arr[Mesh.ARRAY_NORMAL] = body.N
	arr[Mesh.ARRAY_COLOR] = _colors_for(body.ids, body.shade)
	arr[Mesh.ARRAY_BONES] = body.B
	arr[Mesh.ARRAY_WEIGHTS] = body.W
	arr[Mesh.ARRAY_INDEX] = body.I
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	mesh.surface_set_material(0, _cloth_material())
	var sh: Dictionary = tpl.shadow
	var arr3 := []
	arr3.resize(Mesh.ARRAY_MAX)
	arr3[Mesh.ARRAY_VERTEX] = sh.P
	arr3[Mesh.ARRAY_NORMAL] = sh.N
	arr3[Mesh.ARRAY_BONES] = sh.B
	arr3[Mesh.ARRAY_WEIGHTS] = sh.W
	arr3[Mesh.ARRAY_INDEX] = sh.I
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr3)
	mesh.surface_set_material(mesh.get_surface_count() - 1, _shadow_material(face_shadow_color))
	if eye_color.a > 0.01:
		var eyes: Dictionary = tpl.eyes
		var arr2 := []
		arr2.resize(Mesh.ARRAY_MAX)
		arr2[Mesh.ARRAY_VERTEX] = eyes.P
		arr2[Mesh.ARRAY_NORMAL] = eyes.N
		arr2[Mesh.ARRAY_BONES] = eyes.B
		arr2[Mesh.ARRAY_WEIGHTS] = eyes.W
		arr2[Mesh.ARRAY_INDEX] = eyes.I
		mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr2)
		mesh.surface_set_material(mesh.get_surface_count() - 1, _glow_material(Color(eye_color, 1.0), 2.2))
	return mesh


func _lantern_mesh(tpl: Dictionary) -> ArrayMesh:
	var mesh := ArrayMesh.new()
	var frame: Dictionary = tpl.lantern_frame
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = frame.P
	arr[Mesh.ARRAY_NORMAL] = frame.N
	arr[Mesh.ARRAY_COLOR] = _colors_for(frame.ids, frame.shade)
	arr[Mesh.ARRAY_INDEX] = frame.I
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	mesh.surface_set_material(0, _metal_material())
	var glass: Dictionary = tpl.lantern_glass
	var arr2 := []
	arr2.resize(Mesh.ARRAY_MAX)
	arr2[Mesh.ARRAY_VERTEX] = glass.P
	arr2[Mesh.ARRAY_NORMAL] = glass.N
	arr2[Mesh.ARRAY_INDEX] = glass.I
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr2)
	mesh.surface_set_material(1, _glow_material(Color(lantern_color, 1.0), lantern_glow_energy))
	return mesh


# -------------------------------------------------------- geometry kit -----

## Accumulates an indexed, skinned triangle soup. Shapes are added as grids of
## rows x columns; normals are smooth (area-weighted, welded by position within
## each grid) and the winding is fixed so that Godot sees the outside as front.
class Geo:
	var P := PackedVector3Array()
	var N := PackedVector3Array()
	var ids := PackedInt32Array()
	var shade := PackedFloat32Array()
	var B := PackedInt32Array()
	var W := PackedFloat32Array()
	var I := PackedInt32Array()
	var bone_idx := {}

	func _init(bones: Dictionary) -> void:
		bone_idx = bones

	func _weights(w: Dictionary) -> void:
		var pairs := []
		for b in w:
			if float(w[b]) > 0.0001:
				pairs.append([int(bone_idx.get(b, 0)), float(w[b])])
		pairs.sort_custom(func(x, y): return x[1] > y[1])
		var total := 0.0
		for i in mini(4, pairs.size()):
			total += pairs[i][1]
		for i in 4:
			if i < pairs.size() and total > 0.0:
				B.append(pairs[i][0])
				W.append(pairs[i][1] / total)
			else:
				B.append(0)
				W.append(0.0)

	## rows: Array of PackedVector3Array, all the same length.
	## colfn(p: Vector3, row: int, col: int) -> Vector2(id, shade)
	## wfn(p: Vector3) -> {bone: weight} (or null for an unskinned mesh)
	## orient: 1 = normals point away from the grid centroid, -1 = towards,
	## 0 = rows x cols winding as given (for open ribbons; normal = dRow x dCol).
	func grid(rows: Array, wrap: bool, colfn: Callable, wfn: Variant, orient := 1, flat := false) -> void:
		var nr := rows.size()
		var nc: int = (rows[0] as PackedVector3Array).size()
		var base := P.size()
		var centroid := Vector3.ZERO
		for r in nr:
			var row: PackedVector3Array = rows[r]
			for c in nc:
				var p := row[c]
				centroid += p
				P.append(p)
				N.append(Vector3.ZERO)
				var cs: Vector2 = colfn.call(p, r, c)
				ids.append(int(cs.x))
				shade.append(cs.y)
				if wfn != null:
					_weights((wfn as Callable).call(p))
		centroid /= float(nr * nc)
		var cols := nc if wrap else nc - 1
		var tris := PackedInt32Array()
		var score := 0.0
		for r in nr - 1:
			for c in cols:
				var c1 := (c + 1) % nc
				var a := base + r * nc + c
				var b := base + r * nc + c1
				var d := base + (r + 1) * nc + c1
				var e := base + (r + 1) * nc + c
				tris.append_array([a, b, d, a, d, e])
		# Decide winding: (p1-p0)x(p2-p0) must point INTO the surface for
		# Godot's front face (clockwise), i.e. opposite to the outward normal.
		for t in range(0, tris.size(), 3):
			var p0 := P[tris[t]]
			var n := (P[tris[t + 1]] - p0).cross(P[tris[t + 2]] - p0)
			score += n.dot((p0 + P[tris[t + 1]] + P[tris[t + 2]]) / 3.0 - centroid)
		var flip := false
		if orient == 1:
			flip = score > 0.0
		elif orient == -1:
			flip = score < 0.0
		if flip:
			for t in range(0, tris.size(), 3):
				var tmp := tris[t + 1]
				tris[t + 1] = tris[t + 2]
				tris[t + 2] = tmp
		# Smooth normals: accumulate -(p1-p0)x(p2-p0), weld by position.
		var acc := {}
		var keys := []
		keys.resize(nr * nc)
		for i in nr * nc:
			keys[i] = Vector3i((P[base + i] * 5000.0).round())
		for t in range(0, tris.size(), 3):
			var p0 := P[tris[t]]
			var fn := -(P[tris[t + 1]] - p0).cross(P[tris[t + 2]] - p0)
			for k in 3:
				var vi := tris[t + k] - base
				if flat:
					N[base + vi] += fn
				else:
					acc[keys[vi]] = acc.get(keys[vi], Vector3.ZERO) + fn
		for i in nr * nc:
			var n: Vector3 = N[base + i] if flat else acc.get(keys[i], Vector3.ZERO)
			N[base + i] = n.normalized() if n.length_squared() > 1e-20 else Vector3.UP
		I.append_array(tris)

	func to_dict() -> Dictionary:
		return {"P": P, "N": N, "ids": ids, "shade": shade, "B": B, "W": W, "I": I}


static func _ss(e0: float, e1: float, x: float) -> float:
	return smoothstep(e0, e1, x)


## Cheap deterministic value noise in [-1, 1] for colour variation.
static func _hash3(p: Vector3) -> float:
	var h := sin(p.x * 127.1 + p.y * 311.7 + p.z * 74.7) * 43758.5453
	return (h - floorf(h)) * 2.0 - 1.0


## Catmull-Rom through key rows [y, rx, rz] (Vector3), sub samples per span.
static func _profile(keys: Array, sub: int) -> Array:
	var out := []
	var n := keys.size()
	for i in n - 1:
		var a: Vector3 = keys[i]
		var b: Vector3 = keys[i + 1]
		var pa: Vector3 = keys[maxi(i - 1, 0)]
		var pb: Vector3 = keys[mini(i + 2, n - 1)]
		for s in sub:
			out.append(a.cubic_interpolate(b, pa, pb, float(s) / float(sub)))
	out.append(keys[n - 1])
	return out


## Ring of `segs` points around `axis`-frame (ax, az) at centre c.
static func _ring(c: Vector3, ax: Vector3, az: Vector3, rx: float, rz: float, segs: int, radius_fn := Callable()) -> PackedVector3Array:
	var row := PackedVector3Array()
	for s in segs:
		var a := TAU * float(s) / float(segs)
		var k := 1.0
		if radius_fn.is_valid():
			k = radius_fn.call(a)
		row.append(c + (ax * cos(a) * rx + az * sin(a) * rz) * k)
	return row


## Rings swept along a path (parallel-transport-ish via a side hint).
static func _sweep(path: Array, ra: Array, rb: Array, side_hint: Vector3, segs: int) -> Array:
	var rows := []
	var n := path.size()
	for i in n:
		var p: Vector3 = path[i]
		var t: Vector3 = ((path[mini(i + 1, n - 1)] as Vector3) - (path[maxi(i - 1, 0)] as Vector3)).normalized()
		var side := side_hint - t * side_hint.dot(t)
		if side.length_squared() < 1e-6:
			side = Vector3.FORWARD - t * Vector3.FORWARD.dot(t)
		side = side.normalized()
		var up := t.cross(side).normalized()
		rows.append(_ring(p, side, up, float(ra[i]), float(rb[i]), segs))
	return rows


## Ellipsoid rows (poles included), optionally squared-off (exp < 1).
static func _ellipsoid(c: Vector3, r: Vector3, lat: int, lon: int, basis := Basis(), expo := 1.0, flat_bottom := -INF) -> Array:
	var rows := []
	for i in lat + 1:
		var th := PI * float(i) / float(lat) - PI * 0.5
		var row := PackedVector3Array()
		for j in lon:
			var ph := TAU * float(j) / float(lon)
			var u := Vector3(cos(th) * cos(ph), sin(th), cos(th) * sin(ph))
			if expo != 1.0:
				u = Vector3(signf(u.x) * pow(absf(u.x), expo), signf(u.y) * pow(absf(u.y), expo), signf(u.z) * pow(absf(u.z), expo))
			var p := c + basis * (u * r)
			p.y = maxf(p.y, flat_bottom)
			row.append(p)
		rows.append(row)
	return rows


# -------------------------------------------------------------- template ---

func _rest_pos(bone: String) -> Vector3:
	return skeleton.get_bone_global_rest(_bone_idx[bone]).origin


## Robe body radii at height y (no folds), from the same keys as the robe.
var _robe_keys := [
	Vector3(0.06, 0.375, 0.335), Vector3(0.20, 0.345, 0.305), Vector3(0.45, 0.295, 0.262),
	Vector3(0.70, 0.240, 0.212), Vector3(0.88, 0.205, 0.178), Vector3(1.00, 0.188, 0.160),
	Vector3(1.12, 0.198, 0.165), Vector3(1.25, 0.210, 0.160), Vector3(1.35, 0.180, 0.140),
	Vector3(1.44, 0.08, 0.08),
]


func _robe_radius(y: float) -> Vector2:
	var keys := _robe_keys
	if y <= keys[0].x:
		return Vector2(keys[0].y, keys[0].z)
	for i in keys.size() - 1:
		var a: Vector3 = keys[i]
		var b: Vector3 = keys[i + 1]
		if y <= b.x:
			var t := (y - a.x) / (b.x - a.x)
			return Vector2(lerpf(a.y, b.y, t), lerpf(a.z, b.z, t))
	return Vector2(keys[-1].y, keys[-1].z)


func _robe_fold(a: float, y: float) -> float:
	# Hem folds fading upward, plus small gathers under the belt.
	var amp := 0.075 * (1.0 - _ss(0.05, 0.85, y))
	var f := 0.55 * sin(6.0 * a + 0.8) + 0.30 * sin(11.0 * a + 2.1) + 0.15 * sin(3.0 * a + 0.3)
	var gather := 0.022 * _ss(0.78, 0.95, y) * (1.0 - _ss(1.02, 1.18, y)) * sin(14.0 * a)
	return 1.0 + amp * f + gather


func _w_skirt(p: Vector3) -> Dictionary:
	var hips_y := _rest_pos("hips").y
	var spine_y := _rest_pos("spine").y
	var chest_y := _rest_pos("chest").y
	var neck_y := _rest_pos("neck").y
	var y := p.y
	if y >= chest_y:
		var tn := _ss(chest_y + 0.06, neck_y + 0.04, y)
		return {"chest": 1.0 - 0.5 * tn, "neck": 0.5 * tn}
	if y >= spine_y:
		var t := _ss(spine_y, chest_y, y)
		return {"spine": 1.0 - t, "chest": t}
	if y >= hips_y + 0.02:
		var t2 := _ss(hips_y, spine_y, y)
		return {"hips": 1.0 - t2, "spine": t2}
	# Skirt: hips blending into the legs on each side, more with depth, so the
	# swinging legs push the hem.
	var f := clampf((hips_y + 0.02 - y) / (hips_y - 0.05), 0.0, 1.0)
	var side := _ss(-0.13, 0.13, p.x)  # 1 = right (+X)
	var leg := 0.72 * pow(f, 1.15)
	var knee := _ss(0.45, 1.0, f) * 0.42
	return {
		"hips": 1.0 - leg,
		"thigh_r": leg * side * (1.0 - knee),
		"thigh_l": leg * (1.0 - side) * (1.0 - knee),
		"shin_r": leg * side * knee,
		"shin_l": leg * (1.0 - side) * knee,
	}


func _build_template(staff: bool) -> Dictionary:
	var g := Geo.new(_bone_idx)
	var eyes := Geo.new(_bone_idx)
	var shadow := Geo.new(_bone_idx)  # unlit dark face inside the hood
	var hips := _rest_pos("hips")
	var chest := _rest_pos("chest")
	var neck := _rest_pos("neck")
	var head := _rest_pos("head")
	var wskirt := Callable(self, "_w_skirt")

	# ---- robe: lathe with flared, folded, slightly asymmetric hem ----------
	var prof := _profile(_robe_keys, 2)
	var rows := []
	# Inner lip of the hem (gives the cloth thickness when seen from below).
	var lip := PackedVector3Array()
	for s in SEGS:
		var a := TAU * float(s) / float(SEGS)
		var r0 := _robe_radius(0.16) * 0.97 * _robe_fold(a, 0.16)
		lip.append(Vector3(cos(a) * r0.x, 0.16, sin(a) * r0.y + 0.01))
	rows.append(lip)
	for k in prof.size():
		var e: Vector3 = prof[k]
		var row := PackedVector3Array()
		for s in SEGS:
			var a := TAU * float(s) / float(SEGS)
			var d := Vector3(cos(a), 0.0, sin(a))
			var y := e.x
			# hem: uneven, trailing a little at the back
			var hem_k := 1.0 - _ss(0.06, 0.3, y)
			y += hem_k * (0.028 * sin(a + 1.3) + 0.012 * sin(5.0 * a + 0.4) - 0.022 * maxf(d.z, 0.0))
			y = maxf(y, 0.035) if k == 0 else y
			var fold := _robe_fold(a, e.x)
			var sway := 0.015 * hem_k * sin(a * 2.0 + 0.5)  # asymmetry
			row.append(Vector3(d.x * e.y * fold + sway, y, d.z * e.z * fold + 0.01 + 0.01 * hem_k))
		rows.append(row)
	var robe_col := func(p: Vector3, r: int, _c: int) -> Vector2:
		if r == 0:
			return Vector2(ID_ROBE, 0.28)
		var band := 1.0 - _ss(0.10, 0.125, p.y)
		var sh := lerpf(0.58, 1.0, _ss(0.05, 1.25, p.y)) * (1.0 + 0.05 * _hash3(p))
		if band > 0.5:
			return Vector2(ID_TRIM, 0.75 * (1.0 + 0.05 * _hash3(p)))
		return Vector2(ID_ROBE, sh)
	g.grid(rows, true, robe_col, wskirt, 1)

	# ---- belt / sash band at the waist -------------------------------------
	var belt_y := 1.0
	var br := _robe_radius(belt_y)
	var belt_fn := func(a: float) -> float: return 1.0 + 0.012 * sin(14.0 * a) * 0.3
	rows = [
		_ring(Vector3(0, belt_y - 0.035, 0.01), Vector3.RIGHT, Vector3.BACK, br.x * 0.98, br.y * 0.98, SEGS, belt_fn),
		_ring(Vector3(0, belt_y - 0.028, 0.01), Vector3.RIGHT, Vector3.BACK, br.x + 0.016, br.y + 0.016, SEGS, belt_fn),
		_ring(Vector3(0, belt_y + 0.028, 0.01), Vector3.RIGHT, Vector3.BACK, br.x + 0.014, br.y + 0.014, SEGS, belt_fn),
		_ring(Vector3(0, belt_y + 0.036, 0.01), Vector3.RIGHT, Vector3.BACK, br.x * 0.99, br.y * 0.99, SEGS, belt_fn),
	]
	var w_hips := func(_p: Vector3) -> Dictionary: return {"hips": 0.8, "spine": 0.2}
	g.grid(rows, true, func(p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_TRIM, 0.95 + 0.05 * _hash3(p)), w_hips, 1)

	# Sash knot (front left) + two hanging tails.
	var knot := Vector3(-0.075, belt_y, -br.y - 0.02)
	g.grid(_ellipsoid(knot, Vector3(0.035, 0.03, 0.022), 5, 10), true,
		func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_TRIM, 0.9), w_hips, 1)
	for tail in [[-0.05, 0.40, 0.0], [-0.105, 0.30, 0.08]]:
		var path := []
		var wa := []
		var wb := []
		var n := 7
		for i in n:
			var t := float(i) / float(n - 1)
			var y: float = knot.y - 0.02 - t * float(tail[1])
			var rr := _robe_radius(y)
			var x: float = float(tail[0]) - t * float(tail[2]) - 0.02 * t * t
			var zf := -sqrt(maxf(rr.y * rr.y * (1.0 - x * x / (rr.x * rr.x)), 0.0))
			path.append(Vector3(x, y, minf(zf * _robe_fold(PI * 1.5, y) - 0.022, knot.z + 0.01)))
			wa.append(lerpf(0.022, 0.03, t))
			wb.append(0.005)
		var tail_w := func(p: Vector3) -> Dictionary:
			var f := _ss(belt_y, belt_y - 0.4, p.y)
			return {"hips": 1.0 - 0.6 * f, "thigh_l": 0.6 * f}
		g.grid(_sweep(path, wa, wb, Vector3.RIGHT, 8), true,
			func(p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_TRIM, lerpf(0.9, 0.7, _ss(belt_y, belt_y - 0.4, p.y))), tail_w, 1)

	# Satchel on the left hip (+ flap), hanging from the belt.
	var sat_c := Vector3(-br.x - 0.035, 0.87, 0.05)
	var sat_b := Basis(Vector3.UP, -0.25) * Basis(Vector3.BACK, 0.12)
	var sat_w := func(_p: Vector3) -> Dictionary: return {"hips": 0.65, "thigh_l": 0.35}
	g.grid(_ellipsoid(sat_c, Vector3(0.04, 0.07, 0.085), 5, 10, sat_b, 0.55), true,
		func(p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_LEATHER, 0.85 + 0.1 * _hash3(p)), sat_w, 1)
	g.grid(_ellipsoid(sat_c + sat_b * Vector3(-0.012, 0.035, 0.0), Vector3(0.036, 0.04, 0.09), 4, 10, sat_b, 0.6), true,
		func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_LEATHER, 0.65), sat_w, 1)
	# strap loop up to the belt
	var strap := [sat_c + Vector3(0.0, 0.05, 0.0), sat_c + Vector3(0.012, 0.1, 0.0), Vector3(-br.x - 0.012, belt_y - 0.01, 0.05)]
	g.grid(_sweep(strap, [0.012, 0.012, 0.012], [0.004, 0.004, 0.004], Vector3.BACK, 6), true,
		func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_LEATHER, 0.6), sat_w, 1)

	# Prayer beads hanging in a loop from the belt (front right).
	var bead_w := func(p: Vector3) -> Dictionary:
		var f := _ss(belt_y, belt_y - 0.25, p.y)
		return {"hips": 1.0 - 0.4 * f, "thigh_r": 0.4 * f}
	var nb := 7
	for i in nb:
		var t := float(i) / float(nb - 1)
		var ang := lerpf(-0.95, 0.95, t) * PI * 0.5
		var x := 0.085 + 0.045 * sin(ang)
		var y := belt_y - 0.03 - 0.17 * cos(ang)
		var rr := _robe_radius(y)
		var z := -sqrt(maxf(rr.y * rr.y * (1.0 - x * x / (rr.x * rr.x)), 0.0)) * _robe_fold(PI * 1.5 + x * 4.0, y) - 0.02
		var rb := 0.014 if i == nb / 2 else 0.011
		g.grid(_ellipsoid(Vector3(x, y, z), Vector3(rb, rb, rb), 3, 6), true,
			func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_BEAD, 1.0), bead_w, 1)
	# little pendant under the loop
	var pend := Vector3(0.085, belt_y - 0.235, -_robe_radius(belt_y - 0.235).y - 0.03)
	g.grid(_ellipsoid(pend, Vector3(0.016, 0.026, 0.008), 4, 6), true,
		func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_METAL, 1.6), bead_w, 1)

	# ---- shoulder mantle: short cape with a V point at the back ------------
	var mantle_keys := [
		Vector3(0.0, 0.105, 0.098), Vector3(0.15, 0.185, 0.16), Vector3(0.35, 0.265, 0.205),
		Vector3(0.6, 0.315, 0.235), Vector3(0.85, 0.335, 0.245), Vector3(1.0, 0.34, 0.25),
	]
	var mprof := _profile(mantle_keys, 2)
	rows = []
	var mtop := neck.y + 0.06
	var mbot := func(a: float) -> float:
		var d := Vector3(cos(a), 0.0, sin(a))
		var y := 1.17 - 0.05 * absf(d.x) - 0.12 * pow(maxf(d.z, 0.0), 5.0) + 0.012 * sin(9.0 * a + 0.6)
		return y + 0.03 * pow(maxf(-d.z, 0.0), 3.0)  # a bit shorter at the front
	for k in mprof.size():
		var e: Vector3 = mprof[k]
		var row := PackedVector3Array()
		for s in SEGS:
			var a := TAU * float(s) / float(SEGS)
			var d := Vector3(cos(a), 0.0, sin(a))
			var y := lerpf(mtop, mbot.call(a), e.x)
			var fold := 1.0 + 0.035 * _ss(0.4, 1.0, e.x) * sin(7.0 * a + 1.1)
			row.append(Vector3(d.x * e.y * fold, y, d.z * e.z * fold + 0.02))
		rows.append(row)
	# inner lip turned up
	var mlast: PackedVector3Array = rows[-1]
	var mlip := PackedVector3Array()
	for s in SEGS:
		var p := mlast[s]
		mlip.append(Vector3(p.x * 0.94, p.y + 0.03, (p.z - 0.02) * 0.94 + 0.02))
	rows.append(mlip)
	var nrows_m := rows.size()
	var mantle_w := func(p: Vector3) -> Dictionary:
		var tn := _ss(chest.y + 0.12, mtop, p.y)
		var arm := 0.38 * _ss(0.16, 0.30, absf(p.x)) * (1.0 - tn)
		var w := {"chest": (1.0 - tn * 0.6) * (1.0 - arm), "neck": tn * 0.6 * (1.0 - arm)}
		w["upperarm_r" if p.x > 0.0 else "upperarm_l"] = arm
		return w
	var mantle_col := func(p: Vector3, r: int, _c: int) -> Vector2:
		if r == nrows_m - 1:
			return Vector2(ID_HOOD, 0.3)
		var t := float(r) / float(nrows_m - 2)
		if t > 0.88:
			return Vector2(ID_TRIM, 0.8)
		return Vector2(ID_HOOD, lerpf(1.22, 0.9, t) * (1.0 + 0.05 * _hash3(p)))
	g.grid(rows, true, mantle_col, mantle_w, 1)

	# ---- hood: lathe around the front-back axis, pointed tip, draped cowl --
	var hc := head + Vector3(0, 0.075, 0.02)
	var hood_keys := [  # [v, rx, ry]
		Vector3(0.0, 0.112, 0.135), Vector3(0.12, 0.145, 0.165), Vector3(0.3, 0.165, 0.18),
		Vector3(0.5, 0.165, 0.175), Vector3(0.68, 0.14, 0.15), Vector3(0.82, 0.10, 0.11),
		Vector3(0.93, 0.05, 0.06), Vector3(1.0, 0.004, 0.004),
	]
	var hprof := _profile(hood_keys, 2)
	var HS := 24
	rows = []
	# inner lining ring (dark), recessed into the opening
	var lining := PackedVector3Array()
	var opening := PackedVector3Array()
	for k in hprof.size():
		var e: Vector3 = hprof[k]
		var v := e.x
		var z := lerpf(-0.135, 0.25, v)
		var cy := hc.y + 0.10 * pow(v, 2.2)
		var drape := _ss(0.0, 0.25, v) * (1.0 - _ss(0.55, 0.9, v))
		var row := PackedVector3Array()
		for s in HS:
			var th := TAU * float(s) / float(HS) - PI * 0.5  # s=0 at the bottom
			var sx := cos(th)
			var sy := sin(th)
			var x := e.y * sx
			var y := e.z * sy
			if sy > 0.0:
				y += e.z * 0.32 * pow(sy, 3.0) * _ss(0.2, 0.8, v)  # pointed crest
			else:
				var lo := -sy
				x *= 1.0 + 0.38 * drape * lo * lo
				y *= 1.0 + 0.55 * drape * lo
			var zz := z
			if k == 0:
				zz -= 0.035 * sy + 0.01  # brim overhangs the face
			row.append(Vector3(x, cy + y, zz))
		if k == 0:
			opening = row
		rows.append(row)
	for s in HS:
		var p := opening[s]
		lining.append(Vector3(p.x * 0.86, hc.y + (p.y - hc.y) * 0.86, p.z + 0.05))
	rows.insert(0, lining)
	var hood_w := func(p: Vector3) -> Dictionary:
		var wh := _ss(neck.y - 0.02, head.y + 0.04, p.y)
		return {"head": wh, "neck": (1.0 - wh) * 0.55, "chest": (1.0 - wh) * 0.45}
	var hood_col := func(p: Vector3, r: int, _c: int) -> Vector2:
		if r == 0:
			return Vector2(ID_FACE, 1.0)
		if r == 1:
			return Vector2(ID_TRIM, 0.55)
		return Vector2(ID_HOOD, lerpf(1.0, 1.18, _ss(1.45, 1.75, p.y)) * (1.0 + 0.05 * _hash3(p)))
	g.grid(rows, true, hood_col, hood_w, 1)

	# face: dark ellipsoid filling the hood, with a hint of chin
	var head_w := func(_p: Vector3) -> Dictionary: return {"head": 1.0}
	var fcen := hc + Vector3(0, -0.01, 0.015)
	shadow.grid(_ellipsoid(fcen, Vector3(0.1, 0.12, 0.11), 5, 10), true,
		func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_FACE, 1.0), head_w, 1)
	# two soft glowing eyes (separate emissive surface)
	for sx in [-1.0, 1.0]:
		var ec := fcen + Vector3(0.036 * sx, 0.012, -0.106)
		eyes.grid(_ellipsoid(ec, Vector3(0.015, 0.008, 0.006), 4, 8, Basis(Vector3.BACK, 0.18 * sx)), true,
			func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_EYE, 1.0), head_w, 1)

	# ---- sleeves (bell sleeves with cuffs) and hands -----------------------
	for side: String in ["l", "r"]:
		var sx := 1.0 if side == "r" else -1.0
		var ua := _rest_pos("upperarm_" + side) + Vector3(0.025 * sx, 0.0, 0.0)
		var fa := _rest_pos("forearm_" + side) + Vector3(0.02 * sx, 0.0, 0.0)
		var hd := _rest_pos("hand_" + side) + Vector3(0.015 * sx, 0.0, 0.0)
		var ub: String = "upperarm_" + side
		var fb: String = "forearm_" + side
		var hb: String = "hand_" + side
		var ua_y := ua.y
		var hd_y := hd.y
		var sleeve_w := func(p: Vector3) -> Dictionary:
			var t := clampf((ua_y - p.y) / (ua_y - hd_y), 0.0, 1.2)
			var top := 1.0 - _ss(-0.12, 0.12, t)
			var fw := _ss(0.40, 0.66, t)
			var rest := 1.0 - top * 0.5
			return {"chest": top * 0.5, ub: rest * (1.0 - fw), fb: rest * fw}
		# [centre, radius, id, shade]
		var sl := [
			[ua + Vector3(-0.03 * sx, 0.06, 0.0), 0.075, ID_ROBE, 1.05],
			[ua + Vector3(0.0, 0.0, 0.0), 0.088, ID_ROBE, 1.05],
			[ua.lerp(fa, 0.5), 0.078, ID_ROBE, 1.0],
			[fa + Vector3(0, 0.02, 0), 0.07, ID_ROBE, 0.95],
			[fa.lerp(hd, 0.45), 0.082, ID_ROBE, 0.9],
			[fa.lerp(hd, 0.85), 0.102, ID_ROBE, 0.85],
			[hd + Vector3(0, 0.01, 0), 0.115, ID_TRIM, 0.85],
			[hd + Vector3(0, -0.012, 0), 0.118, ID_TRIM, 0.8],
			[hd + Vector3(0, 0.0, 0), 0.105, ID_ROBE, 0.25],  # inner lip
		]
		rows = []
		var SS := 18
		for i in sl.size():
			var e: Array = sl[i]
			var droop := 1.0 if i >= 5 else 0.0
			var row := PackedVector3Array()
			for s in SS:
				var a := TAU * float(s) / float(SS)
				var d := Vector3(cos(a), 0.0, sin(a))
				var rr: float = e[1] * (1.0 + 0.06 * droop * sin(5.0 * a + sx))
				var p: Vector3 = e[0] + d * rr
				p.y -= droop * (0.035 * (0.5 + 0.5 * d.z) + 0.015 * (0.5 - 0.5 * d.x * sx))
				if i == sl.size() - 1:
					p.y += 0.03
				row.append(p)
			rows.append(row)
		var sl_ids := sl
		var sleeve_col := func(p: Vector3, r: int, _c: int) -> Vector2:
			return Vector2(int(sl_ids[r][2]), float(sl_ids[r][3]) * (1.0 + 0.04 * _hash3(p)))
		g.grid(rows, true, sleeve_col, sleeve_w, 1)
		# hand: soft mitten with a thumb
		var hand_w := func(_p: Vector3) -> Dictionary: return {hb: 1.0}
		var hcen := hd + Vector3(0.0, -0.065, -0.005)
		g.grid(_ellipsoid(hcen, Vector3(0.036, 0.058, 0.046), 6, 10), true,
			func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_SKIN, 0.9), hand_w, 1)
		g.grid(_ellipsoid(hcen + Vector3(-0.022 * sx, 0.01, -0.03), Vector3(0.014, 0.03, 0.014), 4, 6, Basis(Vector3.BACK, 0.4 * sx)), true,
			func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_SKIN, 0.85), hand_w, 1)

		# ---- legs (dark trousers) and boots, mostly hidden by the robe ------
		var th := _rest_pos("thigh_" + side)
		var sh := _rest_pos("shin_" + side)
		var ft := _rest_pos("foot_" + side)
		var tb: String = "thigh_" + side
		var shb: String = "shin_" + side
		var fbn: String = "foot_" + side
		var sh_y := sh.y
		var leg_w := func(p: Vector3) -> Dictionary:
			var k := _ss(sh_y + 0.07, sh_y - 0.07, p.y)
			return {tb: 1.0 - k, shb: k}
		var path := [th + Vector3(0, 0.02, 0), th.lerp(sh, 0.5), sh, sh.lerp(ft, 0.5), ft + Vector3(0, 0.07, 0.0)]
		g.grid(_sweep(path, [0.075, 0.07, 0.06, 0.052, 0.05], [0.075, 0.07, 0.06, 0.052, 0.05], Vector3.BACK, 8), true,
			func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_LEG, 1.0), leg_w, 1)
		var boot_w := func(p: Vector3) -> Dictionary:
			var k := _ss(ft.y + 0.04, ft.y + 0.09, p.y)
			return {fbn: 1.0 - k * 0.6, shb: k * 0.6}
		# boot shaft + foot
		g.grid(_sweep([ft + Vector3(0, 0.12, 0.005), ft + Vector3(0, 0.06, 0.005), ft + Vector3(0, 0.0, 0.0)],
			[0.058, 0.056, 0.05], [0.058, 0.056, 0.05], Vector3.BACK, 12), true,
			func(_p: Vector3, r: int, _c: int) -> Vector2: return Vector2(ID_BOOT, 1.1 if r == 0 else 0.95), boot_w, 1)
		g.grid(_ellipsoid(ft + Vector3(0, -0.005, -0.05), Vector3(0.055, 0.05, 0.11), 6, 12, Basis(), 0.85, 0.008), true,
			func(p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_BOOT, 0.55 if p.y < 0.02 else 1.0), boot_w, 1)

	# ---- staff with a crook; the lantern hangs from the crook's tip --------
	var hang_offset := Vector3.ZERO
	var lantern_center := Vector3(0, -0.14, 0)
	if staff:
		var hand_r := _rest_pos("hand_r")
		var grip := hand_r + Vector3(0.015, -0.065, -0.005)
		var staff_w := func(_p: Vector3) -> Dictionary: return {"hand_r": 1.0}
		var path := []
		var ra := []
		var bottom_y := grip.y - 0.75
		var top_y := grip.y + 0.86
		var n := 11
		for i in n + 1:
			var t := float(i) / float(n)
			var y := lerpf(bottom_y, top_y, t)
			# a slightly crooked branch, thicker at knots
			var wob := Vector3(0.008 * sin(t * 9.0 + 0.4), 0.0, 0.007 * sin(t * 7.0 + 1.9))
			path.append(grip + Vector3(0, y - grip.y, 0) + wob * sin(t * PI))
			ra.append(lerpf(0.017, 0.021, t) * (1.0 + 0.12 * pow(absf(sin(t * 23.0)), 8.0)))
		# crook: arc curling outward (+X) and down
		var top: Vector3 = path[-1]
		var cr := 0.068
		var cc := top + Vector3(cr, 0.0, 0.0)
		var steps := 8
		for i in range(1, steps + 1):
			var ang := PI - float(i) / float(steps) * (PI * 1.12)  # from -X round over the top
			path.append(cc + Vector3(cos(ang) * cr, sin(ang) * cr * 1.05, 0.0))
			ra.append(lerpf(0.021, 0.014, float(i) / float(steps)))
		path.append(path[-1] + Vector3(0.0, -0.012, 0.0))
		ra.append(0.006)
		g.grid(_sweep(path, ra, ra, Vector3.BACK, 9), true,
			func(p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_STAFF, 0.9 + 0.12 * _hash3(p * 3.0)), staff_w, 1)
		# leather grip wrap
		var wrap := []
		var wra := []
		for i in 6:
			var t := float(i) / 5.0
			wrap.append(grip + Vector3(0, lerpf(-0.03, 0.13, t), 0))
			wra.append(0.025 if i in [1, 2, 3, 4] else 0.02)
		g.grid(_sweep(wrap, wra, wra, Vector3.BACK, 10), true,
			func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_LEATHER, 0.8), staff_w, 1)
		var tip: Vector3 = path[-2]
		hang_offset = tip + Vector3(0.0, -0.01, 0.0) - hand_r

	# ---- lantern (unskinned; built in the pivot's local space, hanging -Y) -
	var lf := Geo.new({})
	var lg := Geo.new({})
	if staff:
		var metal := func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_METAL, 1.0)
		var dark := func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(ID_METAL, 0.6)
		# hook loop + bail
		lf.grid(_sweep([Vector3(0, 0.0, 0), Vector3(0, -0.035, 0), Vector3(0, -0.055, 0)],
			[0.004, 0.004, 0.004], [0.004, 0.004, 0.004], Vector3.BACK, 6), true, metal, null, 1)
		var ring_path := []
		for i in 13:
			var a := TAU * float(i) / 12.0
			ring_path.append(Vector3(0.022 * sin(a), -0.055 - 0.018 + 0.018 * cos(a), 0))
		var rp4 := []
		for i in ring_path.size():
			rp4.append(0.0035)
		lf.grid(_sweep(ring_path, rp4, rp4, Vector3.BACK, 6), true, metal, null, 1)
		# roof: a little pagoda dome
		var cap_top := -0.08
		var roof := []
		for e in [[0.0, 0.006], [-0.006, 0.012], [-0.022, 0.03], [-0.036, 0.056], [-0.042, 0.058], [-0.044, 0.04]]:
			roof.append(_ring(Vector3(0, cap_top + float(e[0]), 0), Vector3.RIGHT, Vector3.BACK, float(e[1]), float(e[1]), 6))
		lf.grid(roof, true, metal, null, 1)
		# glass body: 6 panes, slightly barrel-shaped (flat-shaded on purpose)
		var gy0 := cap_top - 0.044
		var gy1 := gy0 - 0.085
		var glass := []
		for e in [[gy0, 0.038], [lerpf(gy0, gy1, 0.5), 0.043], [gy1, 0.037]]:
			glass.append(_ring(Vector3(0, float(e[0]), 0), Vector3.RIGHT, Vector3.BACK, float(e[1]), float(e[1]), 6))
		lg.grid(glass, true, func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(0, 1.0), null, 1)
		# caps closing the glass top/bottom
		lg.grid([_ring(Vector3(0, gy0, 0), Vector3.RIGHT, Vector3.BACK, 0.001, 0.001, 6), glass[0]], true,
			func(_p: Vector3, _r: int, _c: int) -> Vector2: return Vector2(0, 1.0), null, 1)
		# frame posts at the pane corners
		for s in 6:
			var a := TAU * float(s) / 6.0
			var d := Vector3(cos(a), 0, sin(a))
			var post := [d * 0.041 + Vector3(0, gy0 + 0.004, 0), d * 0.046 + Vector3(0, lerpf(gy0, gy1, 0.5), 0), d * 0.04 + Vector3(0, gy1 - 0.004, 0)]
			lf.grid(_sweep(post, [0.0045, 0.0045, 0.0045], [0.0045, 0.0045, 0.0045], d, 5), true, dark, null, 1)
		# base + finial
		var base := []
		for e in [[0.0, 0.044], [-0.006, 0.05], [-0.016, 0.045], [-0.024, 0.02], [-0.04, 0.008], [-0.046, 0.001]]:
			base.append(_ring(Vector3(0, gy1 + float(e[0]), 0), Vector3.RIGHT, Vector3.BACK, float(e[1]), float(e[1]), 12))
		lf.grid(base, true, metal, null, 1)
		lantern_center = Vector3(0, lerpf(gy0, gy1, 0.5), 0)

	return {
		"body": g.to_dict(), "eyes": eyes.to_dict(), "shadow": shadow.to_dict(),
		"lantern_frame": lf.to_dict(), "lantern_glass": lg.to_dict(),
		"hang_offset": hang_offset, "lantern_center": lantern_center,
		"tris": (g.I.size() + eyes.I.size() + shadow.I.size() + lf.I.size() + lg.I.size()) / 3,
	}


## Triangle count of the cached template (body + eyes + lantern).
func get_triangle_count() -> int:
	var key := "staff" if with_staff else "plain"
	return int(_template_cache[key].tris) if _template_cache.has(key) else 0
