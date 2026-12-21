class_name UiCompass
extends Control
## T1-12: a slim compass strip at the top centre. N / E / S / W and minor ticks turn with the
## camera; icons show the current beacon (cairn), guide lanterns (numbered, in walking order) and
## pilgrims who lost the way (amber "?", red "!"). Things behind you sit at the strip's ends,
## dimmed, with a small chevron. Below the strip: the distance from the group to the beacon.
## Switch: Features "compass" (Settings > Experimental).

const W := 420.0
const H := 40.0
const TOP := 20.0
const SPAN := PI * 0.75  # half of the strip covers +-135 degrees

var game: Node
var _t := 0.0
var _box: StyleBoxFlat


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_box = UiKit.panel_box(20)


func _process(delta: float) -> void:
	_t += delta
	queue_redraw()


## Heading of a world direction in the camera's convention (0 = -Z = north, + = turning left).
static func heading(d: Vector3) -> float:
	return atan2(-d.x, -d.z)


func _cam_heading() -> float:
	var cam: Camera3D = game.spirit.camera
	var f := -cam.global_basis.z
	if Vector2(f.x, f.z).length() < 0.01:
		f = cam.global_basis.y  # looking straight down: "up" on screen is forward
	return heading(f)


## x on the strip for a relative angle; clamps to the ends.
func _x(rel: float, r: Rect2) -> float:
	return r.get_center().x - clampf(rel / SPAN, -1.0, 1.0) * (r.size.x * 0.5 - 18.0)


func _draw() -> void:
	if game == null or game.spirit == null or game.spirit.camera == null or not game.started or game.game_over:
		return
	var cam: Camera3D = game.spirit.camera
	if not cam.is_inside_tree():
		return
	var r := Rect2(size.x * 0.5 - W * 0.5, TOP, W, H)
	draw_style_box(_box, r)
	var ch := _cam_heading()
	var cy := r.get_center().y
	var f := UiKit.font(2, 1)
	var fsmall := UiKit.font(1, 1)
	# ticks every 15 degrees, letters at the cardinals
	for k in 24:
		var a := k * TAU / 24.0
		var rel := wrapf(a - ch, -PI, PI)
		if absf(rel) > SPAN:
			continue
		var x := _x(rel, r)
		var fade := 1.0 - pow(absf(rel) / SPAN, 2.0)
		if k % 6 == 0:
			var letter: String = ["N", "W", "S", "E"][k / 6]
			var col := UiKit.WARM_HOT if letter == "N" else UiKit.TEXT
			var fs := 15
			var tw := f.get_string_size(letter, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
			draw_string(f, Vector2(x - tw * 0.5, cy + 6), letter, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, Color(col, 0.9 * fade))
		else:
			var hgt := 7.0 if k % 3 == 0 else 4.0
			draw_line(Vector2(x, r.end.y - 6 - hgt), Vector2(x, r.end.y - 6), Color(1, 1, 1, 0.22 * fade), 1.0, true)
	# centre notch: where the camera looks
	var c := Vector2(r.get_center().x, r.position.y)
	UiKit.poly(self, PackedVector2Array([c + Vector2(-6, -1), c + Vector2(6, -1), c + Vector2(0, 7)]), Color(UiKit.COLD, 0.9))
	var from := cam.global_position
	# guide lanterns, numbered in walking order
	var lanterns: Array = game.guides.lanterns if game.guides else []
	for i in lanterns.size():
		var l: Node3D = lanterns[i]
		if not is_instance_valid(l):
			continue
		var px := _place(from, l.global_position, ch, r)
		var a: float = px.y
		UiKit.draw_lantern(self, Vector2(px.x, cy - 2), 20.0, 1.0, UiKit.WARM, a)
		var n := str(i + 1)
		draw_string(fsmall, Vector2(px.x + 6, cy + 14), n, HORIZONTAL_ALIGNMENT_LEFT, -1, 11, Color(UiKit.WARM_HOT, a))
	# the beacon
	var b = game.current_beacon
	if b and is_instance_valid(b) and not b.is_lit:
		var kc: Color = Beacon.KIND_COLORS[b.kind]
		var px := _place(from, b.global_position, ch, r)
		UiKit.draw_glow(self, Vector2(px.x, cy), 26.0, Color(kc, 0.3 * px.y))
		UiKit.draw_cairn(self, Vector2(px.x, cy + 1), 26.0, true, kc, px.y)
		var gc: Vector3 = game.pilgrim_centroid()
		var dist := Vector2(b.global_position.x - gc.x, b.global_position.z - gc.z).length()
		var txt := "%s  ·  %d m" % [Beacon.KIND_NAMES[b.kind].to_upper(), int(dist)]
		var fs := 12
		var tw := fsmall.get_string_size(txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
		var y := r.end.y + 18.0
		draw_line(Vector2(r.get_center().x - tw * 0.5 - 34, y - 4), Vector2(r.get_center().x - tw * 0.5 - 10, y - 4), Color(kc, 0.4), 1.0, true)
		draw_line(Vector2(r.get_center().x + tw * 0.5 + 10, y - 4), Vector2(r.get_center().x + tw * 0.5 + 34, y - 4), Color(kc, 0.4), 1.0, true)
		draw_string(fsmall, Vector2(r.get_center().x - tw * 0.5, y), txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, kc.lightened(0.35))
	# stuck pilgrims, on top: they matter most
	for p in game.pilgrims:
		if not p.is_alive() or not p.stuck:
			continue
		var mark: String = p.marker.text if p.marker else "?"
		var col := UiKit.DANGER if mark == "!" else UiKit.WARM
		var px := _place(from, p.global_position, ch, r)
		var pulse := 0.6 + 0.4 * sin(_t * 6.0)
		var pc := Vector2(px.x, cy + 4)
		draw_circle(pc, 9.0, Color(0.03, 0.04, 0.07, 0.9 * px.y), true, -1.0, true)
		draw_arc(pc, 9.0, 0, TAU, 20, Color(col, (0.5 + 0.5 * pulse) * px.y), 1.6, true)
		var mw := f.get_string_size(mark, HORIZONTAL_ALIGNMENT_LEFT, -1, 13).x
		draw_string(f, pc + Vector2(-mw * 0.5, 5), mark, HORIZONTAL_ALIGNMENT_LEFT, -1, 13, Color(col, px.y))


## Strip x for a world point and its alpha (dimmer when behind / clamped to an end).
## Returns Vector2(x, alpha). Draws a small chevron when the target is out of range.
func _place(from: Vector3, to: Vector3, ch: float, r: Rect2) -> Vector2:
	var d := to - from
	if Vector2(d.x, d.z).length() < 0.5:
		return Vector2(r.get_center().x, 1.0)
	var rel := wrapf(heading(d) - ch, -PI, PI)
	var x := _x(rel, r)
	if absf(rel) > SPAN:
		var s := -signf(rel)
		var cx := x + s * 13.0
		var cy := r.get_center().y
		UiKit.poly(self, PackedVector2Array([Vector2(cx + s * 4, cy), Vector2(cx - s * 1, cy - 5), Vector2(cx - s * 1, cy + 5)]), Color(UiKit.TEXT_DIM, 0.6))
		return Vector2(x, 0.55)
	return Vector2(x, 1.0)
