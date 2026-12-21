class_name PauseMenu
extends CanvasLayer
## Esc: the pause menu. How to play (illustrated), controls, settings (graphics quality, volume,
## camera sensitivity, fullscreen), restart and quit. Works while the tree is paused.

var game: Node
var panel: Control           # the whole overlay; visible while paused
var quality_btn: Button
var difficulty_btn: Button
var high_quality := true
const SETTINGS := "user://hushward_settings.cfg"
var fullscreen_btn: Button
var volume: HSlider
var music_vol: HSlider
var _mus_val: Label
var sens: HSlider

var _root: UiRoot
var _card: PanelContainer
var _pages: Array[Control] = []
var _tabs: Array[Button] = []
var _resume: Button
var _summary: Label
var _vol_val: Label
var _sens_val: Label

const TAB_NAMES := ["How to play", "Controls", "Settings", "Experimental"]
## Built-in UI switches shown in Experimental next to the modules in scripts/extras/.
const BUILTIN_SWITCHES := {
	"compass": "Top-centre compass: beacon, guide lanterns, lost pilgrims, distance.",
	"click_to_jump": "Click a ? marker or the beacon's edge arrow to move the camera there.",
}
## Descriptions for known extras (others show their file name).
const EXTRA_INFO := {
	"game_speed": "Tab cycles 1× / 2× / 3×;  -  and  =  step down / up.",
	"walk_view": "Key V: green where the pilgrims can walk, orange where walkable ground ends.",
	"barks": "Pilgrims speak short lines in speech bubbles when something happens to them.",
	"footprints": "Pilgrims leave footprints in the snow that fade over a minute and a half.",
	"rescue": "A lost pilgrim's lantern lingers 60 s: raise the ground under it to bring them back.",
	"shrines": "Glowing standing stones off the path: +40 Echo when a pilgrim touches one.",
}


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	layer = 10
	_root = UiRoot.new()
	add_child(_root)
	panel = Control.new()
	panel.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	panel.visible = false
	_root.add_child(panel)

	var dim := ColorRect.new()
	dim.color = Color(0.005, 0.01, 0.025, 0.62)
	dim.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	panel.add_child(dim)

	var cc := CenterContainer.new()
	cc.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	panel.add_child(cc)
	_card = PanelContainer.new()
	_card.add_theme_stylebox_override("panel", UiKit.panel_box(28, UiKit.PANEL_SOLID, UiKit.EDGE, 0.0))
	cc.add_child(_card)
	var h := HBoxContainer.new()
	h.add_theme_constant_override("separation", 0)
	_card.add_child(h)

	# ---- left column: title, live summary, resume / restart / quit
	var left := PanelContainer.new()
	var lb := UiKit.panel_box(28, Color(1, 1, 1, 0.025), Color(0, 0, 0, 0), 34.0, false)
	lb.corner_radius_top_right = 0
	lb.corner_radius_bottom_right = 0
	left.add_theme_stylebox_override("panel", lb)
	left.custom_minimum_size = Vector2(300, 0)
	h.add_child(left)
	var lv := VBoxContainer.new()
	lv.add_theme_constant_override("separation", 12)
	left.add_child(lv)
	lv.add_child(UiKit.label("HUSHWARD", 13, Color(UiKit.WARM, 0.85), 1, 5))
	lv.add_child(UiKit.label("Paused", 44, UiKit.TEXT, 2))
	_summary = UiKit.para("", 15, UiKit.TEXT_DIM, 230)
	lv.add_child(_summary)
	var art := UiArt.make("lantern", Vector2(232, 130))
	lv.add_child(art)
	var sp := Control.new()
	sp.size_flags_vertical = Control.SIZE_EXPAND_FILL
	lv.add_child(sp)
	_resume = _button("Resume", toggle, true)
	lv.add_child(_resume)
	lv.add_child(_button("Restart", func() -> void:
		get_tree().paused = false
		get_tree().reload_current_scene()))
	lv.add_child(_button("Quit", func() -> void: get_tree().quit()))
	var hintl := UiKit.label("Esc  to resume", 13, UiKit.TEXT_FAINT, 0, 1)
	hintl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	lv.add_child(hintl)

	# ---- right: tabs and pages
	var rm := MarginContainer.new()
	for side in ["left", "right"]:
		rm.add_theme_constant_override("margin_" + side, 36)
	rm.add_theme_constant_override("margin_top", 30)
	rm.add_theme_constant_override("margin_bottom", 34)
	h.add_child(rm)
	var rv := VBoxContainer.new()
	rv.add_theme_constant_override("separation", 26)
	rm.add_child(rv)
	var tabs := HBoxContainer.new()
	tabs.add_theme_constant_override("separation", 8)
	rv.add_child(tabs)
	var group := ButtonGroup.new()
	for i in TAB_NAMES.size():
		var tb := Button.new()
		tb.text = TAB_NAMES[i]
		tb.toggle_mode = true
		tb.button_group = group
		_tab_style(tb)
		tb.pressed.connect(_show_page.bind(i))
		tabs.add_child(tb)
		_tabs.append(tb)
	var pages := Control.new()
	pages.custom_minimum_size = Vector2(900, 600)
	rv.add_child(pages)
	_pages.append(_page_how_to())
	_pages.append(_page_controls())
	_pages.append(_page_settings())
	_pages.append(_page_experimental())
	for p in _pages:
		pages.add_child(p)
	var start_tab := 0
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--pause-tab="):
			start_tab = clampi(int(a.get_slice("=", 1)), 0, TAB_NAMES.size() - 1)
	_tabs[start_tab].button_pressed = true
	_show_page(start_tab)


