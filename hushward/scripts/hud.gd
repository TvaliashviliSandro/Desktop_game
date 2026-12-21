class_name Hud
extends CanvasLayer
## The interface: a quiet, atmospheric HUD drawn in code (see scripts/ui/).
## Status cluster top-left, tool bar at the bottom, beacon/pilgrim markers at the screen edges,
## fading captions, tip cards, the title screen with an illustrated how-to-play, and game over.

var game: Node
var root: UiRoot
var halt_btn: Button
var play: Control            # everything shown while playing (fades in when the journey begins)
var status: UiStatus
var tools: UiToolBar
var marks: UiIndicators
var compass: UiCompass       # T1-12, top centre (switch: Features "compass")
var title: Control
var continue_btn: Button  # title screen: continue from the checkpoint (only when a save exists)
var over: Control
var _over_box: VBoxContainer

var _caption: Control
var msg: Label
var _msg_t := 0.0
var _msg_dur := 0.0

var hint: PanelContainer      # the tip card
var _hint_art: UiArt
var _hint_title: Label
var _hint_text: RichTextLabel
var _hint_bar: Control
var _hint_t := 0.0
var _hint_queue: Array = []
var _hints_shown := {}
var _prompt: Control
var _t := 0.0

const HINT_TIME := 9.0
const CAPTION_Y := 150.0  # clear of the compass strip and the game-speed pill above it
const TIP_INFO := {
	"stuck": ["Lost the way", "tip_stuck"],
	"refuse": ["They won't walk into the Hush", "tip_refuse"],
	"surge": ["A Hush surge", "tip_refuse"],
	"halt": ["The pilgrims are waiting", "tip_lit"],
	"storm": ["Blizzard", "tip_echo"],
	"ledge": ["Cracked ledge", "tip_stuck"],
	"echo": ["Out of Echo", "tip_echo"],
	"lit": ["A beacon is lit", "tip_lit"],
	"shade": ["A shade is climbing", "tip_shade"],
}


func _ready() -> void:
	root = UiRoot.new()
	add_child(root)

	play = Control.new()
	play.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	play.mouse_filter = Control.MOUSE_FILTER_IGNORE
	play.modulate.a = 0.0
	root.add_child(play)

	marks = UiIndicators.new()
	marks.game = game
	play.add_child(marks)

	if Features.enabled("compass"):
		compass = UiCompass.new()
		compass.game = game
		play.add_child(compass)

	status = UiStatus.new()
	status.game = game
	status.position = Vector2(28, 26)
	play.add_child(status)

	tools = UiToolBar.new()
	tools.game = game
	play.add_child(tools)
	tools.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	var tw := tools.total_width()
	tools.offset_left = -tw * 0.5
	tools.offset_right = tw * 0.5
	tools.offset_top = -tools.custom_minimum_size.y - 22
	tools.offset_bottom = -22

	# Stop / Go: halt the pilgrims to plan a road, then send them on (also Space).
	halt_btn = Button.new()
	halt_btn.focus_mode = Control.FOCUS_NONE
	halt_btn.add_theme_font_size_override("font_size", 17)
	halt_btn.custom_minimum_size = Vector2(230, 50)
	halt_btn.pressed.connect(func() -> void: game.toggle_halt())
	play.add_child(halt_btn)
	halt_btn.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	halt_btn.offset_left = tw * 0.5 + 16
	halt_btn.offset_right = tw * 0.5 + 16 + 230
	halt_btn.offset_top = -22 - 72
	halt_btn.offset_bottom = -22 - 22
	set_halted(false)

	_build_caption()
	_build_tip()
	_build_title()
	_build_game_over()


# ---------------------------------------------------------------- caption (messages)

