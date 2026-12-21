class_name Trails
extends Node
## Worn paths. Pilgrims' feet wear the ground into a trail map (a texture over a 256 m window that
## follows the group). The mountain shader draws it; pilgrims walk faster on worn ground.

const SIZE := 512
const METRES := 256.0
const WEAR := 0.25

var game: Node
var img: Image
var tex: ImageTexture
var origin := Vector2.ZERO  # world x,z of the window's corner
var _upload_t := 0.0
var _dirty := false


func _ready() -> void:
	img = Image.create_empty(SIZE, SIZE, false, Image.FORMAT_R8)
	tex = ImageTexture.create_from_image(img)


func recenter(c: Vector3) -> void:
	var new_origin := Vector2(snappedf(c.x, 32.0), snappedf(c.z, 32.0)) - Vector2(METRES, METRES) * 0.5
	if new_origin == origin:
		return
	# keep what overlaps: shift the image
	var shift := Vector2i(((new_origin - origin) / METRES * SIZE).round())
	var old := img.duplicate() as Image
	img.fill(Color(0, 0, 0))
	img.blit_rect(old, Rect2i(shift, Vector2i(SIZE, SIZE)), Vector2i.ZERO)
	origin = new_origin
	_dirty = true
	_apply_rect()


func _apply_rect() -> void:
	var m := game.world.terrain.material_override as ShaderMaterial
	m.set_shader_parameter("trail_map", tex)
	m.set_shader_parameter("trail_rect", Vector4(origin.x, origin.y, METRES, METRES))


func _px(p: Vector3) -> Vector2i:
	return Vector2i(((Vector2(p.x, p.z) - origin) / METRES * SIZE).floor())


func wear(p: Vector3, amount: float) -> void:
	var q := _px(p)
	for dx in range(-1, 2):
		for dy in range(-1, 2):
			var x := q.x + dx
			var y := q.y + dy
			if x < 0 or y < 0 or x >= SIZE or y >= SIZE:
				continue
			var k := amount if dx == 0 and dy == 0 else amount * 0.4
			img.set_pixel(x, y, Color(minf(1.0, img.get_pixel(x, y).r + k), 0, 0))
	_dirty = true


## 0 = untouched ground, 1 = a deep-worn trail.
func worn(p: Vector3) -> float:
	var q := _px(p)
	if q.x < 0 or q.y < 0 or q.x >= SIZE or q.y >= SIZE:
		return 0.0
	return img.get_pixel(q.x, q.y).r


func _process(delta: float) -> void:
	if game == null or not game.started:
		return
	recenter(game.pilgrim_centroid())
	_upload_t -= delta
	if _dirty and _upload_t <= 0.0:
		_upload_t = 0.5
		_dirty = false
		tex.update(img)
