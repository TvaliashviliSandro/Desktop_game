class_name UiIndicators
extends Control
## World-space markers: the current beacon (an arrow at the screen edge when it is off-screen,
## a small diamond with the distance when it is visible) and pilgrims who lost the way.
## T1-02: clicking a stuck pilgrim's "?" / "!" (on screen or at the edge) or the beacon's edge
## arrow moves the camera there (switch: Features "click_to_jump").

const EDGE := 70.0

var game: Node
var _t := 0.0
var _hits: Array = []        # [{c: Vector2, r: float, pos: Vector3}] in this control's space
var _swallow_release := false
var _jump_on := true


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_jump_on = Features.enabled("click_to_jump")


func _process(delta: float) -> void:
	_t += delta
	_collect_hits()
	queue_redraw()
	if _test_state >= 0:
		_test_jump()


## --test-jump: once a marker is clickable, click it through the real input path and check that
## the camera moved there and that no terrain stroke started. Prints "TEST jump ok/fail".
var _test_state := -1
var _test_target := Vector3.ZERO
var _test_echo := 0.0
func _enter_tree() -> void:
	if OS.get_cmdline_user_args().has("--test-jump"):
		_test_state = 0


func _test_jump() -> void:
	if _test_state == 0 and not _hits.is_empty() and game.started:
		var h: Dictionary = _hits[0]
		_test_target = h["pos"]
		_test_echo = game.echo
		game.spirit.following = true
		var ev := InputEventMouseButton.new()
		ev.button_index = MOUSE_BUTTON_LEFT
		ev.pressed = true
		ev.position = get_global_transform_with_canvas() * (h["c"] as Vector2)
		ev.global_position = ev.position
		Input.parse_input_event(ev)
		var up := ev.duplicate() as InputEventMouseButton
		up.pressed = false
		Input.parse_input_event(up)
		print("TEST jump: clicking marker at %s -> %s" % [ev.position, _test_target])
		_test_state = 1
	elif _test_state >= 1:
		_test_state += 1
		if _test_state == 90:
			var sp = game.spirit
			var d := Vector2(sp._focus_s.x - _test_target.x, sp._focus_s.z - _test_target.z).length()
			var ok: bool = not sp.following and d < 3.0 and sp._stroke.is_empty()
			print("TEST jump %s: following=%s focus_dist=%.1f stroke=%s" % ["ok" if ok else "fail", sp.following, d, not sp._stroke.is_empty()])
			_test_state = -1


## Screen position of a world point in this control's (design) space; Vector2.INF if behind.
func _project(cam: Camera3D, p: Vector3) -> Dictionary:
	var behind := cam.is_position_behind(p)
	var sp := cam.unproject_position(p)
	var vs := get_viewport().get_visible_rect().size
	var k := size.x / maxf(1.0, vs.x)
	sp *= k
	if behind:
		# mirror through the centre so the arrow still points the right way round
		var c := size * 0.5
		sp = c - (sp - c) * 1000.0
	var on := not behind and Rect2(Vector2(30, 30), size - Vector2(60, 60)).has_point(sp)
	for r in _panel_rects():
		if r.has_point(sp):
			on = false  # hidden under a HUD panel: show it at the edge of the safe area instead
	return {"pos": sp, "on": on}


## The HUD panels markers must never cover (design space).
func _panel_rects() -> Array[Rect2]:
	var tw := UiToolBar.bar_width()
	var th := UiToolBar.TILE.y + UiToolBar.PAD * 2 + 36.0
	return [
		Rect2(28, 26, UiStatus.W, UiStatus.H).grow(24.0),
		Rect2(size.x * 0.5 - tw * 0.5, size.y - 22.0 - th, tw, th).grow(24.0),
	]


## Where edge markers live: clear of the status panel (top) and the tool bar (bottom).
func _safe_rect() -> Rect2:
	# top: below the status cluster (y 26..206) and the tip card; bottom: above the tool bar
	var top := 26.0 + UiStatus.H + 34.0
	var bottom := 22.0 + UiToolBar.TILE.y + UiToolBar.PAD * 2.0 + 36.0 + 40.0
	return Rect2(Vector2(EDGE, top), size - Vector2(EDGE * 2.0, top + bottom))


func _edge_point(target: Vector2) -> Vector2:
	var r := _safe_rect()
	var c := size * 0.5
	var d := target - c
	if d.length() < 0.001:
		d = Vector2(0, -1)
	var tx := ((r.end.x - c.x) if d.x > 0.0 else (c.x - r.position.x)) / maxf(0.0001, absf(d.x))
	var ty := ((r.end.y - c.y) if d.y > 0.0 else (c.y - r.position.y)) / maxf(0.0001, absf(d.y))
	return c + d * minf(tx, ty)