func _build_caption() -> void:
	_caption = Control.new()
	_caption.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_caption.set_anchors_preset(Control.PRESET_CENTER_TOP)
	_caption.offset_left = -700
	_caption.offset_right = 700
	_caption.offset_top = CAPTION_Y
	_caption.offset_bottom = CAPTION_Y + 72
	_caption.modulate.a = 0.0
	root.add_child(_caption)
	# a soft dark band so the words read over bright snow or dark fog alike
	var band := TextureRect.new()
	band.texture = UiKit.glow_tex()
	band.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	band.stretch_mode = TextureRect.STRETCH_SCALE
	band.modulate = Color(0.0, 0.01, 0.03, 0.55)
	band.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	band.offset_left = 220
	band.offset_right = -220
	band.offset_top = -26
	band.offset_bottom = 26
	band.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_caption.add_child(band)
	var v := VBoxContainer.new()
	v.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	v.alignment = BoxContainer.ALIGNMENT_CENTER
	v.add_theme_constant_override("separation", 10)
	v.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_caption.add_child(v)
	msg = UiKit.label("", 27, Color(1.0, 0.92, 0.80), 1, 1, true)
	msg.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	v.add_child(msg)
	var orn := HBoxContainer.new()
	orn.alignment = BoxContainer.ALIGNMENT_CENTER
	orn.add_theme_constant_override("separation", 10)
	orn.mouse_filter = Control.MOUSE_FILTER_IGNORE
	orn.add_child(UiKit.hairline(150, Color(UiKit.WARM, 0.5)))
	var dia := UiArt.make("cairn", Vector2(14, 14))
	orn.add_child(dia)
	orn.add_child(UiKit.hairline(150, Color(UiKit.WARM, 0.5)))
	v.add_child(orn)


func message(text: String, dur: float) -> void:
	if UiRoot.is_touch():
		text = touch_words(text)
	msg.text = text
	_msg_dur = maxf(dur, 1.2)
	_msg_t = _msg_dur
	_caption.modulate.a = maxf(_caption.modulate.a, 0.15)
	_caption.offset_top = CAPTION_Y + 10
	_caption.offset_bottom = CAPTION_Y + 82


# ---------------------------------------------------------------- tip card

func _build_tip() -> void:
	hint = PanelContainer.new()
	hint.mouse_filter = Control.MOUSE_FILTER_IGNORE
	hint.add_theme_stylebox_override("panel", UiKit.panel_box(20, Color(0.03, 0.04, 0.07, 0.86), Color(UiKit.WARM, 0.3), 0.0))
	hint.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	hint.offset_left = -520
	hint.offset_right = -28
	hint.offset_top = 26
	hint.visible = false
	root.add_child(hint)
	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", 0)
	hint.add_child(v)
	var m := MarginContainer.new()
	for side in ["left", "right", "top", "bottom"]:
		m.add_theme_constant_override("margin_" + side, 18)
	v.add_child(m)
	var h := HBoxContainer.new()
	h.add_theme_constant_override("separation", 18)
	m.add_child(h)
	var plate := PanelContainer.new()
	var pb := UiKit.panel_box(34, Color(0.08, 0.1, 0.16, 0.95), Color(UiKit.WARM, 0.35), 0.0, false)
	plate.add_theme_stylebox_override("panel", pb)
	plate.size_flags_vertical = Control.SIZE_SHRINK_BEGIN
	h.add_child(plate)
	_hint_art = UiArt.make("tip", Vector2(68, 68))
	plate.add_child(_hint_art)
	var tv := VBoxContainer.new()
	tv.add_theme_constant_override("separation", 6)
	tv.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	h.add_child(tv)
	tv.add_child(UiKit.label("TIP", 11, Color(UiKit.WARM, 0.8), 1, 3))
	_hint_title = UiKit.label("", 20, UiKit.TEXT, 2)
	tv.add_child(_hint_title)
	_hint_text = RichTextLabel.new()
	_hint_text.bbcode_enabled = true
	_hint_text.fit_content = true
	_hint_text.scroll_active = false
	_hint_text.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_hint_text.custom_minimum_size = Vector2(360, 0)
	_hint_text.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_hint_text.add_theme_font_override("normal_font", UiKit.font(0))
	_hint_text.add_theme_font_override("bold_font", UiKit.font(2))
	_hint_text.add_theme_font_size_override("normal_font_size", 15)
	_hint_text.add_theme_font_size_override("bold_font_size", 15)
	_hint_text.add_theme_color_override("default_color", UiKit.TEXT_DIM)
	_hint_text.add_theme_constant_override("line_separation", 4)
	tv.add_child(_hint_text)
	_hint_bar = Control.new()
	_hint_bar.custom_minimum_size = Vector2(0, 3)
	_hint_bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_hint_bar.draw.connect(func() -> void:
		var f := clampf(_hint_t / HINT_TIME, 0.0, 1.0)
		var w := _hint_bar.size.x - 40.0
		_hint_bar.draw_line(Vector2(20, 0), Vector2(20 + w * f, 0), Color(UiKit.WARM, 0.6), 2.0, true))
	v.add_child(_hint_bar)
	var pad := Control.new()
	pad.custom_minimum_size = Vector2(0, 10)
	v.add_child(pad)


