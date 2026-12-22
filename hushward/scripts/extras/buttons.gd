extends Node
## Clickable controls: every toggle in the game can be used with the mouse.
## A dock on the left edge of the screen, under the status panel:
##   SPEED     1x  2x  3x        (same as Tab / - / =)
##   VIEW      Follow group (F), Walkability (V)
##   CAMERA    Fly up (Shift / PgUp), Fly down (Ctrl / PgDn)  — hold the button
##   EDIT      Undo (Ctrl+Z)
##   Menu (Esc)
## Stop / Go stays next to the tool bar. Buttons light up while their mode is on.
## Test: --test-buttons prints the dock layout and presses each button once.
## To remove: delete this file.

var game: Node
var _layer: CanvasLayer
var _root: UiRoot
var _dock: PanelContainer
var _speed_btns: Array[Button] = []
var _follow: Button
var _walk: Button
var _undo: Button
var _up: Button
var _down: Button
var _a := 0.0
var _col: VBoxContainer
var _fold: Button
var folded := false
var _lift := 0.0

const W := 214.0


func setup() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	_layer = CanvasLayer.new()
	_layer.layer = 3
	add_child(_layer)
	_root = UiRoot.new()
	_layer.add_child(_root)

	_dock = PanelContainer.new()
	var sb := UiKit.panel_box(18, Color(0.035, 0.045, 0.075, 0.78), Color(1, 1, 1, 0.10), 14.0, true)
	_dock.add_theme_stylebox_override("panel", sb)
	_dock.mouse_filter = Control.MOUSE_FILTER_STOP
	_root.add_child(_dock)
	var col := VBoxContainer.new()
	col.add_theme_constant_override("separation", 8)
	_dock.add_child(col)
	_col = col
	# fold the dock away (phones need the screen); the small tab brings it back
	_fold = _btn("◂  Hide", "")
	_fold.custom_minimum_size = Vector2(W, 36)
	_fold.tooltip_text = "Fold the controls away"
	_fold.pressed.connect(func() -> void: set_folded(not folded))
	col.add_child(_fold)

	col.add_child(_head("SPEED"))
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 6)
	col.add_child(row)
	for i in 3:
		var b := _btn("%d×" % (i + 1), "")
		b.custom_minimum_size = Vector2((W - 12.0) / 3.0, 44)
		b.pressed.connect(_set_speed.bind(i))
		b.tooltip_text = "Game speed %d×  (Tab cycles)  — Echo returns faster too" % (i + 1)
		row.add_child(b)
		_speed_btns.append(b)

	col.add_child(_head("VIEW"))
	_follow = _btn("Follow group", "F")
	_follow.pressed.connect(_on_follow)
	col.add_child(_follow)
	_walk = _btn("Walkable ground", "V")
	_walk.pressed.connect(_on_walk)
	col.add_child(_walk)

	col.add_child(_head("CAMERA"))
	var row2 := HBoxContainer.new()
	row2.add_theme_constant_override("separation", 6)
	col.add_child(row2)
	_up = _btn("▲ Up", "")
	_up.tooltip_text = "Hold to fly the camera up  (Shift or Page Up)"
	_down = _btn("▼ Down", "")
	_down.tooltip_text = "Hold to fly the camera down  (Ctrl or Page Down)"
	_up.button_down.connect(func() -> void: _lift = 1.0)
	_down.button_down.connect(func() -> void: _lift = -1.0)
	_up.button_up.connect(func() -> void: _lift = 0.0)
	_down.button_up.connect(func() -> void: _lift = 0.0)
	for b in [_up, _down]:
		b.custom_minimum_size = Vector2((W - 6.0) / 2.0, 44)
		row2.add_child(b)

	col.add_child(_head("EDIT"))
	_undo = _btn("Undo", "Ctrl+Z")
	_undo.pressed.connect(func() -> void: game.spirit.undo_last())
	col.add_child(_undo)

	col.add_child(UiKit.hairline(W))
	var menu := _btn("Menu", "Esc")
	menu.pressed.connect(_on_menu)
	col.add_child(menu)

	_root.resized.connect(_place)
	_place.call_deferred()
	if game._args.has("test-fold"):
		set_folded.call_deferred(true)
	if game._args.has("test-buttons"):
		_self_test.call_deferred()


func set_folded(f: bool) -> void:
	folded = f
	for c in _col.get_children():
		if c != _fold:
			c.visible = not f
	_fold.text = "▸" if f else "◂  Hide"
	_fold.custom_minimum_size = Vector2(44 if f else W, 36)
	_place.call_deferred()


func _head(t: String) -> Label:
	var l := UiKit.label(t, 13, Color(UiKit.TEXT, 0.55), 1, 3)
	return l


