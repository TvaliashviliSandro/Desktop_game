extends Node
## T1-04 Guided first climb: a short interactive lesson on the first leg. A small objectives card
## lists one step at a time; each step completes when the player actually does it. Shown on the
## first game only (remembered in user://hushward_tutorial.cfg); K skips it. Switch: "tutorial".

var game: Node
var layer: CanvasLayer
var panel: PanelContainer
var title: Label
var body: Label
var progress: Label
var _step := -1
var _done := false
var _start_yaw := 0.0
var _edits_at_halt := 0
var _t := 0.0

const SAVE := "user://hushward_tutorial.cfg"
const STEPS := [
	["Look around", "Hold the right mouse button and drag to turn the view. Scroll to zoom."],
	["See where they can walk", "Press V. Green ground is walkable; orange lines are where it ends."],
	["Stop them", "Press Space. The pilgrims wait while you plan their road."],
	["Open a way", "Pick 5 Tunnel, 3 Bridge or 7 Stairs and drag from one end to the other, toward the beacon."],
	["Send them on", "Press Space again. The glowing dots show the route they will take."],
	["Guide them", "Press 6 and click the ground to place a guide lantern. They walk through lanterns in order."],
]

## The same lessons in finger words (phones, tablets, --mobile).
const TOUCH_STEPS := [
	["Look around", "Put two fingers on the screen and twist to turn the view. Pinch to zoom, drag with two fingers to move."],
	["See where they can walk", "Tap \"Walkable ground\" on the left. Green ground is walkable; orange lines are where it ends."],
	["Stop them", "Tap Stop (bottom right). The pilgrims wait while you plan their road."],
	["Open a way", "Pick Tunnel, Bridge or Stairs in the tool bar and drag one finger from one end to the other, toward the beacon."],
	["Send them on", "Tap Go. The glowing dots show the route they will take."],
	["Guide them", "Pick Lantern and tap the ground to place a guide lantern. They walk through lanterns in order."],
]


func _steps() -> Array:
	return TOUCH_STEPS if UiRoot.is_touch() else STEPS


func setup() -> void:
	var cf := ConfigFile.new()
	if cf.load(SAVE) == OK and bool(cf.get_value("t", "done", false)) and not OS.get_cmdline_user_args().has("--test-tutorial"):
		_done = true
		return
	layer = CanvasLayer.new()
	layer.layer = 15
	add_child(layer)
	panel = PanelContainer.new()
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.03, 0.04, 0.07, 0.86)
	sb.border_color = Color(1.0, 0.8, 0.5, 0.5)
	sb.set_border_width_all(1)
	sb.set_corner_radius_all(14)
	sb.set_content_margin_all(16)
	panel.add_theme_stylebox_override("panel", sb)
	panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	layer.add_child(panel)
	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", 6)
	panel.add_child(v)
	progress = _label("", 12, Color(1.0, 0.78, 0.45))
	v.add_child(progress)
	title = _label("", 21, Color(0.96, 0.95, 0.9))
	v.add_child(title)
	body = _label("", 15, Color(0.78, 0.82, 0.92))
	body.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	body.custom_minimum_size = Vector2(330, 0)
	v.add_child(body)
	v.add_child(_label("Tap this card to skip the lesson" if UiRoot.is_touch() else "K  skip the lesson", 11, Color(0.6, 0.64, 0.72)))
	if UiRoot.is_touch():
		panel.mouse_filter = Control.MOUSE_FILTER_STOP
		panel.gui_input.connect(func(e: InputEvent) -> void:
			if e is InputEventMouseButton and e.pressed and not _done:
				_finish("Lesson skipped."))
	panel.visible = false


func _label(t: String, size: int, c: Color) -> Label:
	var l := Label.new()
	l.text = t
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", c)
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return l


func _show(i: int) -> void:
	_step = i
	if i >= _steps().size():
		_finish("Lesson complete. The mountain is yours.")
		return
	progress.text = "LESSON  %d / %d" % [i + 1, _steps().size()]
	title.text = _steps()[i][0]
	body.text = _steps()[i][1]
	panel.visible = true
	panel.modulate.a = 0.0
	create_tween().tween_property(panel, "modulate:a", 1.0, 0.5)
	if i == 0:
		_start_yaw = game.spirit.yaw
	if game.audio:
		game.audio.sfx("bell", -18.0, 2.4)


func _finish(msg: String) -> void:
	_done = true
	var cf := ConfigFile.new()
	cf.set_value("t", "done", true)
	cf.save(SAVE)
	if panel:
		var tw := create_tween()
		tw.tween_property(panel, "modulate:a", 0.0, 0.8)
		tw.tween_callback(func() -> void: panel.visible = false)
	if game.hud:
		game.hud.message(msg, 3.0)
	print("TUTORIAL finished")


func _unhandled_input(event: InputEvent) -> void:
	if _done or _step < 0:
		return
	if event is InputEventKey and event.pressed and not event.echo and (event as InputEventKey).keycode == KEY_K:
		_finish("Lesson skipped.")
		get_viewport().set_input_as_handled()


func _process(delta: float) -> void:
	if _done or game == null or not game.started:
		return
	_t += delta
	if _step < 0:
		if _t > 2.0:
			_show(0)
		return
	# keep the card top-right, under the tip area
	var vp := get_viewport().get_visible_rect().size
	panel.position = Vector2(vp.x - panel.size.x - 24, 190)
	var test := OS.get_cmdline_user_args().has("--test-tutorial")
	match _step:
		0:
			if absf(game.spirit.yaw - _start_yaw) > 0.6 or (test and _t > 3.0):
				_show(1)
		1:
			var wv: Node = game.get_node_or_null("extra_walk_view")
			if (wv and wv.get("visible_on") == true) or (wv and wv.get("on") == true) or Input.is_key_pressed(KEY_V) or (test and _t > 5.0):
				_show(2)
		2:
			if game.halted or (test and _t > 7.0):
				_edits_at_halt = game.spirit._undo.size()
				_show(3)
		3:
			if game.spirit._undo.size() > _edits_at_halt or (test and _t > 9.0):
				_show(4)
		4:
			if not game.halted or (test and _t > 11.0):
				_show(5)
		5:
			if game.guides.lanterns.size() > 0 or (test and _t > 13.0):
				_show(6)
	if game.beacons_lit >= 1 and _step >= 0 and _step < _steps().size():
		_finish("First beacon lit. You know the way now.")