## Colour "Press 5 (Tunnel)" style references by their tool.
func _rich(text: String) -> String:
	var out := text.replace("[", "[lb]")
	var re := RegEx.new()
	re.compile("(\\d) \\((Carve|Raise|Bridge|Smooth|Tunnel)\\)")
	for mt in re.search_all(text):
		var i := Spirit.TOOL_NAMES.find(mt.get_string(2))
		var col: Color = Spirit.TOOL_COLORS[i]
		out = out.replace(mt.get_string(), "[b][color=#%s]%s · %s[/color][/b]" % [col.to_html(false), mt.get_string(1), mt.get_string(2)])
	return out


func _show_tip(key: String, text: String) -> void:
	var info: Array = TIP_INFO.get(key, ["A thought", "tip"])
	_hint_title.text = info[0]
	_hint_art.kind = info[1]
	_hint_text.text = _rich(text)
	hint.visible = true
	hint.reset_size()
	hint.modulate.a = 0.0
	hint.offset_left = -520 + 60
	hint.offset_right = -28 + 60
	var tw := create_tween().set_parallel(true).set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	tw.tween_property(hint, "modulate:a", 1.0, 0.5)
	tw.tween_property(hint, "offset_left", -520.0, 0.6)
	tw.tween_property(hint, "offset_right", -28.0, 0.6)
	_hint_t = HINT_TIME


## A one-time tip for a situation the player meets for the first time.
## Keyboard/mouse wording -> finger wording for phones: "Press 5 (Tunnel)" -> "Pick Tunnel", "click" -> "tap".
static func touch_words(t: String) -> String:
	var re := RegEx.new()
	re.compile("[Pp]ress (\\d) \\((\\w+)\\)")
	t = re.sub(t, "pick $2", true)
	re.compile("\\b(\\d) \\((\\w+)\\)")
	t = re.sub(t, "$2", true)
	for pair in [["Right-drag", "Twist with two fingers"], ["right-drag", "twist with two fingers"], ["Click", "Tap"], ["click", "tap"], ["Press Space", "Tap Stop/Go"], ["press Space", "tap Stop/Go"]]:
		t = t.replace(pair[0], pair[1])
	t = t.replace(".  pick", ".  Pick").replace(". pick", ". Pick")
	if t.begins_with("pick"):
		t = "P" + t.substr(1)
	return t


func tip(key: String, text: String) -> void:
	if _hints_shown.has(key):
		return
	_hints_shown[key] = true
	if UiRoot.is_touch():
		text = touch_words(text)
	_hint_queue.append([key, text])
	if OS.get_cmdline_user_args().has("--trace"):
		print("TIP queued: %s at game frame %d" % [key, game._frame])


# ---------------------------------------------------------------- title screen

