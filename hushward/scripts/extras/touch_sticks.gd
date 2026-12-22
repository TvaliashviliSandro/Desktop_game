extends Node
## Phone controls, part 2: two on-screen analog sticks and a Move button (phones, tablets, --mobile).
##   Left stick  = move the camera over the mountain (like W A S D).
##   Right stick = turn (left/right) and tilt (up/down) the view.
##   Move button = Move mode: one-finger drags move the camera and nothing on the mountain changes.
##                 Phones start in Move mode; tap a tool in the tool bar to start shaping, Move to stop.
## Pinch still zooms; the dock's Up/Down still fly. Fingers on a stick never count as a camera gesture.
## Test: --mobile --test-sticks pushes both sticks and prints the camera change.

var game: Node
var on := false
var _layer: CanvasLayer
var _root: UiRoot
var move_stick: Stick
var look_stick: Stick
var move_btn: Button


class Stick extends Control:
	const R := 92.0        # base radius (design pixels)
	const KNOB := 40.0
	var value := Vector2.ZERO
	var _finger := -1
	var _center := Vector2.ZERO
	var label := ""

	func _init() -> void:
		custom_minimum_size = Vector2(R * 2.4, R * 2.4)
		size = custom_minimum_size
		mouse_filter = Control.MOUSE_FILTER_STOP

	func _gui_input(e: InputEvent) -> void:
		var touch := DisplayServer.is_touchscreen_available()
		if e is InputEventScreenTouch:
			var t := e as InputEventScreenTouch
			if t.pressed and _finger < 0:
				_finger = t.index
				_aim(t.position)
			elif not t.pressed and t.index == _finger:
				_finger = -1
				value = Vector2.ZERO
			accept_event()
		elif e is InputEventScreenDrag and (e as InputEventScreenDrag).index == _finger:
			_aim((e as InputEventScreenDrag).position)
			accept_event()
		elif not touch and e is InputEventMouseButton and (e as InputEventMouseButton).button_index == MOUSE_BUTTON_LEFT:
			# testing on a computer with --mobile: the mouse works the stick
			if e.pressed:
				_finger = 99
				_aim(e.position)
			else:
				_finger = -1
				value = Vector2.ZERO
			accept_event()
		elif not touch and e is InputEventMouseMotion and _finger == 99:
			_aim(e.position)
			accept_event()
		elif e is InputEventMouseButton or e is InputEventMouseMotion:
			accept_event()  # the emulated mouse of a stick finger must not reach the mountain

	func _aim(local: Vector2) -> void:
		var c := size * 0.5
		var d := (local - c) / R
		value = d.limit_length(1.0)
		queue_redraw()

	func _process(_dt: float) -> void:
		queue_redraw()

	func _draw() -> void:
		var c := size * 0.5
		var active := _finger >= 0
		draw_circle(c, R, Color(0.03, 0.04, 0.08, 0.45 if active else 0.28), true, -1.0, true)
		draw_arc(c, R, 0, TAU, 48, Color(0.75, 0.85, 1.0, 0.55 if active else 0.3), 2.5, true)
		var k := c + value * R
		draw_circle(k, KNOB, Color(1.0, 0.8, 0.5, 0.75 if active else 0.45), true, -1.0, true)
		draw_arc(k, KNOB, 0, TAU, 32, Color(1, 1, 1, 0.6), 2.0, true)
		if label != "":
			var f := UiKit.font(1, 2)
			var w := f.get_string_size(label, HORIZONTAL_ALIGNMENT_LEFT, -1, 14).x
			draw_string(f, Vector2(c.x - w * 0.5, c.y + R + 22), label, HORIZONTAL_ALIGNMENT_LEFT, -1, 14, Color(0.85, 0.88, 0.95, 0.7))


func setup() -> void:
	on = UiRoot.is_touch()
	if not on:
		return
	process_mode = Node.PROCESS_MODE_ALWAYS
	_layer = CanvasLayer.new()
	_layer.layer = 4
	add_child(_layer)
	_root = UiRoot.new()
	_layer.add_child(_root)
	move_stick = Stick.new()
	move_stick.label = "MOVE"
	_root.add_child(move_stick)
	look_stick = Stick.new()
	look_stick.label = "LOOK"
	_root.add_child(look_stick)
	move_btn = Button.new()
	move_btn.focus_mode = Control.FOCUS_NONE
	move_btn.text = "Move"
	move_btn.custom_minimum_size = Vector2(170, 56)
	UiKit.button_styles(move_btn, UiKit.COLD, false, 19)
	move_btn.pressed.connect(func() -> void: _set_nav(not game.spirit.nav_mode))
	_root.add_child(move_btn)
	_root.resized.connect(_place)
	_place.call_deferred()
	_set_nav.call_deferred(true)
	# the dock starts folded on phones: the sticks need the screen
	var dock: Node = game.get_node_or_null("extra_buttons")
	if dock and dock.has_method("set_folded"):
		dock.set_folded.call_deferred(true)
	if game._args.has("test-sticks"):
		_self_test.call_deferred()


