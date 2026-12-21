class_name UiHowTo
extends RefCounted
## The illustrated "how to play" cards and the controls diagram, shared by the title screen and
## the pause menu.

const CARDS := [
	["walk", "They walk on their own", "The lantern-bearers climb toward the next beacon by themselves. You never steer them: you shape the mountain under their feet."],
	["hush", "The Hush is rising", "A cold fog creeps up from below. Keep the group above it: a lantern that sinks into the Hush goes quiet for good."],
	["tools", "Shape the land", "Tools 1–5 shape the ground (hold the mouse; Bridge and Tunnel: drag end to end). 6 places guide lanterns: the pilgrims walk through them in order. 7 Stairs: drag bottom to top. 8 Flatten: hold to level a shelf."],
	["echo", "Echo is your will", "Every change to the land spends Echo. It returns slowly, and each pilgrim who reaches a beacon gives some back."],
]


static func card(i: int, width: float, art_h: float, title_size := 20, body_size := 15) -> PanelContainer:
	var d: Array = CARDS[i]
	var pc := PanelContainer.new()
	pc.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var sb := UiKit.panel_box(20, Color(0.035, 0.045, 0.075, 0.78), UiKit.EDGE, 0.0)
	pc.add_theme_stylebox_override("panel", sb)
	pc.custom_minimum_size.x = width
	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", 0)
	v.mouse_filter = Control.MOUSE_FILTER_IGNORE
	pc.add_child(v)
	# illustration on a slightly darker plate with a number badge
	var art_box := PanelContainer.new()
	var ab := UiKit.panel_box(20, Color(0.06, 0.08, 0.13, 0.9), Color(0, 0, 0, 0), 0.0, false)
	ab.corner_radius_bottom_left = 0
	ab.corner_radius_bottom_right = 0
	art_box.add_theme_stylebox_override("panel", ab)
	art_box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	v.add_child(art_box)
	var art := UiArt.make(d[0], Vector2(width, art_h))
	art_box.add_child(art)
	var body := MarginContainer.new()
	body.mouse_filter = Control.MOUSE_FILTER_IGNORE
	for side in ["left", "right"]:
		body.add_theme_constant_override("margin_" + side, 22)
	body.add_theme_constant_override("margin_top", 16)
	body.add_theme_constant_override("margin_bottom", 20)
	v.add_child(body)
	var tv := VBoxContainer.new()
	tv.add_theme_constant_override("separation", 8)
	tv.mouse_filter = Control.MOUSE_FILTER_IGNORE
	body.add_child(tv)
	var head := HBoxContainer.new()
	head.add_theme_constant_override("separation", 10)
	head.mouse_filter = Control.MOUSE_FILTER_IGNORE
	tv.add_child(head)
	var num := UiKit.label("%02d" % (i + 1), title_size - 4, Color(UiKit.WARM, 0.75), 2, 1)
	head.add_child(num)
	head.add_child(UiKit.label(d[1], title_size, UiKit.TEXT, 2))
	tv.add_child(UiKit.para(d[2], body_size, UiKit.TEXT_DIM, width - 44))
	return pc


## A row: drawn input glyph(s) + an action label.
static func control_row(glyph: Control, action: String, detail := "", gw := 150.0) -> HBoxContainer:
	var h := HBoxContainer.new()
	h.add_theme_constant_override("separation", 14)
	h.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var g := CenterContainer.new()
	g.custom_minimum_size = Vector2(gw, 40)
	g.mouse_filter = Control.MOUSE_FILTER_IGNORE
	g.add_child(glyph)
	h.add_child(g)
	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", 0)
	v.alignment = BoxContainer.ALIGNMENT_CENTER
	v.mouse_filter = Control.MOUSE_FILTER_IGNORE
	v.add_child(UiKit.label(action, 16, UiKit.TEXT, 1))
	if detail != "":
		v.add_child(UiKit.label(detail, 13, UiKit.TEXT_FAINT))
	h.add_child(v)
	return h


static func _mouse_glyph(kind: String) -> UiArt:
	return UiArt.make(kind, Vector2(30, 44))


static func _section(text: String) -> VBoxContainer:
	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", 6)
	v.mouse_filter = Control.MOUSE_FILTER_IGNORE
	v.add_child(UiKit.label(text, 12, UiKit.TEXT_FAINT, 1, 3))
	var line := UiKit.hairline(380, Color(1, 1, 1, 0.12))
	line.size_flags_horizontal = Control.SIZE_FILL
	v.add_child(line)
	return v