func _build_title() -> void:
	title = Control.new()
	title.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	title.mouse_filter = Control.MOUSE_FILTER_IGNORE
	title.visible = false
	root.add_child(title)
	var shade := TextureRect.new()
	var g := Gradient.new()
	g.offsets = PackedFloat32Array([0.0, 0.3, 0.55, 1.0])
	g.colors = PackedColorArray([Color(0.01, 0.015, 0.03, 0.9), Color(0.01, 0.015, 0.03, 0.55), Color(0.01, 0.015, 0.03, 0.6), Color(0.01, 0.015, 0.03, 0.94)])
	var gt := GradientTexture2D.new()
	gt.gradient = g
	gt.fill_from = Vector2(0, 0)
	gt.fill_to = Vector2(0, 1)
	gt.width = 4
	gt.height = 128
	shade.texture = gt
	shade.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	shade.stretch_mode = TextureRect.STRETCH_SCALE
	shade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	shade.mouse_filter = Control.MOUSE_FILTER_IGNORE
	title.add_child(shade)

	var cc := CenterContainer.new()
	cc.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	cc.mouse_filter = Control.MOUSE_FILTER_IGNORE
	title.add_child(cc)
	var v := VBoxContainer.new()
	v.alignment = BoxContainer.ALIGNMENT_CENTER
	v.add_theme_constant_override("separation", 0)
	v.mouse_filter = Control.MOUSE_FILTER_IGNORE
	cc.add_child(v)

	var name_l := UiKit.label("HUSHWARD", 112, Color(0.96, 0.95, 0.92), 1, 30)
	name_l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	name_l.add_theme_color_override("font_shadow_color", Color(0.0, 0.01, 0.04, 0.6))
	name_l.add_theme_constant_override("shadow_outline_size", 0)
	name_l.add_theme_constant_override("shadow_offset_y", 4)
	# a soft cold halo behind the name
	var halo := TextureRect.new()
	halo.texture = UiKit.glow_tex()
	halo.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	halo.stretch_mode = TextureRect.STRETCH_SCALE
	halo.modulate = Color(0.55, 0.7, 1.0, 0.16)
	halo.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	halo.offset_left = -160
	halo.offset_right = 160
	halo.offset_top = -70
	halo.offset_bottom = 70
	halo.show_behind_parent = true
	halo.mouse_filter = Control.MOUSE_FILTER_IGNORE
	name_l.add_child(halo)
	v.add_child(name_l)
	var orn := HBoxContainer.new()
	orn.alignment = BoxContainer.ALIGNMENT_CENTER
	orn.add_theme_constant_override("separation", 14)
	orn.mouse_filter = Control.MOUSE_FILTER_IGNORE
	orn.add_child(UiKit.hairline(220, Color(UiKit.WARM, 0.55)))
	orn.add_child(UiArt.make("lantern", Vector2(26, 30)))
	orn.add_child(UiKit.hairline(220, Color(UiKit.WARM, 0.55)))
	v.add_child(orn)
	_gap(v, 14)
	var sub := UiKit.label("You are the mountain.", 30, UiKit.COLD, 0, 2)
	sub.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	v.add_child(sub)
	_gap(v, 6)
	var sub2 := UiKit.label("They carry the last lanterns. The Hush is rising.", 18, UiKit.TEXT_DIM, 0, 1)
	sub2.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	v.add_child(sub2)
	_gap(v, 40)

	var hdr := UiKit.label("HOW TO PLAY", 13, Color(UiKit.WARM, 0.85), 1, 5)
	hdr.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	v.add_child(hdr)
	_gap(v, 14)
	var cards := HBoxContainer.new()
	cards.alignment = BoxContainer.ALIGNMENT_CENTER
	cards.add_theme_constant_override("separation", 22)
	cards.mouse_filter = Control.MOUSE_FILTER_IGNORE
	v.add_child(cards)
	for i in UiHowTo.CARDS.size():
		var card := UiHowTo.card(i, 336, 150)
		card.size_flags_vertical = Control.SIZE_FILL
		cards.add_child(card)
	_gap(v, 40)

	var pr := HBoxContainer.new()
	pr.alignment = BoxContainer.ALIGNMENT_CENTER
	pr.add_theme_constant_override("separation", 14)
	pr.mouse_filter = Control.MOUSE_FILTER_IGNORE
	pr.add_child(UiKit.label("Press", 20, UiKit.TEXT, 1))
	pr.add_child(UiArt.keycaps(PackedStringArray(["Enter"]), 32))
	pr.add_child(UiKit.label("or tap" if UiRoot.is_touch() else "or click", 20, UiKit.TEXT, 1))
	var ms := UiArt.make("mouse_left", Vector2(26, 36))
	pr.add_child(ms)
	pr.add_child(UiKit.label("to begin", 20, UiKit.TEXT, 1))
	v.add_child(pr)
	_prompt = pr
	_gap(v, 16)
	# T1-05: continue from the last checkpoint
	var save := SaveGame.read()
	if not save.is_empty():
		var cb := Button.new()
		cb.focus_mode = Control.FOCUS_NONE
		cb.text = "Continue   ·   %s      (L)" % SaveGame.summary(save)
		UiKit.button_styles(cb, UiKit.WARM, true, 18)
		cb.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
		cb.pressed.connect(func() -> void: SaveGame.continue_run(get_tree()))
		v.add_child(cb)
		continue_btn = cb
		_gap(v, 16)
	var esc := UiKit.label("Esc at any time for controls and settings", 14, UiKit.TEXT_FAINT, 0, 1)
	esc.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	v.add_child(esc)


