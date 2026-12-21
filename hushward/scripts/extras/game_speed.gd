extends Node
## T1-03 Game speed: 1× / 2× / 3× to fast-forward long, easy walks.
## Tab cycles 1× → 2× → 3× → 1×; "-" steps down, "=" (or "+") steps up.
## Works through Engine.time_scale, so it is forced back to 1× while the pause menu is open,
## before the journey starts and on game over. A small pill under the compass shows "▶▶ 2×".
## Test: --test-speed=2 starts at 2× once the journey has begun.
## To remove: delete this file (and its line in HOW_TO_PLAY.txt).

const SPEEDS := [1.0, 2.0, 3.0]

var game: Node
var speed_i := 0
var _layer: CanvasLayer
var _root: UiRoot
var _pill: Control
var _a := 0.0
var _t := 0.0
var _flash := 0.0
var _owns_scale := true


func setup() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	# --autoplay=<n> (test harness) owns Engine.time_scale; stay out of its way.
	_owns_scale = not game._args.has("autoplay")
	_layer = CanvasLayer.new()
	_layer.layer = 2
	add_child(_layer)
	_root = UiRoot.new()
	_layer.add_child(_root)
	_pill = Control.new()
	_pill.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_pill.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_pill.draw.connect(_draw_pill)
	_root.add_child(_pill)
	if game._args.has("test-speed"):
		speed_i = clampi(SPEEDS.find(float(game._args["test-speed"])), 0, SPEEDS.size() - 1)


func _active() -> bool:
	return game.started and not game.game_over and not get_tree().paused


func set_speed(i: int) -> void:
	speed_i = clampi(i, 0, SPEEDS.size() - 1)
	_flash = 1.0


func _input(event: InputEvent) -> void:
	if not (event is InputEventKey) or not event.pressed or event.echo or not _active():
		return
	match (event as InputEventKey).keycode:
		KEY_TAB:
			set_speed((speed_i + 1) % SPEEDS.size())
		KEY_MINUS, KEY_KP_SUBTRACT:
			set_speed(speed_i - 1)
		KEY_EQUAL, KEY_PLUS, KEY_KP_ADD:
			set_speed(speed_i + 1)
		_:
			return
	get_viewport().set_input_as_handled()


func _process(delta: float) -> void:
	var real := delta / maxf(Engine.time_scale, 0.001) if not get_tree().paused else delta
	_t += real
	_flash = maxf(0.0, _flash - real * 1.5)
	var on := _active()
	if _owns_scale:
		var want: float = SPEEDS[speed_i] if on else 1.0
		if Engine.time_scale != want:
			Engine.time_scale = want
	var show := on and speed_i > 0
	_a = move_toward(_a, 1.0 if show else 0.0, real * 4.0)
	_pill.visible = _a > 0.01
	if _pill.visible:
		_pill.queue_redraw()


func _exit_tree() -> void:
	if _owns_scale:
		Engine.time_scale = 1.0


func _draw_pill() -> void:
	var s: float = SPEEDS[speed_i] if speed_i > 0 else 2.0
	var txt := "%d×" % int(s)
	var f := UiKit.font(2, 1)
	var fs := 16
	var tw := f.get_string_size(txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
	var w := tw + 62.0
	# under the compass strip (scripts/ui/compass.gd: y 20..90), centred
	var r := Rect2(_pill.size.x * 0.5 - w * 0.5, 98.0, w, 30.0)
	var col := UiKit.COLD.lerp(UiKit.WARM_HOT, 0.4 + 0.3 * (s - 2.0))
	var a := _a
	if _flash > 0.0:
		UiKit.draw_glow(_pill, r.get_center(), w * 0.7, Color(col, 0.35 * _flash * a))
	var sb := UiKit.panel_box(15, Color(0.03, 0.04, 0.07, 0.86 * a), Color(col, (0.5 + 0.4 * _flash) * a), 0.0, false)
	_pill.draw_style_box(sb, r)
	# two play triangles, the second one pulsing like a quickened heartbeat
	var c := r.position + Vector2(18, 15)
	var pulse := 0.6 + 0.4 * sin(_t * 3.0 * s)
	for k in 2:
		var o := c + Vector2(k * 10.0, 0)
		var ca := Color(col, a * (1.0 if k == 0 else pulse))
		UiKit.poly(_pill, PackedVector2Array([o + Vector2(-4, -6), o + Vector2(5, 0), o + Vector2(-4, 6)]), ca)
	_pill.draw_string(f, Vector2(r.position.x + 42, r.position.y + 21), txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, Color(col.lightened(0.3), a))