func _place() -> void:
	var s := _root.size
	move_stick.position = Vector2(20, s.y - move_stick.size.y - 34)
	# right stick above the Stop button, clear of the tool bar
	look_stick.position = Vector2(s.x - look_stick.size.x - 30, s.y - look_stick.size.y - 120)
	move_btn.position = Vector2(20 + move_stick.size.x * 0.5 - 85, move_stick.position.y - 66)


## Fingers that start on a stick or the Move button belong to them, not to camera gestures.
func owns(pos: Vector2) -> bool:
	if not on:
		return false
	for c in [move_stick, look_stick, move_btn]:
		if c.visible and c.get_global_rect().has_point(pos):
			return true
	return false


func _set_nav(v: bool) -> void:
	game.spirit.nav_mode = v
	var lit := v
	UiKit.button_styles(move_btn, UiKit.WARM if lit else UiKit.COLD, lit, 19)
	if v:
		game.hud.message("Move mode: drag to look around. Pick a tool to shape the land.", 3.0)


func _process(delta: float) -> void:
	if not on:
		return
	var show: bool = game.started and not game.game_over and not get_tree().paused
	move_stick.visible = false  # user: the sticks are not needed (one-finger drag + pinch do the job)
	look_stick.visible = false
	move_btn.visible = show
	if not show:
		return
	# the tool bar can switch Move mode off; keep the button honest
	if not move_btn.has_meta("lit") or move_btn.get_meta("lit") != game.spirit.nav_mode:
		move_btn.set_meta("lit", game.spirit.nav_mode)
		UiKit.button_styles(move_btn, UiKit.WARM if game.spirit.nav_mode else UiKit.COLD, game.spirit.nav_mode, 19)
	var real := delta / maxf(Engine.time_scale, 0.001)
	var sp = game.spirit
	var mv: Vector2 = move_stick.value
	if mv.length() > 0.08:
		sp.following = false
		sp.follow_target = null
		var dir := Vector3(mv.x, 0, mv.y).rotated(Vector3.UP, sp._yaw_s)
		sp.focus += dir * maxf(12.0, sp.distance) * 0.9 * real
	var lk: Vector2 = look_stick.value
	if lk.length() > 0.08:
		sp.yaw -= lk.x * 1.9 * real * sp.sensitivity
		sp.pitch = clampf(sp.pitch - lk.y * 1.2 * real * sp.sensitivity, -1.35, -0.08)


func _self_test() -> void:
	while not game.started:
		await get_tree().process_frame
	await get_tree().create_timer(1.0).timeout
	var sp = game.spirit
	print("TEST sticks: nav_mode %s, move stick at %s, look stick at %s" % [sp.nav_mode, move_stick.get_global_rect(), look_stick.get_global_rect()])
	var f0: Vector3 = sp.focus
	var y0: float = sp.yaw
	move_stick.value = Vector2(0, -1)
	look_stick.value = Vector2(1, 0)
	await get_tree().create_timer(1.0).timeout
	move_stick.value = Vector2.ZERO
	look_stick.value = Vector2.ZERO
	print("TEST sticks: camera moved %.1f m, turned %.2f rad" % [f0.distance_to(sp.focus), absf(sp.yaw - y0)])
	# in Move mode a one-finger press on the ground edits nothing
	var e0: float = game.echo
	var c := get_viewport().get_visible_rect().size * Vector2(0.55, 0.45)
	var t := InputEventScreenTouch.new()
	t.index = 0
	t.position = c
	t.pressed = true
	Input.parse_input_event(t)
	await get_tree().create_timer(0.8).timeout
	t = t.duplicate()
	t.pressed = false
	Input.parse_input_event(t)
	await get_tree().process_frame
	print("TEST sticks: Move mode press -> echo %.1f -> %.1f (no edit)" % [e0, game.echo])