func _gap(box: Container, h: float) -> void:
	var c := Control.new()
	c.custom_minimum_size = Vector2(0, h)
	c.mouse_filter = Control.MOUSE_FILTER_IGNORE
	box.add_child(c)


func show_title() -> void:
	title.visible = true
	title.modulate.a = 0.0
	create_tween().tween_property(title, "modulate:a", 1.0, 0.8)


func hide_title() -> void:
	var tw := create_tween()
	tw.tween_property(title, "modulate:a", 0.0, 1.2)
	tw.tween_callback(func() -> void: title.visible = false)


# ---------------------------------------------------------------- game over

func _build_game_over() -> void:
	over = Control.new()
	over.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	over.mouse_filter = Control.MOUSE_FILTER_IGNORE
	over.visible = false
	root.add_child(over)
	var dim := TextureRect.new()
	dim.texture = UiKit.glow_tex()
	dim.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	dim.stretch_mode = TextureRect.STRETCH_SCALE
	dim.modulate = Color(0.0, 0.005, 0.02, 0.85)
	dim.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	dim.offset_left = -300
	dim.offset_right = 300
	dim.offset_top = -200
	dim.offset_bottom = 200
	dim.mouse_filter = Control.MOUSE_FILTER_IGNORE
	over.add_child(dim)
	var back := ColorRect.new()
	back.color = Color(0.0, 0.01, 0.03, 0.5)
	back.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	back.mouse_filter = Control.MOUSE_FILTER_IGNORE
	over.add_child(back)
	var cc := CenterContainer.new()
	cc.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	cc.mouse_filter = Control.MOUSE_FILTER_IGNORE
	over.add_child(cc)
	var card := PanelContainer.new()
	card.add_theme_stylebox_override("panel", UiKit.panel_box(28, Color(0.03, 0.04, 0.07, 0.9), UiKit.EDGE, 44.0))
	card.mouse_filter = Control.MOUSE_FILTER_IGNORE
	cc.add_child(card)
	_over_box = VBoxContainer.new()
	_over_box.add_theme_constant_override("separation", 0)
	_over_box.alignment = BoxContainer.ALIGNMENT_CENTER
	card.add_child(_over_box)


func _stat(art: String, value: String, cap: String, col: Color) -> PanelContainer:
	var p := PanelContainer.new()
	p.add_theme_stylebox_override("panel", UiKit.panel_box(18, Color(1, 1, 1, 0.035), Color(1, 1, 1, 0.07), 18.0, false))
	p.custom_minimum_size = Vector2(200, 0)
	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", 4)
	v.alignment = BoxContainer.ALIGNMENT_CENTER
	p.add_child(v)
	var a := UiArt.make(art, Vector2(54, 54), col)
	a.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	v.add_child(a)
	var vl := UiKit.label(value, 40, UiKit.TEXT, 2)
	vl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	v.add_child(vl)
	var cl := UiKit.label(cap, 12, UiKit.TEXT_FAINT, 1, 3)
	cl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	v.add_child(cl)
	return p


