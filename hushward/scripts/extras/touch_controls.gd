extends Node
## Phone / tablet controls (MOBILE.md M-2). One finger works like the left mouse button (Godot turns the
## first finger into mouse events): hold to Carve/Raise/Smooth/Flatten, drag for Bridge/Tunnel/Stairs,
## tap for a Lantern or to follow a wizard. Two fingers move the camera and never edit:
##   drag = pan · pinch = zoom · twist = turn · drag up/down with three fingers = tilt.
## When a second finger lands, the edit the first finger started is undone (Echo returned).
## Test: --test-touch simulates the gestures and prints the camera change.

var game: Node
var _touches := {}  # finger index -> position
var _owned := {}  # finger indices that started on a stick or button (extras/touch_sticks.gd)
var _last_mid := Vector2.ZERO
var _last_dist := 0.0
var _last_ang := 0.0


func setup() -> void:
	if game._args.has("test-touch"):
		_self_test.call_deferred()


func _input(event: InputEvent) -> void:
	var sp = game.spirit
	if sp == null:
		return
	if event is InputEventScreenTouch:
		var t := event as InputEventScreenTouch
		var sticks: Node = game.get_node_or_null("extra_touch_sticks")
		if t.pressed and sticks and sticks.owns(t.position):
			_owned[t.index] = true
			return
		if not t.pressed and _owned.has(t.index):
			_owned.erase(t.index)
			return
		if t.pressed:
			_touches[t.index] = t.position
		else:
			_touches.erase(t.index)
		if _touches.size() >= 2:
			if not sp.touch_block:
				sp.cancel_stroke()
				sp.touch_block = true
			_reset_gesture()
		elif _touches.is_empty():
			sp.touch_block = false
	elif event is InputEventScreenDrag:
		var d := event as InputEventScreenDrag
		if _owned.has(d.index):
			return
		_touches[d.index] = d.position
		if _touches.size() < 2:
			if sp.nav_mode and _touches.size() == 1:
				# Move mode: one finger drags the land under it (pan); nothing is edited
				sp.following = false
				sp.follow_target = null
				var r := Vector3.RIGHT.rotated(Vector3.UP, sp._yaw_s)
				var f := Vector3.FORWARD.rotated(Vector3.UP, sp._yaw_s)
				sp.focus += (-r * d.relative.x + f * d.relative.y) * sp._dist_s * 0.0022
				get_viewport().set_input_as_handled()
			return
		var keys := _touches.keys()
		var a: Vector2 = _touches[keys[0]]
		var b: Vector2 = _touches[keys[1]]
		var mid := (a + b) * 0.5
		var dist := a.distance_to(b)
		var ang := (b - a).angle()
		var dmid := mid - _last_mid
		if _touches.size() >= 3:
			sp.pitch = clampf(sp.pitch - dmid.y * 0.004 * sp.sensitivity, -1.35, -0.08)
		else:
			# pan
			sp.following = false
			sp.follow_target = null
			var right := Vector3.RIGHT.rotated(Vector3.UP, sp._yaw_s)
			var fwd := Vector3.FORWARD.rotated(Vector3.UP, sp._yaw_s)
			sp.focus += (-right * dmid.x + fwd * dmid.y) * sp._dist_s * 0.0022
			# pinch
			if _last_dist > 10.0 and dist > 10.0:
				sp.distance = clampf(sp.distance * (_last_dist / dist), 8.0, 150.0)
			# twist
			sp.yaw -= wrapf(ang - _last_ang, -PI, PI) * sp.sensitivity
		_last_mid = mid
		_last_dist = dist
		_last_ang = ang
		get_viewport().set_input_as_handled()


func _reset_gesture() -> void:
	var keys := _touches.keys()
	var a: Vector2 = _touches[keys[0]]
	var b: Vector2 = _touches[keys[1]]
	_last_mid = (a + b) * 0.5
	_last_dist = a.distance_to(b)
	_last_ang = (b - a).angle()


func _touch(i: int, pos: Vector2, down: bool) -> void:
	var t := InputEventScreenTouch.new()
	t.index = i
	t.position = pos
	t.pressed = down
	Input.parse_input_event(t)


func _drag(i: int, pos: Vector2) -> void:
	var d := InputEventScreenDrag.new()
	d.index = i
	d.position = pos
	Input.parse_input_event(d)


func _self_test() -> void:
	while not game.started:
		await get_tree().process_frame
	await get_tree().create_timer(1.0).timeout
	var sp = game.spirit
	var d0: float = sp.distance
	var y0: float = sp.yaw
	var f0: Vector3 = sp.focus
	_touch(0, Vector2(500, 400), true)
	_touch(1, Vector2(700, 400), true)
	await get_tree().process_frame
	print("TEST touch: block while two fingers: %s" % sp.touch_block)
	for k in 10:  # pinch out + twist + move
		await get_tree().process_frame
		_drag(0, Vector2(500 - k * 10, 400 - k * 6))
		_drag(1, Vector2(700 + k * 10, 400 + k * 2))
	await get_tree().process_frame
	_touch(0, Vector2(400, 340), false)
	_touch(1, Vector2(800, 420), false)
	await get_tree().process_frame
	print("TEST touch: zoom %.1f -> %.1f, yaw %.2f -> %.2f, focus moved %.1f m, block after: %s" % [
		d0, sp.distance, y0, sp.yaw, f0.distance_to(sp.focus), sp.touch_block])
	# one finger carving, then a second finger lands: the carve is undone and its Echo returned
	game.echo = 150.0
	sp.tool = 0  # Carve
	var c := get_viewport().get_visible_rect().size * Vector2(0.3, 0.65)  # off the group (a tap on a wizard follows them)
	_touch(0, c, true)
	await get_tree().create_timer(0.8).timeout
	var hc := get_viewport().gui_get_hovered_control()
	print("TEST touch: under finger: %s %s" % [hc, hc.get_path() if hc else ""])
	var spent: float = 150.0 - game.echo
	_touch(1, c + Vector2(150, 0), true)
	await get_tree().process_frame
	await get_tree().process_frame
	print("TEST touch: carved for %.1f Echo, second finger -> echo back to %.1f (block %s)" % [spent, game.echo, sp.touch_block])
	_touch(1, c + Vector2(150, 0), false)
	_touch(0, c, false)
	# the tool bar: tap the Raise tile, then the + side of the brush
	await get_tree().create_timer(0.3).timeout
	var tb: Control = game.hud.tools
	var xf := tb.get_global_transform_with_canvas()
	var tile := xf * Vector2(UiToolBar.PAD + 1 * (UiToolBar.TILE.x + UiToolBar.GAP) + 40, 36 + UiToolBar.PAD + 50)
	_touch(0, tile, true)
	await get_tree().process_frame
	_touch(0, tile, false)
	var r0: float = sp.radius
	var plus := xf * Vector2(UiToolBar.PAD + 8 * (UiToolBar.TILE.x + UiToolBar.GAP) + 18 + UiToolBar.BRUSH_W * 0.8, 36 + UiToolBar.PAD + 50)
	_touch(0, plus, true)
	await get_tree().process_frame
	_touch(0, plus, false)
	await get_tree().process_frame
	print("TEST touch: tool bar tap -> tool %d (Raise=1), brush %.1f -> %.1f, echo %.1f (no dig under the bar)" % [sp.tool, r0, sp.radius, game.echo])