func _btn(text: String, key: String) -> Button:
	var b := Button.new()
	b.focus_mode = Control.FOCUS_NONE
	b.text = text if key == "" or UiRoot.is_touch() else "%s   %s" % [text, key]
	b.alignment = HORIZONTAL_ALIGNMENT_CENTER
	b.custom_minimum_size = Vector2(W, 44)
	UiKit.button_styles(b, UiKit.COLD, false, 16)
	for side in ["left", "right"]:
		for st in ["normal", "hover", "pressed", "hover_pressed", "disabled"]:
			var s: StyleBox = b.get_theme_stylebox(st)
			s.set("content_margin_" + side, 8)
	if key != "":
		b.tooltip_text = "%s  (%s)" % [text, key]
	return b


func _place() -> void:
	if _dock == null:
		return
	_dock.reset_size()
	var sz := _dock.get_combined_minimum_size()
	# left edge, under the status panel (tips and lessons use the right side, the tool bar the bottom)
	_dock.position = Vector2(22.0, 240.0 if folded else maxf(270.0, _root.size.y * 0.5 - sz.y * 0.5 + 40.0))


func _speed_node() -> Node:
	return game.get_node_or_null("extra_game_speed")


func _walk_node() -> Node:
	return game.get_node_or_null("extra_walk_view")


func _set_speed(i: int) -> void:
	var gs := _speed_node()
	if gs:
		gs.set_speed(i)


func _on_follow() -> void:
	game.spirit.following = true
	game.spirit.follow_target = null
	game.hud.message("Following the whole group.", 1.8)


func _on_walk() -> void:
	var wv := _walk_node()
	if wv:
		wv.set_on(not wv.on)
		game.hud.message("Walkability view %s (V)" % ("on" if wv.on else "off"), 2.0)


func _on_menu() -> void:
	for c in game.get_children():
		if c is PauseMenu:
			c.toggle()
			return


func _lit(b: Button, on: bool, accent := UiKit.WARM) -> void:
	var want := accent if on else UiKit.COLD
	if b.get_meta("lit", false) == on:
		return
	b.set_meta("lit", on)
	UiKit.button_styles(b, want, on, 16)
	for side in ["left", "right"]:
		for st in ["normal", "hover", "pressed", "hover_pressed", "disabled"]:
			var s: StyleBox = b.get_theme_stylebox(st)
			s.set("content_margin_" + side, 8)


func _process(delta: float) -> void:
	var real := delta / maxf(Engine.time_scale, 0.001) if not get_tree().paused else delta
	var show: bool = game.started and not game.game_over and not get_tree().paused
	_a = move_toward(_a, 1.0 if show else 0.0, real * 5.0)
	_dock.visible = _a > 0.01
	_dock.modulate.a = _a
	if not _dock.visible:
		return
	var gs := _speed_node()
	for i in _speed_btns.size():
		_speed_btns[i].visible = gs != null
		_lit(_speed_btns[i], gs != null and gs.speed_i == i)
	var sp = game.spirit
	_lit(_follow, sp.following and sp.follow_target == null)
	var wv := _walk_node()
	_walk.visible = wv != null and not folded
	if wv:
		_lit(_walk, wv.on, Color(0.45, 0.95, 0.6))
	_undo.disabled = sp._undo.is_empty()
	# held fly buttons
	var lift := _lift
	if lift != 0.0:
		sp.following = false
		sp.follow_target = null
		sp.focus.y += lift * maxf(8.0, sp.distance * 0.5) * real


func _self_test() -> void:
	while not game.started:
		await get_tree().process_frame
	await get_tree().create_timer(0.5).timeout
	_place()
	print("TEST buttons: dock at %s size %s (screen %s)" % [_dock.position, _dock.size, _root.size])
	_set_speed(2)
	await get_tree().process_frame
	await get_tree().process_frame
	print("TEST buttons: speed -> time_scale %.1f" % Engine.time_scale)
	_set_speed(0)
	_on_walk()
	print("TEST buttons: walk view %s" % _walk_node().on)
	_on_walk()
	game.spirit.following = false
	_on_follow()
	print("TEST buttons: following %s" % game.spirit.following)
	# fly keys: Shift up, Ctrl down
	var sp = game.spirit
	sp.following = false
	var y0: float = sp.focus.y
	var k := InputEventKey.new()
	k.keycode = KEY_SHIFT
	k.pressed = true
	Input.parse_input_event(k)
	await get_tree().create_timer(1.0).timeout
	k = k.duplicate()
	k.pressed = false
	Input.parse_input_event(k)
	var y1: float = sp.focus.y
	k = InputEventKey.new()
	k.keycode = KEY_CTRL
	k.pressed = true
	Input.parse_input_event(k)
	await get_tree().create_timer(4.0).timeout
	k = k.duplicate()
	k.pressed = false
	Input.parse_input_event(k)
	var y2: float = sp.focus.y
	var solid: bool = game.world.tool.get_voxel_f(Vector3i(sp.focus.floor())) < 0.0
	print("TEST fly: shift %.1f -> %.1f, ctrl -> %.1f, inside rock: %s" % [y0, y1, y2, solid])