func show_game_over(victory := false) -> void:
	for c in _over_box.get_children():
		c.queue_free()
	var icon := UiArt.make("cairn" if victory else "lantern_out", Vector2(80, 96), UiKit.WARM_HOT if victory else UiKit.WARM)
	icon.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	_over_box.add_child(icon)
	_gap(_over_box, 12)
	var t := UiKit.label("The Crown is lit." if victory else "The last lantern has gone quiet.", 36, UiKit.WARM_HOT if victory else Color(0.92, 0.93, 0.98), 1, 1)
	t.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_over_box.add_child(t)
	_gap(_over_box, 8)
	var st := UiKit.label("They stand above the Hush, at the top of the world, and sing. The mountain remembers." if victory else "The Hush closes over the mountain. Their climb is remembered.", 17, UiKit.TEXT_DIM)
	st.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_over_box.add_child(st)
	_gap(_over_box, 30)
	var row := HBoxContainer.new()
	row.alignment = BoxContainer.ALIGNMENT_CENTER
	row.add_theme_constant_override("separation", 18)
	_over_box.add_child(row)
	row.add_child(_stat("climb", "%d m" % int(game.max_climb), "CLIMBED", UiKit.COLD))
	row.add_child(_stat("cairn", str(game.beacons_lit), "BEACON%s LIT" % ("" if game.beacons_lit == 1 else "S"), UiKit.WARM))
	row.add_child(_stat("pilgrim_out", str(game.pilgrims_lost), "WENT QUIET", UiKit.COLD_DIM))
	_gap(_over_box, 24)
	var best_txt := ""
	var best_col := UiKit.TEXT_DIM
	if game.best.get("new", false):
		best_txt = "A NEW BEST"
		best_col = UiKit.WARM_HOT
	elif game.best.has("beacons"):
		best_txt = "Best   %d beacon%s  ·  %d m" % [game.best["beacons"], "" if int(game.best["beacons"]) == 1 else "s", int(game.best["climb"])]
	if best_txt != "":
		var bp := PanelContainer.new()
		bp.add_theme_stylebox_override("panel", UiKit.panel_box(16, Color(best_col.r, best_col.g, best_col.b, 0.1), Color(best_col, 0.45), 0.0, false))
		bp.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
		var bm := MarginContainer.new()
		bm.add_theme_constant_override("margin_left", 20)
		bm.add_theme_constant_override("margin_right", 20)
		bm.add_theme_constant_override("margin_top", 6)
		bm.add_theme_constant_override("margin_bottom", 6)
		bp.add_child(bm)
		bm.add_child(UiKit.label(best_txt, 15, best_col, 1, 3 if best_txt == best_txt.to_upper() else 1))
		_over_box.add_child(bp)
		_gap(_over_box, 26)
	_over_box.add_child(UiKit.hairline(520, Color(1, 1, 1, 0.12)))
	_gap(_over_box, 22)
	var pr := HBoxContainer.new()
	pr.alignment = BoxContainer.ALIGNMENT_CENTER
	pr.add_theme_constant_override("separation", 12)
	if victory:
		pr.add_child(UiKit.label("Press", 20, UiKit.TEXT, 1))
		pr.add_child(UiArt.keycaps(PackedStringArray(["C"]), 32))
		pr.add_child(UiKit.label("to keep climbing, endlessly   ·  ", 20, UiKit.TEXT, 1))
		pr.add_child(UiArt.keycaps(PackedStringArray(["R"]), 32))
		pr.add_child(UiKit.label("to begin a new pilgrimage", 20, UiKit.TEXT, 1))
	else:
		pr.add_child(UiKit.label("Press", 20, UiKit.TEXT, 1))
		pr.add_child(UiArt.keycaps(PackedStringArray(["R"]), 32))
		pr.add_child(UiKit.label("to begin again", 20, UiKit.TEXT, 1))
	_over_box.add_child(pr)
	_prompt = pr
	over.visible = true
	over.modulate.a = 0.0
	create_tween().tween_property(over, "modulate:a", 1.0, 1.6)


