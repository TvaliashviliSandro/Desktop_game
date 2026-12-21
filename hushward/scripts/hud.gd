class_name Hud
extends CanvasLayer
## Minimal, quiet interface: the world should do most of the talking.

var game: Node
var root: Control
var title: Control
var stats: Label
var echo_bar: ProgressBar
var tools: Label
var msg: Label
var over: Label
var _msg_t := 0.0
var hint: Label
var _hint_t := 0.0
var _hint_queue: Array[String] = []
var _hints_shown := {}


func _ready() -> void:
	root = Control.new()
	root.set_anchors_preset(Control.PRESET_FULL_RECT)
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(root)

	var box := VBoxContainer.new()
	box.position = Vector2(28, 22)
	root.add_child(box)
	var echo_l := _label("ECHO", 15, Color(0.75, 0.82, 1.0, 0.85))
	box.add_child(echo_l)
	echo_bar = ProgressBar.new()
	echo_bar.custom_minimum_size = Vector2(260, 10)
	echo_bar.show_percentage = false
	var fg := StyleBoxFlat.new()
	fg.bg_color = Color(0.62, 0.78, 1.0)
	var bg := StyleBoxFlat.new()
	bg.bg_color = Color(1, 1, 1, 0.08)
	echo_bar.add_theme_stylebox_override("fill", fg)
	echo_bar.add_theme_stylebox_override("background", bg)
	box.add_child(echo_bar)
	stats = _label("", 17, Color(0.92, 0.9, 0.85))
	box.add_child(stats)

	tools = _label("", 17, Color(0.9, 0.92, 1.0, 0.9))
	tools.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	tools.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	tools.position = Vector2(-500, -54)
	tools.size = Vector2(1000, 30)
	root.add_child(tools)

	msg = _label("", 24, Color(1.0, 0.9, 0.75))
	msg.set_anchors_preset(Control.PRESET_CENTER_TOP)
	msg.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	msg.position = Vector2(-500, 90)
	msg.size = Vector2(1000, 40)
	msg.modulate.a = 0.0
	root.add_child(msg)

	hint = _label("", 19, Color(1.0, 0.93, 0.78))
	hint.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	hint.position = Vector2(-430, -150)
	hint.size = Vector2(860, 80)
	var hb := StyleBoxFlat.new()
	hb.bg_color = Color(0.05, 0.06, 0.1, 0.78)
	hb.set_corner_radius_all(6)
	hb.set_content_margin_all(12)
	hint.add_theme_stylebox_override("normal", hb)
	hint.visible = false
	root.add_child(hint)
	hint.offset_left = -430
	hint.offset_right = 430
	hint.offset_top = -190
	hint.offset_bottom = -100
	hint.grow_vertical = Control.GROW_DIRECTION_BEGIN

	title = Control.new()
	title.set_anchors_preset(Control.PRESET_FULL_RECT)
	title.mouse_filter = Control.MOUSE_FILTER_IGNORE
	title.visible = false
	root.add_child(title)
	var t := _label("H U S H W A R D", 72, Color(0.95, 0.93, 0.88))
	t.set_anchors_preset(Control.PRESET_CENTER)
	t.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	t.position = Vector2(-600, -140)
	t.size = Vector2(1200, 90)
	title.add_child(t)
	var sub := _label("You are the mountain.\nThey carry the last lanterns. The Hush is rising.\n\nPress Enter, or shape the land, to begin.", 22, Color(0.75, 0.8, 0.95))
	sub.set_anchors_preset(Control.PRESET_CENTER)
	sub.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	sub.position = Vector2(-600, -30)
	sub.size = Vector2(1200, 160)
	title.add_child(sub)

	over = _label("", 34, Color(0.85, 0.88, 1.0))
	over.set_anchors_preset(Control.PRESET_CENTER)
	over.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	over.position = Vector2(-600, -60)
	over.size = Vector2(1200, 160)
	over.visible = false
	root.add_child(over)


func _label(text: String, size: int, col: Color) -> Label:
	var l := Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", col)
	l.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.7))
	l.add_theme_constant_override("shadow_offset_x", 2)
	l.add_theme_constant_override("shadow_offset_y", 2)
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return l


func show_title() -> void:
	title.visible = true


func hide_title() -> void:
	var tw := create_tween()
	tw.tween_property(title, "modulate:a", 0.0, 1.5)
	tw.tween_callback(func() -> void: title.visible = false)


func show_game_over() -> void:
	var lines := "The last lantern has gone quiet.\n\nThey climbed %d m and lit %d beacon%s.\n%d lantern-bearer%s went quiet along the way." % [
		int(game.max_climb), game.beacons_lit, "" if game.beacons_lit == 1 else "s",
		game.pilgrims_lost, "" if game.pilgrims_lost == 1 else "s"]
	if game.best.get("new", false):
		lines += "\nA new best."
	elif game.best.has("beacons"):
		lines += "\nBest: %d beacons, %d m." % [game.best["beacons"], int(game.best["climb"])]
	over.text = lines + "\n\nPress R to begin again."
	over.size = Vector2(1200, 300)
	over.position = Vector2(-600, -170)
	tools.visible = false
	over.visible = true


## A one-time tip for a situation the player meets for the first time.
func tip(key: String, text: String) -> void:
	if _hints_shown.has(key):
		return
	_hints_shown[key] = true
	_hint_queue.append(text)
	if OS.get_cmdline_user_args().has("--trace"):
		print("TIP queued: %s at game frame %d" % [key, game._frame])


func message(text: String, dur: float) -> void:
	msg.text = text
	_msg_t = dur
	msg.modulate.a = 1.0


func _process(delta: float) -> void:
	if game == null or game.spirit == null:
		return
	echo_bar.max_value = game.echo_max
	echo_bar.value = game.echo
	var gap := 0.0
	if game.pilgrims_alive() > 0:
		gap = game.pilgrim_centroid().y - game.hush_level
	var stuck := 0
	for p in game.pilgrims:
		if p.is_alive() and p.stuck:
			stuck += 1
	stats.text = "Lanterns  %d      Beacons lit  %d      Hush  %.0f m below%s" % [
		game.pilgrims_alive(), game.beacons_lit, gap, ("      Lost the way  %d" % stuck) if stuck > 0 else ""]
	var s: Spirit = game.spirit
	var parts := []
	for i in Spirit.TOOL_NAMES.size():
		var n: String = "%d %s" % [i + 1, Spirit.TOOL_NAMES[i]]
		parts.append("[ %s ]" % n if i == s.tool else "  %s  " % n)
	tools.text = "   ".join(parts) + "      radius %.1f" % s.radius
	if _hint_t > 0.0:
		_hint_t -= delta
		if _hint_t <= 0.0:
			hint.visible = false
	elif not _hint_queue.is_empty():
		hint.text = _hint_queue.pop_front()
		hint.visible = true
		_hint_t = 9.0
		if OS.get_cmdline_user_args().has("--trace"):
			print("TIP shown at %s size %s visible_in_tree=%s" % [hint.position, hint.size, hint.is_visible_in_tree()])
	if _msg_t > 0.0:
		_msg_t -= delta
		if _msg_t < 1.0:
			msg.modulate.a = maxf(0.0, _msg_t)