func _page_how_to() -> Control:
	var g := GridContainer.new()
	g.columns = 2
	g.add_theme_constant_override("h_separation", 20)
	g.add_theme_constant_override("v_separation", 20)
	for i in UiHowTo.CARDS.size():
		g.add_child(UiHowTo.card(i, 440, 128, 19, 15))
	return g


func _page_controls() -> Control:
	var c := UiHowTo.controls()
	c.custom_minimum_size = Vector2(900, 0)
	return c


func _page_settings() -> Control:
	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", 12)
	v.custom_minimum_size = Vector2(900, 0)
	v.add_child(UiKit.label("DISPLAY", 12, UiKit.TEXT_FAINT, 1, 3))
	quality_btn = _button("High quality", _toggle_quality)
	quality_btn.custom_minimum_size = Vector2(260, 46)
	v.add_child(_row("Graphics", "Low quality turns off volumetric fog, ambient occlusion and glow.", quality_btn))
	fullscreen_btn = _button("Off", toggle_fullscreen)
	fullscreen_btn.custom_minimum_size = Vector2(260, 46)
	v.add_child(_row("Fullscreen", "Also F11.", fullscreen_btn))
	difficulty_btn = _button("Normal", _cycle_difficulty)
	difficulty_btn.custom_minimum_size = Vector2(260, 46)
	v.add_child(_row("Difficulty", "How fast the Hush rises, surge size, how quickly ledges crack, Echo regeneration.", difficulty_btn))
	var gap := Control.new()
	gap.custom_minimum_size = Vector2(0, 10)
	v.add_child(gap)
	v.add_child(UiKit.label("SOUND  &  CAMERA", 12, UiKit.TEXT_FAINT, 1, 3))
	_vol_val = UiKit.label("", 15, UiKit.TEXT, 2)
	volume = _slider(0.0, 1.0, 0.8, _vol_val)
	v.add_child(_row("Volume", "Everything: music, wind, bells and the mountain's voice.", _with_value(volume, _vol_val)))
	_mus_val = UiKit.label("", 15, UiKit.TEXT, 2)
	music_vol = _slider(0.0, 1.0, 0.8, _mus_val)
	v.add_child(_row("Music", "The soundtrack only. 0% turns it off.", _with_value(music_vol, _mus_val)))
	music_vol.value_changed.connect(func(val: float) -> void:
		if game and game.audio:
			game.audio.set_music_volume(val)
		_refresh_values()
		_save())
	_sens_val = UiKit.label("", 15, UiKit.TEXT, 2)
	sens = _slider(0.3, 2.5, 1.0, _sens_val)
	v.add_child(_row("Camera sensitivity", "How fast right-drag turns the view.", _with_value(sens, _sens_val)))
	volume.value_changed.connect(func(val: float) -> void:
		AudioServer.set_bus_volume_db(0, linear_to_db(maxf(val, 0.0001)))
		_refresh_values()
		_save())
	sens.value_changed.connect(func(val: float) -> void:
		if game and game.spirit:
			game.spirit.sensitivity = val
		_refresh_values()
		_save())
	_refresh_values()
	return v