func _input(event: InputEvent) -> void:
	if not (event is InputEventMouseButton) or not _jump_on:
		return
	var mb := event as InputEventMouseButton
	if mb.button_index != MOUSE_BUTTON_LEFT:
		return
	if not mb.pressed:
		if _swallow_release:
			_swallow_release = false
			get_viewport().set_input_as_handled()
		return
	if not is_visible_in_tree() or game == null or not game.started or game.game_over:
		return
	var h := _hit_at(get_global_transform_with_canvas().affine_inverse() * mb.position)
	if h.is_empty():
		return
	jump_to(h["pos"])
	_swallow_release = true
	get_viewport().set_input_as_handled()


func _hit_at(p: Vector2) -> Dictionary:
	var best := {}
	var best_d := INF
	for h in _hits:
		var d: float = p.distance_to(h["c"])
		if d <= h["r"] and d < best_d:
			best_d = d
			best = h
	return best


## Point the camera at a world position (stops following the group; F follows again).
func jump_to(pos: Vector3) -> void:
	var sp = game.spirit
	sp.following = false
	sp.focus = pos
	if sp.distance > 60.0:
		sp.distance = 45.0


## Clickable markers this frame (T1-02), worked out here so clicks never depend on drawing.
func _collect_hits() -> void:
	_hits.clear()
	if not _jump_on or game == null or game.spirit == null or game.spirit.camera == null or not game.started or game.game_over:
		return
	var cam: Camera3D = game.spirit.camera
	if not cam.is_inside_tree() or size.x < 600.0 or size.y < 400.0:
		return
	var b = game.current_beacon
	if b and is_instance_valid(b) and not b.is_lit:
		var pr := _project(cam, b.global_position + Vector3(0, 4.0, 0))
		if not pr["on"]:
			_add_hit(_edge_point(pr["pos"]), 32.0, b.global_position)
	var k := size.x / maxf(1.0, get_viewport().get_visible_rect().size.x)
	for p in game.pilgrims:
		if not p.is_alive() or not p.stuck:
			continue
		var pr := _project(cam, p.global_position + Vector3(0, 1.5, 0))
		if pr["on"]:
			# the "?" itself is a Label3D over the pilgrim: make it clickable (30 px)
			var mp: Vector3 = p.marker.global_position if p.marker and p.marker.is_inside_tree() else p.global_position + Vector3(0, 2.6, 0)
			if not cam.is_position_behind(mp):
				_add_hit(cam.unproject_position(mp) * k, 30.0, p.global_position)
		else:
			_add_hit(_edge_point(pr["pos"]), 26.0, p.global_position)


func _draw() -> void:
	if game == null or game.spirit == null or game.spirit.camera == null or not game.started or game.game_over:
		return
	var cam: Camera3D = game.spirit.camera
	if not cam.is_inside_tree() or size.x < 600.0 or size.y < 400.0:
		return
	var b = game.current_beacon
	if b and is_instance_valid(b) and not b.is_lit:
		var bp: Vector3 = b.global_position + Vector3(0, 4.0, 0)
		var dist := Vector2(bp.x - game.pilgrim_centroid().x, bp.z - game.pilgrim_centroid().z).length()
		var kc: Color = Beacon.KIND_COLORS[b.kind]
		var pr := _project(cam, bp)
		var label := "%s  ·  %d m" % [Beacon.KIND_NAMES[b.kind].to_upper(), int(dist)]
		if pr["on"]:
			_draw_beacon_marker(pr["pos"], kc, label)
		else:
			_draw_edge_arrow(pr["pos"], kc, label)
	for p in game.pilgrims:
		if not p.is_alive() or not p.stuck:
			continue
		var pr := _project(cam, p.global_position + Vector3(0, 1.5, 0))
		if pr["on"]:
			continue
		var mark: String = p.marker.text if p.marker else "?"
		_draw_pilgrim_edge(pr["pos"], mark, p.display_name)


	_draw_hover()


func _add_hit(c: Vector2, r: float, pos: Vector3) -> void:
	_hits.append({"c": c, "r": r, "pos": pos})


## While the mouse is over a clickable marker, a ring says it can be clicked.
func _draw_hover() -> void:
	if not _jump_on or game._args.has("shot"):
		return
	var h := _hit_at(get_local_mouse_position())
	if not h.is_empty():
		var c: Vector2 = h["c"]
		var r: float = h["r"]
		draw_arc(c, r - 2.0, 0, TAU, 36, Color(1, 1, 1, 0.55), 1.5, true)
		var f := UiKit.font(1, 2)
		var t := "CLICK TO LOOK"
		var tw := f.get_string_size(t, HORIZONTAL_ALIGNMENT_LEFT, -1, 10).x
		draw_string(f, c + Vector2(-tw * 0.5, r + 14.0), t, HORIZONTAL_ALIGNMENT_LEFT, -1, 10, Color(1, 1, 1, 0.75))