func set_halted(h: bool) -> void:
	if halt_btn == null:
		return
	var key := "" if UiRoot.is_touch() else "   (Space)"
	halt_btn.text = ("▶  Go" if h else "■  Stop") + key
	var c := Color(0.45, 0.95, 0.6) if h else Color(1.0, 0.72, 0.45)
	for st in ["normal", "hover", "pressed"]:
		var sb := StyleBoxFlat.new()
		sb.set_corner_radius_all(14)
		sb.bg_color = Color(c.r * 0.18, c.g * 0.18, c.b * 0.18, 0.88 if st == "normal" else 0.95)
		sb.border_color = Color(c, 0.9 if st != "normal" else 0.6)
		sb.set_border_width_all(2)
		halt_btn.add_theme_stylebox_override(st, sb)
	halt_btn.add_theme_color_override("font_color", c.lightened(0.2))
	halt_btn.add_theme_color_override("font_hover_color", Color.WHITE)


func hide_game_over() -> void:
	var tw := create_tween()
	tw.tween_property(over, "modulate:a", 0.0, 1.0)
	tw.tween_callback(func() -> void: over.visible = false)


## A region's name card: large title + one line of story, fading in and out mid-screen.
func region_card(title_text: String, line: String) -> void:
	var box := VBoxContainer.new()
	box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	box.alignment = BoxContainer.ALIGNMENT_CENTER
	box.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	box.offset_top = -160
	var cap := UiKit.label("YOU ENTER", 14, UiKit.WARM, 1, 3)
	cap.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(cap)
	var t := UiKit.label(title_text, 54, Color(0.95, 0.94, 0.9), 2, 2)
	t.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(t)
	var l := UiKit.label(line, 19, UiKit.TEXT_DIM, 1)
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	box.add_child(l)
	root.add_child(box)
	box.modulate.a = 0.0
	var tw := create_tween()
	tw.tween_property(box, "modulate:a", 1.0, 1.8)
	tw.tween_interval(4.0)
	tw.tween_property(box, "modulate:a", 0.0, 2.0)
	tw.tween_callback(box.queue_free)


# ---------------------------------------------------------------- per frame

func _process(delta: float) -> void:
	_t += delta
	if game == null or game.spirit == null:
		return
	var want: float = 1.0 if game.started and not game.game_over else 0.0
	play.modulate.a = move_toward(play.modulate.a, want, delta * (1.2 if want > 0.5 else 2.0))
	play.visible = play.modulate.a > 0.01
	if _prompt and _prompt.is_visible_in_tree():
		_prompt.modulate.a = 0.65 + 0.35 * sin(_t * 2.4)

	# tips: one at a time, each for a few seconds
	if _hint_t > 0.0:
		_hint_t -= delta
		_hint_bar.queue_redraw()
		if _hint_t <= 0.0:
			var tw := create_tween()
			tw.tween_property(hint, "modulate:a", 0.0, 0.5)
			tw.tween_callback(func() -> void:
				if _hint_t <= 0.0:
					hint.visible = false)
	elif not _hint_queue.is_empty() and not game.game_over:
		var h: Array = _hint_queue.pop_front()
		_show_tip(h[0], h[1])
		if OS.get_cmdline_user_args().has("--trace"):
			print("TIP shown at %s size %s visible_in_tree=%s" % [hint.position, hint.size, hint.is_visible_in_tree()])

	# caption: fade in, hold, drift up a little and fade out
	if _msg_t > 0.0:
		_msg_t -= delta
		var age := _msg_dur - _msg_t
		var a := minf(1.0, age / 0.35)
		if _msg_t < 1.0:
			a = minf(a, maxf(0.0, _msg_t))
		_caption.modulate.a = a
		var lift := 10.0 * (1.0 - minf(1.0, age / 0.6))
		_caption.offset_top = CAPTION_Y + lift
		_caption.offset_bottom = CAPTION_Y + 72 + lift
	elif _caption.modulate.a > 0.0:
		_caption.modulate.a = 0.0


func _input(event: InputEvent) -> void:
	# "click to begin": any left click while the title is up starts the journey
	if title and title.visible and title.modulate.a > 0.5 and event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if continue_btn and continue_btn.get_global_rect().has_point(mb.position):
			return  # the Continue button handles this click
		if mb.pressed and mb.button_index == MOUSE_BUTTON_LEFT and game and not game.started and game.has_method("begin_journey"):
			game.begin_journey()