## Settings > Experimental: every backlog feature with an on/off switch (BACKLOG.md).
func _page_experimental() -> Control:
	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", 12)
	v.custom_minimum_size = Vector2(900, 0)
	v.add_child(UiKit.label("EXPERIMENTAL FEATURES", 12, UiKit.TEXT_FAINT, 1, 3))
	v.add_child(UiKit.para("New features from the backlog. Turn one off to try the game without it.  Changes apply after Restart.", 15, Color(UiKit.WARM, 0.9), 880))
	var sc := ScrollContainer.new()
	sc.custom_minimum_size = Vector2(900, 500)
	sc.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	v.add_child(sc)
	var list := VBoxContainer.new()
	list.add_theme_constant_override("separation", 10)
	list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	sc.add_child(list)
	var ids: Array[String] = []
	for id in Features.extra_ids():
		if not ids.has(id):
			ids.append(id)
	ids.sort()
	for id in BUILTIN_SWITCHES:
		ids.append(id)
	if ids.is_empty():
		list.add_child(UiKit.label("No experimental features are installed.", 15, UiKit.TEXT_DIM))
	for id in ids:
		var desc: String = BUILTIN_SWITCHES.get(id, EXTRA_INFO.get(id, _doc_line(id)))
		var b := _button("", func() -> void: pass)
		b.custom_minimum_size = Vector2(140, 44)
		_refresh_switch(b, Features.enabled(id))
		b.pressed.connect(func() -> void:
			var on := not Features.enabled(id)
			Features.set_enabled(id, on)
			_refresh_switch(b, on))
		list.add_child(_row(_pretty(id), desc, b))
	return v


## First "## " line of an extra's source, minus its "T1-03 Name:" prefix (falls back to the path).
static func _doc_line(id: String) -> String:
	var path := "res://scripts/extras/%s.gd" % id
	var f := FileAccess.open(path, FileAccess.READ)
	while f and not f.eof_reached():
		var line := f.get_line().strip_edges()
		if line.begins_with("## "):
			line = line.substr(3)
			var colon := line.find(": ")
			if colon >= 0 and colon < 50:
				line = line.substr(colon + 2)
			return line.substr(0, 1).to_upper() + line.substr(1)
	return "scripts/extras/%s.gd" % id


static func _pretty(id: String) -> String:
	var t := id.replace("_", " ").strip_edges()
	return t.substr(0, 1).to_upper() + t.substr(1) if t != "" else id


func _refresh_switch(b: Button, on: bool) -> void:
	b.text = "On" if on else "Off"
	var col := Color(0.45, 0.95, 0.6) if on else UiKit.COLD_DIM
	UiKit.button_styles(b, col, on, 17)
	b.add_theme_color_override("font_color", col.lightened(0.2) if on else UiKit.TEXT_DIM)
	b.add_theme_color_override("font_focus_color", col.lightened(0.2) if on else UiKit.TEXT_DIM)


func _row(title: String, desc: String, ctl: Control) -> PanelContainer:
	var p := PanelContainer.new()
	p.add_theme_stylebox_override("panel", UiKit.panel_box(16, Color(1, 1, 1, 0.03), Color(1, 1, 1, 0.06), 18.0, false))
	var h := HBoxContainer.new()
	h.add_theme_constant_override("separation", 24)
	p.add_child(h)
	var tv := VBoxContainer.new()
	tv.add_theme_constant_override("separation", 3)
	tv.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	tv.alignment = BoxContainer.ALIGNMENT_CENTER
	tv.add_child(UiKit.label(title, 18, UiKit.TEXT, 1))
	tv.add_child(UiKit.label(desc, 13, UiKit.TEXT_FAINT))
	h.add_child(tv)
	ctl.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	h.add_child(ctl)
	return p


func _with_value(sl: HSlider, val: Label) -> HBoxContainer:
	var h := HBoxContainer.new()
	h.add_theme_constant_override("separation", 16)
	h.add_child(sl)
	val.custom_minimum_size = Vector2(56, 0)
	val.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	h.add_child(val)
	return h


func _slider(lo: float, hi: float, val: float, _value_label: Label) -> HSlider:
	var sl := HSlider.new()
	sl.min_value = lo
	sl.max_value = hi
	sl.step = 0.05
	sl.value = val
	sl.custom_minimum_size = Vector2(300, 30)
	var track := StyleBoxFlat.new()
	track.bg_color = Color(1, 1, 1, 0.1)
	track.set_corner_radius_all(4)
	track.anti_aliasing = true
	track.content_margin_top = 3
	track.content_margin_bottom = 3
	var fill := track.duplicate() as StyleBoxFlat
	fill.bg_color = UiKit.COLD
	var fill_hi := track.duplicate() as StyleBoxFlat
	fill_hi.bg_color = UiKit.COLD.lightened(0.2)
	sl.add_theme_stylebox_override("slider", track)
	sl.add_theme_stylebox_override("grabber_area", fill)
	sl.add_theme_stylebox_override("grabber_area_highlight", fill_hi)
	var focus := StyleBoxFlat.new()
	focus.draw_center = false
	focus.border_color = Color(UiKit.WARM, 0.7)
	focus.set_border_width_all(1)
	focus.set_corner_radius_all(8)
	focus.set_expand_margin_all(6)
	sl.add_theme_stylebox_override("focus", focus)
	sl.add_theme_icon_override("grabber", UiKit.dot_tex(22, Color(0.95, 0.96, 1.0), UiKit.COLD))
	sl.add_theme_icon_override("grabber_highlight", UiKit.dot_tex(24, Color.WHITE, UiKit.WARM))
	return sl