## Two columns: mouse & camera on the left, tools & keys on the right, signs below.
static func controls() -> Control:
	var root := VBoxContainer.new()
	root.add_theme_constant_override("separation", 22)
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var cols := HBoxContainer.new()
	cols.add_theme_constant_override("separation", 40)
	cols.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(cols)

	var left := VBoxContainer.new()
	left.add_theme_constant_override("separation", 10)
	left.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	left.mouse_filter = Control.MOUSE_FILTER_IGNORE
	cols.add_child(left)
	left.add_child(_section("SHAPE  &  LOOK"))
	left.add_child(control_row(_mouse_glyph("mouse_left"), "Shape the land", "hold with the selected tool"))
	left.add_child(control_row(_mouse_glyph("mouse_right"), "Turn the camera", "drag"))
	left.add_child(control_row(_mouse_glyph("mouse_wheel"), "Zoom", "scroll  ·  middle-drag to pan"))
	left.add_child(control_row(UiArt.keycaps(PackedStringArray(["W", "A", "S", "D"])), "Move the view", "or the arrow keys"))
	left.add_child(control_row(UiArt.keycaps(PackedStringArray(["Q", "E"])), "Rotate the view"))
	left.add_child(control_row(UiArt.keycaps(PackedStringArray(["F"])), "Follow the group"))
	left.add_child(control_row(UiArt.keycaps(PackedStringArray(["Tab", "-", "="])), "Game speed", "1×  ·  2×  ·  3×"))
	left.add_child(control_row(UiArt.make("tip_stuck", Vector2(40, 40)), "Jump to a problem", "click a ? marker or the beacon arrow"))

	var right := VBoxContainer.new()
	right.add_theme_constant_override("separation", 10)
	right.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	right.mouse_filter = Control.MOUSE_FILTER_IGNORE
	cols.add_child(right)
	right.add_child(_section("TOOLS"))
	var grid := GridContainer.new()
	grid.columns = 2
	grid.add_theme_constant_override("h_separation", 14)
	grid.add_theme_constant_override("v_separation", 6)
	grid.mouse_filter = Control.MOUSE_FILTER_IGNORE
	right.add_child(grid)
	for i in Spirit.TOOL_NAMES.size():
		var h := HBoxContainer.new()
		h.add_theme_constant_override("separation", 10)
		h.mouse_filter = Control.MOUSE_FILTER_IGNORE
		h.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var kc := UiArt.keycaps(PackedStringArray([UiKit.TOOL_KEYS[i] if i < UiKit.TOOL_KEYS.size() else str(i + 1)]))
		var cc := CenterContainer.new()
		cc.custom_minimum_size = Vector2(32, 38)
		cc.add_child(kc)
		h.add_child(cc)
		h.add_child(UiArt.make("tool%d" % i, Vector2(36, 36)))
		var v := VBoxContainer.new()
		v.add_theme_constant_override("separation", 0)
		v.alignment = BoxContainer.ALIGNMENT_CENTER
		v.add_child(UiKit.label(Spirit.TOOL_NAMES[i], 15, (Spirit.TOOL_COLORS[i] as Color).lightened(0.2), 1))
		v.add_child(UiKit.label(UiKit.TOOL_VERBS[i] if i < UiKit.TOOL_VERBS.size() else "", 12, UiKit.TEXT_FAINT))
		h.add_child(v)
		grid.add_child(h)
	right.add_child(control_row(UiArt.keycaps(PackedStringArray(["[", "]"])), "Brush size", "for Carve, Raise and Smooth", 94.0))
	var sys := HBoxContainer.new()
	sys.add_theme_constant_override("separation", 26)
	sys.add_child(control_row(UiArt.keycaps(PackedStringArray(["Esc"])), "Pause", "", 94.0))
	sys.add_child(control_row(UiArt.keycaps(PackedStringArray(["F11"])), "Fullscreen", "", 60.0))
	right.add_child(sys)

	# signs over the pilgrims' heads
	var signs := VBoxContainer.new()
	signs.add_theme_constant_override("separation", 10)
	signs.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(signs)
	signs.add_child(_section("SIGNS"))
	var sr := HBoxContainer.new()
	sr.add_theme_constant_override("separation", 28)
	signs.add_child(sr)
	sr.add_child(_sign("tip_stuck", "Can't find a way", "Tunnel or Bridge toward the beacon."))
	sr.add_child(_sign("tip_refuse", "The way leads into the Hush", "Raise higher ground, or Bridge over."))
	sr.add_child(_sign("shade", "A shade climbs", "Carve or Raise right under it."))
	return root


static func _sign(art: String, title: String, text: String) -> HBoxContainer:
	var h := HBoxContainer.new()
	h.add_theme_constant_override("separation", 10)
	h.mouse_filter = Control.MOUSE_FILTER_IGNORE
	h.add_child(UiArt.make(art, Vector2(48, 48)))
	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", 2)
	v.alignment = BoxContainer.ALIGNMENT_CENTER
	v.add_child(UiKit.label(title, 15, UiKit.TEXT, 1))
	v.add_child(UiKit.label(text, 13, UiKit.TEXT_FAINT))
	h.add_child(v)
	return h
