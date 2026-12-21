extends Node3D
## T1-09 Footprints: every ~0.7 m a walking pilgrim leaves a small print (left, right, left...) laid on
## the ground along its normal. Prints fade out over 90 s. One MultiMesh (a ring buffer of MAX quads,
## colours updated twice a second) keeps the cost to a single draw call. Darker on snow.

var game: Node

const MAX := 256
const STRIDE := 0.7
const LIFE := 90.0
const FADE_STEP := 0.5

var mm: MultiMesh
var mmi: MultiMeshInstance3D
var _born := PackedFloat32Array()
var _base_a := PackedFloat32Array()
var _next := 0
var _last := {}      # pilgrim instance id -> last print position
var _side := {}      # pilgrim instance id -> 1 / -1
var _t := 0.0
var _fade_t := 0.0
var stamped := 0


func setup() -> void:
	mm = MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_colors = true
	var q := QuadMesh.new()
	q.size = Vector2(0.13, 0.24)
	q.orientation = PlaneMesh.FACE_Y
	mm.mesh = q
	mm.instance_count = MAX
	var hidden := Transform3D(Basis().scaled(Vector3.ONE * 0.0001), Vector3(0, -10000, 0))
	for i in MAX:
		mm.set_instance_transform(i, hidden)
		mm.set_instance_color(i, Color(0, 0, 0, 0))
	_born.resize(MAX)
	_born.fill(-1000.0)
	_base_a.resize(MAX)
	_base_a.fill(0.0)
	mmi = MultiMeshInstance3D.new()
	mmi.multimesh = mm
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var mat := StandardMaterial3D.new()
	mat.vertex_color_use_as_albedo = true
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.albedo_texture = _print_texture()
	mat.roughness = 1.0
	mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	mat.render_priority = -1
	mmi.material_override = mat
	mmi.custom_aabb = AABB(Vector3(-1e5, -1e4, -1e5), Vector3(2e5, 2e4, 2e5))  # transforms move around
	add_child(mmi)


func _physics_process(delta: float) -> void:
	if game == null or mm == null:
		return
	_t += delta
	var space := get_world_3d().direct_space_state
	for p in game.pilgrims:
		if not is_instance_valid(p) or not p.is_alive() or not p.is_on_floor():
			continue
		var id: int = p.get_instance_id()
		var pos: Vector3 = p.global_position
		if not _last.has(id):
			_last[id] = pos
			_side[id] = 1
			continue
		var d: Vector3 = pos - _last[id]
		d.y = 0.0
		if d.length() < STRIDE:
			continue
		_last[id] = pos
		var dir := d.normalized()
		var side: int = _side[id]
		_side[id] = -side
		var right := dir.cross(Vector3.UP).normalized()
		var at := pos + right * 0.11 * side
		var hit := space.intersect_ray(PhysicsRayQueryParameters3D.create(at + Vector3.UP * 0.8, at + Vector3.DOWN * 1.2, 1))
		if hit.is_empty():
			continue
		_stamp(hit.position, hit.normal, dir, side)
	_fade_t -= delta
	if _fade_t <= 0.0:
		_fade_t = FADE_STEP
		_fade()
	if _last.size() > 64:  # forget the gone
		for k in _last.keys():
			if not is_instance_id_valid(k):
				_last.erase(k)
				_side.erase(k)


func _stamp(at: Vector3, n: Vector3, dir: Vector3, side: int) -> void:
	if n.y < 0.35:
		return  # a wall, not a floor
	var fwd := (dir - n * dir.dot(n)).normalized()
	var right := fwd.cross(n).normalized()
	var b := Basis(right, n, -fwd)  # quad's local +Y = normal, -Z = walking direction
	b = b.rotated(n, side * 0.12)
	var i := _next
	_next = (_next + 1) % MAX
	mm.set_instance_transform(i, Transform3D(b, at + n * 0.045))
	# snow: flat and high above the local valley ramp (mirrors mountain.gdshader's snow line)
	var rel_h := at.y + at.z * 0.10
	var snow := n.y > 0.8 and rel_h > 26.0
	_base_a[i] = 0.6 if snow else 0.32
	_born[i] = _t
	stamped += 1
	# deep blue-grey hollows in snow; a pale frost-scuff on bare rock (a dark print would vanish there)
	var c := Color(0.16, 0.18, 0.26) if snow else Color(0.62, 0.66, 0.74)
	c.a = _base_a[i]
	mm.set_instance_color(i, c)


func _fade() -> void:
	for i in MAX:
		var age := _t - _born[i]
		if age < 0.0 or age > LIFE + 2.0:
			continue
		var c := mm.get_instance_color(i)
		c.a = _base_a[i] * clampf(1.0 - age / LIFE, 0.0, 1.0)
		mm.set_instance_color(i, c)


## A soft boot-print: a rounded sole and a smaller heel, white with alpha (tinted per instance).
func _print_texture() -> ImageTexture:
	var w := 32
	var h := 64
	var img := Image.create_empty(w, h, false, Image.FORMAT_RGBA8)
	for y in h:
		for x in w:
			var u := (x + 0.5) / w * 2.0 - 1.0
			var v := (y + 0.5) / h
			var a := 0.0
			# sole (top part of the texture = toe end)
			var sole := Vector2(u / 0.9, (v - 0.33) / 0.3).length()
			a = maxf(a, clampf((1.0 - sole) * 4.0, 0.0, 1.0))
			var heel := Vector2(u / 0.72, (v - 0.8) / 0.16).length()
			a = maxf(a, clampf((1.0 - heel) * 4.0, 0.0, 1.0))
			img.set_pixel(x, y, Color(1, 1, 1, a))
	return ImageTexture.create_from_image(img)


func _exit_tree() -> void:
	print("FOOTPRINTS stamped=%d" % stamped)