func _draw_beacon_marker(pos: Vector2, col: Color, text: String) -> void:
	var bob := sin(_t * 2.2) * 4.0
	var c := pos + Vector2(0, -26 + bob)
	UiKit.draw_glow(self, c, 26.0, Color(col, 0.35))
	var d := PackedVector2Array([c + Vector2(0, -11), c + Vector2(9, 0), c + Vector2(0, 11), c + Vector2(-9, 0)])
	UiKit.poly(self, d, Color(col, 0.9), Color(1, 1, 1, 0.8), 1.4)
	_pill(c + Vector2(0, -34), text, col, true)


func _draw_edge_arrow(target: Vector2, col: Color, text: String) -> void:
	var p := _edge_point(target)
	var dir := (target - size * 0.5).normalized()
	var pulse := 0.5 + 0.5 * sin(_t * 3.0)
	UiKit.draw_glow(self, p, 34.0 + pulse * 6.0, Color(col, 0.35))
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.03, 0.04, 0.07, 0.85)
	sb.set_corner_radius_all(22)
	sb.anti_aliasing = true
	sb.border_color = Color(col, 0.85)
	sb.set_border_width_all(2)
	draw_style_box(sb, Rect2(p - Vector2(22, 22), Vector2(44, 44)))
	UiKit.draw_cairn(self, p + Vector2(0, 3), 30.0, true, col, 1.0)
	# arrowhead outside the disc, pointing at the beacon
	var n := Vector2(-dir.y, dir.x)
	var tip := p + dir * (36.0 + pulse * 3.0)
	UiKit.poly(self, PackedVector2Array([tip, tip - dir * 12.0 + n * 9.0, tip - dir * 12.0 - n * 9.0]), col)
	_pill(p - dir * (40.0 + _pill_w(text) * 0.5 * absf(dir.x) + 6.0 * absf(dir.y)), text, col)


func _draw_pilgrim_edge(target: Vector2, mark: String, name: String) -> void:
	var p := _edge_point(target)
	var dir := (target - size * 0.5).normalized()
	var col := UiKit.DANGER if mark == "!" else UiKit.WARM
	var pulse := 0.5 + 0.5 * sin(_t * 6.0)
	UiKit.draw_glow(self, p, 24.0 + pulse * 6.0, Color(col, 0.4))
	draw_circle(p, 15.0, Color(0.03, 0.04, 0.07, 0.88), true, -1.0, true)
	draw_arc(p, 15.0, 0, TAU, 28, Color(col, 0.6 + 0.4 * pulse), 2.0, true)
	var f := UiKit.font(2)
	var w := f.get_string_size(mark, HORIZONTAL_ALIGNMENT_LEFT, -1, 18).x
	draw_string(f, p + Vector2(-w * 0.5, 7), mark, HORIZONTAL_ALIGNMENT_LEFT, -1, 18, col)
	var n := Vector2(-dir.y, dir.x)
	var tip := p + dir * 25.0
	UiKit.poly(self, PackedVector2Array([tip, tip - dir * 8.0 + n * 6.0, tip - dir * 8.0 - n * 6.0]), col)
	var label := name.to_upper()
	_pill(p - dir * (26.0 + _pill_w(label) * 0.5 * absf(dir.x) + 8.0 * absf(dir.y)), label, col)


func _pill_w(text: String) -> float:
	return UiKit.font(1, 2).get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, 12).x + 24.0


func _pill(c: Vector2, text: String, col: Color, free := false) -> void:
	var f := UiKit.font(1, 2)
	var fs := 12
	var tw := f.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
	var r := Rect2(c - Vector2(tw * 0.5 + 12, 12), Vector2(tw + 24, 24))
	var sr := _safe_rect().grow_individual(EDGE - 12.0, 0.0, EDGE - 12.0, 0.0)
	if free:
		sr = Rect2(Vector2(8, 8), size - Vector2(16, 16))
	r.position.x = clampf(r.position.x, sr.position.x, sr.end.x - r.size.x)
	r.position.y = clampf(r.position.y, sr.position.y, sr.end.y - r.size.y)
	for pr in _panel_rects():
		if pr.intersects(r):
			r.position.y = pr.end.y + 4.0 if r.get_center().y > pr.get_center().y or pr.position.y < 100.0 else pr.position.y - r.size.y - 4.0
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.03, 0.04, 0.07, 0.8)
	sb.set_corner_radius_all(12)
	sb.anti_aliasing = true
	sb.border_color = Color(col, 0.4)
	sb.set_border_width_all(1)
	draw_style_box(sb, r)
	draw_string(f, r.position + Vector2(12, 17), text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, col.lightened(0.3))