func _refresh_values() -> void:
	if _vol_val and volume:
		_vol_val.text = "%d%%" % int(round(volume.value * 100.0))
	if _mus_val and music_vol:
		_mus_val.text = "%d%%" % int(round(music_vol.value * 100.0))
	if _sens_val and sens:
		_sens_val.text = "%.2f×" % sens.value


func _tab_style(b: Button) -> void:
	UiKit.button_styles(b, UiKit.COLD, false, 16)
	var on := UiKit.panel_box(12, Color(UiKit.WARM.r, UiKit.WARM.g, UiKit.WARM.b, 0.16), Color(UiKit.WARM, 0.7), 0.0, false)
	on.content_margin_left = 22
	on.content_margin_right = 22
	on.content_margin_top = 10
	on.content_margin_bottom = 10
	b.add_theme_stylebox_override("pressed", on)
	b.add_theme_stylebox_override("hover_pressed", on)
	b.add_theme_color_override("font_pressed_color", UiKit.WARM_HOT)
	b.add_theme_color_override("font_hover_pressed_color", UiKit.WARM_HOT)


func _show_page(i: int) -> void:
	for k in _pages.size():
		_pages[k].visible = k == i


func toggle_fullscreen() -> void:
	var fs := DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_FULLSCREEN
	DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED if fs else DisplayServer.WINDOW_MODE_FULLSCREEN)
	_refresh_labels()
	_save()


func _refresh_labels() -> void:
	var fs := DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_FULLSCREEN
	fullscreen_btn.text = "On" if fs else "Off"


func _save() -> void:
	var cf := ConfigFile.new()
	cf.set_value("s", "volume", volume.value)
	cf.set_value("s", "music", music_vol.value)
	cf.set_value("s", "sensitivity", sens.value)
	cf.set_value("s", "high_quality", high_quality)
	cf.set_value("s", "difficulty", game.difficulty)
	cf.set_value("s", "fullscreen", DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_FULLSCREEN)
	cf.save(SETTINGS)


func load_settings() -> void:
	var cf := ConfigFile.new()
	if cf.load(SETTINGS) != OK:
		return
	volume.value = cf.get_value("s", "volume", 0.8)
	music_vol.value = cf.get_value("s", "music", 0.8)
	if game.audio:
		game.audio.set_music_volume(music_vol.value)
	sens.value = cf.get_value("s", "sensitivity", 1.0)
	game.difficulty = int(cf.get_value("s", "difficulty", 1))
	_refresh_difficulty()
	AudioServer.set_bus_volume_db(0, linear_to_db(maxf(volume.value, 0.0001)))
	game.spirit.sensitivity = sens.value
	if not bool(cf.get_value("s", "high_quality", true)):
		_toggle_quality()
	if bool(cf.get_value("s", "fullscreen", false)) and DisplayServer.get_name() != "headless":
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN)
	_refresh_labels()
	_refresh_values()


func _button(text: String, cb: Callable, primary := false) -> Button:
	var b := Button.new()
	b.text = text
	b.custom_minimum_size = Vector2(232, 50)
	UiKit.button_styles(b, UiKit.WARM if primary else UiKit.COLD, primary, 18)
	b.pressed.connect(cb)
	return b


func _update_summary() -> void:
	if game == null or not ("beacons_lit" in game):
		return
	var alive: int = game.pilgrims_alive() if game.has_method("pilgrims_alive") else 0
	_summary.text = "%d lantern%s still burning.\n%d beacon%s lit  ·  %d m climbed." % [
		alive, "" if alive == 1 else "s", game.beacons_lit, "" if game.beacons_lit == 1 else "s", int(game.max_climb)]


func toggle() -> void:
	panel.visible = not panel.visible
	get_tree().paused = panel.visible
	if panel.visible:
		_update_summary()
		panel.modulate.a = 0.0
		_card.scale = Vector2(0.97, 0.97)
		_card.pivot_offset = _card.size * 0.5
		var tw := create_tween().set_parallel(true).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
		tw.tween_property(panel, "modulate:a", 1.0, 0.25)
		tw.tween_property(_card, "scale", Vector2.ONE, 0.3)
		_resume.grab_focus.call_deferred()


const DIFFICULTY_NAMES := ["Gentle", "Normal", "Harsh"]


func _cycle_difficulty() -> void:
	game.difficulty = (game.difficulty + 1) % 3
	_refresh_difficulty()
	_save()


func _refresh_difficulty() -> void:
	if difficulty_btn:
		difficulty_btn.text = DIFFICULTY_NAMES[game.difficulty]


func _toggle_quality() -> void:
	high_quality = not high_quality
	quality_btn.text = "High quality" if high_quality else "Low  (faster)"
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
