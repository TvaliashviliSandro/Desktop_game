class_name PauseMenu
extends CanvasLayer
## Esc: pause menu with controls, graphics quality, restart and quit. Works while the tree is paused.

var game: Node
var panel: PanelContainer
var quality_btn: Button
var high_quality := true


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
	box.add_child(_button("Restart", func() -> void:
		get_tree().paused = false
		get_tree().reload_current_scene()))
	box.add_child(_button("Quit", func() -> void: get_tree().quit()))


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


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo and (event as InputEventKey).keycode == KEY_ESCAPE:
		toggle()
		get_viewport().set_input_as_handled()
