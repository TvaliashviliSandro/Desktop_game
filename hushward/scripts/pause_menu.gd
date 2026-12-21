class_name PauseMenu
extends CanvasLayer
## Esc: pause menu with controls, graphics quality, restart and quit. Works while the tree is paused.

var game: Node
var panel: PanelContainer
var quality_btn: Button
var high_quality := true
const SETTINGS := "user://hushward_settings.cfg"
var fullscreen_btn: Button
var volume: HSlider
var sens: HSlider


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	layer = 10
	panel = PanelContainer.new()
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.04, 0.05, 0.08, 0.92)
	sb.set_corner_radius_all(6)
	sb.set_content_margin_all(28)
	panel.add_theme_stylebox_override("panel", sb)
	panel.set_anchors_preset(Control.PRESET_CENTER)
	panel.visible = false
	add_child(panel)
	var box := VBoxContainer.new()
	box.add_theme_constant_override("separation", 12)
	panel.add_child(box)
	var title := Label.new()
	title.text = "Paused"
	title.add_theme_font_size_override("font_size", 34)
	title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(title)
	var help := Label.new()
	help.text = "Right-drag: turn    Wheel: zoom    WASD: move    Q/E: rotate    F: follow\n" \
		+ "1 Carve   2 Raise   3 Bridge   4 Smooth   5 Tunnel     [ ] tool size\n" \
		+ "Bridge and Tunnel: press at one end, release at the other.\n" \
		+ "\"?\" = a pilgrim can't find a way.   \"!\" = their only way leads into the Hush.\n" \
		+ "Shades: Carve or Raise right under one to throw it off."
	help.add_theme_font_size_override("font_size", 16)
	help.add_theme_color_override("font_color", Color(0.78, 0.82, 0.95))
	box.add_child(help)
	box.add_child(_button("Resume", toggle))
	quality_btn = _button("Graphics: High", _toggle_quality)
	box.add_child(quality_btn)
	fullscreen_btn = _button("Fullscreen: Off   (F11)", toggle_fullscreen)
	box.add_child(fullscreen_btn)
	volume = _slider(box, "Volume", 0.0, 1.0, 0.8)
	volume.value_changed.connect(func(v: float) -> void:
		AudioServer.set_bus_volume_db(0, linear_to_db(maxf(v, 0.0001)))
		_save())
	sens = _slider(box, "Camera sensitivity", 0.3, 2.5, 1.0)
	sens.value_changed.connect(func(v: float) -> void:
		game.spirit.sensitivity = v
		_save())
	box.add_child(_button("Restart", func() -> void:
		get_tree().paused = false
		get_tree().reload_current_scene()))
	box.add_child(_button("Quit", func() -> void: get_tree().quit()))


func _slider(box: VBoxContainer, text: String, lo: float, hi: float, val: float) -> HSlider:
	var row := HBoxContainer.new()
	var l := Label.new()
	l.text = text
	l.custom_minimum_size = Vector2(170, 0)
	l.add_theme_font_size_override("font_size", 16)
	row.add_child(l)
	var sl := HSlider.new()
	sl.min_value = lo
	sl.max_value = hi
	sl.step = 0.05
	sl.value = val
	sl.custom_minimum_size = Vector2(150, 30)
	sl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(sl)
	box.add_child(row)
	return sl


func toggle_fullscreen() -> void:
	var fs := DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_FULLSCREEN
	DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED if fs else DisplayServer.WINDOW_MODE_FULLSCREEN)
	_refresh_labels()
	_save()


func _refresh_labels() -> void:
	var fs := DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_FULLSCREEN
	fullscreen_btn.text = "Fullscreen: On   (F11)" if fs else "Fullscreen: Off   (F11)"


func _save() -> void:
	var cf := ConfigFile.new()
	cf.set_value("s", "volume", volume.value)
	cf.set_value("s", "sensitivity", sens.value)
	cf.set_value("s", "high_quality", high_quality)
	cf.set_value("s", "fullscreen", DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_FULLSCREEN)
	cf.save(SETTINGS)


func load_settings() -> void:
	var cf := ConfigFile.new()
	if cf.load(SETTINGS) != OK:
		return
	volume.value = cf.get_value("s", "volume", 0.8)
	sens.value = cf.get_value("s", "sensitivity", 1.0)
	AudioServer.set_bus_volume_db(0, linear_to_db(maxf(volume.value, 0.0001)))
	game.spirit.sensitivity = sens.value
	if not bool(cf.get_value("s", "high_quality", true)):
		_toggle_quality()
	if bool(cf.get_value("s", "fullscreen", false)) and DisplayServer.get_name() != "headless":
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN)
	_refresh_labels()


func _button(text: String, cb: Callable) -> Button:
	var b := Button.new()
	b.text = text
	b.custom_minimum_size = Vector2(320, 44)
	b.add_theme_font_size_override("font_size", 18)
	b.pressed.connect(cb)
	return b


func toggle() -> void:
	panel.visible = not panel.visible
	get_tree().paused = panel.visible
	if panel.visible:
		panel.reset_size()
		panel.position = (get_viewport().get_visible_rect().size - panel.size) * 0.5


func _toggle_quality() -> void:
	high_quality = not high_quality
	quality_btn.text = "Graphics: High" if high_quality else "Graphics: Low (faster)"
	var env: Environment = game.env
	env.volumetric_fog_enabled = high_quality
	env.ssao_enabled = high_quality
	env.glow_enabled = high_quality
	game.sun.directional_shadow_max_distance = 220.0 if high_quality else 90.0
	game.get_viewport().scaling_3d_scale = 1.0 if high_quality else 0.75
	if volume:
		_save()


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo and (event as InputEventKey).keycode == KEY_F11:
		toggle_fullscreen()
		get_viewport().set_input_as_handled()
		return
	if event is InputEventKey and event.pressed and not event.echo and (event as InputEventKey).keycode == KEY_ESCAPE:
		toggle()
		get_viewport().set_input_as_handled()
