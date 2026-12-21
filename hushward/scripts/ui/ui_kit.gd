class_name UiKit
extends RefCounted
## Shared look of the Hushward interface: palette, fonts, styleboxes and procedurally drawn icons.
## The world is cold (blue-grey moonlight); only lanterns and beacons are warm.

const PANEL := Color(0.030, 0.040, 0.068, 0.74)
const PANEL_SOLID := Color(0.030, 0.038, 0.062, 0.94)
const EDGE := Color(0.62, 0.72, 0.92, 0.16)
const COLD := Color(0.64, 0.80, 1.0)
const COLD_DIM := Color(0.46, 0.56, 0.74)
const TEXT := Color(0.93, 0.94, 0.97)
const TEXT_DIM := Color(0.63, 0.69, 0.80)
const TEXT_FAINT := Color(0.50, 0.56, 0.68)
const WARM := Color(1.0, 0.74, 0.40)
const WARM_HOT := Color(1.0, 0.86, 0.58)
const DANGER := Color(1.0, 0.38, 0.30)
const EARTH := Color(0.30, 0.34, 0.44)
const VOID := Color(0.015, 0.02, 0.035)

const TOOL_KEYS := ["1", "2", "3", "4", "5", "6", "7", "8"]
const TOOL_VERBS := ["Dig the ground away", "Lift the ground up", "Span a gap", "Soften slopes", "Bore through rock", "Mark the way", "Cut climbable steps", "Level a shelf"]

static var _fonts := {}
static var _glow: Texture2D
static var _dot: Texture2D


# ------------------------------------------------------------------ fonts & labels

## weight: 0 regular, 1 semibold, 2 bold. spacing: extra pixels between glyphs.
static func font(weight := 0, spacing := 0) -> Font:
	var key := "%d_%d" % [weight, spacing]
	if _fonts.has(key):
		return _fonts[key]
	var fv := FontVariation.new()
	fv.base_font = ThemeDB.fallback_font
	fv.variation_embolden = [0.0, 0.45, 0.9][clampi(weight, 0, 2)]
	fv.spacing_glyph = spacing
	_fonts[key] = fv
	return fv


static func label(text: String, size: int, col: Color, weight := 0, spacing := 0, outline := false) -> Label:
	var l := Label.new()
	l.text = text
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	style_label(l, size, col, weight, spacing, outline)
	return l


static func style_label(l: Control, size: int, col: Color, weight := 0, spacing := 0, outline := false) -> void:
	l.add_theme_font_override("font", font(weight, spacing))
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", col)
	l.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.55))
	l.add_theme_constant_override("shadow_offset_x", 0)
	l.add_theme_constant_override("shadow_offset_y", 2)
	l.add_theme_constant_override("shadow_outline_size", 6)
	if outline:
		l.add_theme_color_override("font_outline_color", Color(0.0, 0.01, 0.03, 0.6))
		l.add_theme_constant_override("outline_size", maxi(2, size / 8))


## Body text that word-wraps inside a container.
static func para(text: String, size: int, col: Color, width := 0.0) -> Label:
	var l := label(text, size, col)
	l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	l.add_theme_constant_override("line_spacing", int(size * 0.28))
	if width > 0.0:
		l.custom_minimum_size.x = width
	return l


# ------------------------------------------------------------------ styleboxes

static func panel_box(radius := 18, bg := PANEL, border := EDGE, pad := 18.0, shadow := true) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.set_corner_radius_all(radius)
	sb.corner_detail = 10
	sb.anti_aliasing = true
	sb.border_color = border
	sb.set_border_width_all(1)
	sb.set_content_margin_all(pad)
	if shadow:
		sb.shadow_color = Color(0, 0, 0, 0.32)
		sb.shadow_size = 14
		sb.shadow_offset = Vector2(0, 4)
	return sb


static func button_styles(b: Button, accent := COLD, primary := false, size := 18) -> void:
	var base := Color(1, 1, 1, 0.045) if not primary else Color(accent.r, accent.g, accent.b, 0.16)
	var normal := panel_box(12, base, Color(1, 1, 1, 0.09) if not primary else Color(accent, 0.45), 0.0, false)
	normal.content_margin_left = 22
	normal.content_margin_right = 22
	normal.content_margin_top = 10
	normal.content_margin_bottom = 10
	var hover: StyleBoxFlat = normal.duplicate()
	hover.bg_color = Color(accent.r, accent.g, accent.b, 0.20 if not primary else 0.30)
	hover.border_color = Color(accent, 0.75)
	hover.shadow_color = Color(accent, 0.22)
	hover.shadow_size = 10
	var pressed: StyleBoxFlat = normal.duplicate()
	pressed.bg_color = Color(accent.r, accent.g, accent.b, 0.38)
	pressed.border_color = accent
	var focus := StyleBoxFlat.new()
	focus.draw_center = false
	focus.set_corner_radius_all(14)
	focus.corner_detail = 10
	focus.anti_aliasing = true
	focus.border_color = Color(WARM, 0.85)
	focus.set_border_width_all(2)
	focus.set_expand_margin_all(3)
	b.add_theme_stylebox_override("normal", normal)
	b.add_theme_stylebox_override("hover", hover)
	b.add_theme_stylebox_override("pressed", pressed)
	b.add_theme_stylebox_override("hover_pressed", pressed)
	b.add_theme_stylebox_override("focus", focus)
	b.add_theme_stylebox_override("disabled", normal)
	b.add_theme_font_override("font", font(1, 1))
	b.add_theme_font_size_override("font_size", size)
	b.add_theme_color_override("font_color", TEXT if not primary else WARM_HOT)
	b.add_theme_color_override("font_hover_color", Color.WHITE)
	b.add_theme_color_override("font_pressed_color", Color.WHITE)
	b.add_theme_color_override("font_focus_color", TEXT if not primary else WARM_HOT)
	b.add_theme_color_override("font_hover_pressed_color", Color.WHITE)


## A horizontal hairline that fades out at both ends.
static func hairline(width: float, col := Color(1, 1, 1, 0.16)) -> TextureRect:
	var g := Gradient.new()
	g.set_color(0, Color(col, 0.0))
	g.set_color(1, Color(col, 0.0))
	g.add_point(0.5, col)
	var gt := GradientTexture2D.new()
	gt.gradient = g
	gt.width = 256
	gt.height = 2
	var tr := TextureRect.new()
	tr.texture = gt
	tr.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	tr.stretch_mode = TextureRect.STRETCH_SCALE
	tr.custom_minimum_size = Vector2(width, 1)
	tr.mouse_filter = Control.MOUSE_FILTER_IGNORE
	tr.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	tr.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	return tr


# ------------------------------------------------------------------ textures

## Soft radial glow (white, alpha falls off smoothly). Modulate to tint.
static func glow_tex() -> Texture2D:
	if _glow:
		return _glow
	var g := Gradient.new()
	g.offsets = PackedFloat32Array([0.0, 0.25, 0.55, 1.0])
	g.colors = PackedColorArray([Color(1, 1, 1, 1), Color(1, 1, 1, 0.55), Color(1, 1, 1, 0.14), Color(1, 1, 1, 0)])
	var gt := GradientTexture2D.new()
	gt.gradient = g
	gt.fill = GradientTexture2D.FILL_RADIAL
	gt.fill_from = Vector2(0.5, 0.5)
	gt.fill_to = Vector2(0.5, 0.0)
	gt.width = 128
	gt.height = 128
	_glow = gt
	return gt


## Anti-aliased filled disc, for slider grabbers.
static func dot_tex(px := 22, col := Color.WHITE, ring := Color(0, 0, 0, 0)) -> Texture2D:
	var img := Image.create(px, px, false, Image.FORMAT_RGBA8)
	var c := (px - 1) * 0.5
	var r := px * 0.5 - 1.0
	for y in px:
		for x in px:
			var d := Vector2(x - c, y - c).length()
			var a := clampf(r - d + 0.5, 0.0, 1.0)
			var colr := col
			if ring.a > 0.0 and d > r - 2.5:
				colr = ring
			img.set_pixel(x, y, Color(colr, colr.a * a))
	return ImageTexture.create_from_image(img)


static func draw_glow(ci: CanvasItem, c: Vector2, r: float, col: Color) -> void:
	ci.draw_texture_rect(glow_tex(), Rect2(c - Vector2(r, r), Vector2(r, r) * 2.0), false, col)


# ------------------------------------------------------------------ geometry helpers

static func ellipse(c: Vector2, rx: float, ry: float, n := 28, a0 := 0.0, a1 := TAU) -> PackedVector2Array:
	var pts := PackedVector2Array()
	for i in n + 1:
		var a := lerpf(a0, a1, float(i) / n)
		pts.append(c + Vector2(cos(a) * rx, sin(a) * ry))
	return pts


static func poly(ci: CanvasItem, pts: PackedVector2Array, fill: Color, stroke := Color(0, 0, 0, 0), w := 1.5) -> void:
	if fill.a > 0.0 and pts.size() >= 3 and not Geometry2D.triangulate_polygon(pts).is_empty():
		ci.draw_colored_polygon(pts, fill)
		# soften the polygon edge
		var closed := pts.duplicate()
		closed.append(pts[0])
		ci.draw_polyline(closed, fill, 1.0, true)
	if stroke.a > 0.0:
		var closed2 := pts.duplicate()
		closed2.append(pts[0])
		ci.draw_polyline(closed2, stroke, w, true)


static func arrow(ci: CanvasItem, a: Vector2, b: Vector2, col: Color, w: float, head := 0.0) -> void:
	ci.draw_line(a, b, col, w, true)
	var d := (b - a).normalized()
	var h := head if head > 0.0 else w * 3.2
	var n := Vector2(-d.y, d.x)
	poly(ci, PackedVector2Array([b + d * h * 0.6, b - d * h * 0.6 + n * h * 0.75, b - d * h * 0.6 - n * h * 0.75]), col)


static func _profile(c: Vector2, s: float, f: Callable, x0 := -0.46, x1 := 0.46, n := 28) -> PackedVector2Array:
	var pts := PackedVector2Array()
	for i in n + 1:
		var x := lerpf(x0, x1, float(i) / n)
		pts.append(c + Vector2(x, f.call(x)) * s)
	return pts


static func _earth(ci: CanvasItem, top: PackedVector2Array, c: Vector2, s: float, col: Color, w: float) -> void:
	var body := top.duplicate()
	body.append(Vector2(top[top.size() - 1].x, c.y + 0.44 * s))
	body.append(Vector2(top[0].x, c.y + 0.44 * s))
	poly(ci, body, Color(col, col.a * 0.22))
	ci.draw_polyline(top, col, w, true)


# ------------------------------------------------------------------ icons

## The shaping tools (0 Carve .. 5 Lantern, 6 Stairs, 7 Flatten). c = centre, s = icon size.
static func draw_tool_icon(ci: CanvasItem, tool: int, c: Vector2, s: float, col: Color) -> void:
	var w := maxf(1.6, s * 0.065)
	if tool == 5:  # Guide lantern
		draw_lantern(ci, c + Vector2(0, -0.02) * s, s * 0.62, 1.0, col)
		return
	match tool:
		0:  # Carve: a scoop taken out of the ground, arrow down into it
			var top := _profile(c, s, func(x: float) -> float:
				var t := clampf(absf(x) / 0.26, 0.0, 1.0)
				return 0.08 + (0.24 * (1.0 - t * t) if absf(x) < 0.26 else 0.0))
			_earth(ci, top, c, s, col, w)
			arrow(ci, c + Vector2(0, -0.44) * s, c + Vector2(0, -0.04) * s, col, w, s * 0.13)
		1:  # Raise: a mound pushed up, arrow rising out of it
			var top := _profile(c, s, func(x: float) -> float:
				return 0.2 - 0.3 * exp(-x * x / 0.035))
			_earth(ci, top, c, s, col, w)
			arrow(ci, c + Vector2(0, -0.16) * s, c + Vector2(0, -0.48) * s, col, w, s * 0.13)
		2:  # Bridge: an arch between two cliffs
			var lc := PackedVector2Array([c + Vector2(-0.48, -0.02) * s, c + Vector2(-0.24, -0.02) * s, c + Vector2(-0.2, 0.44) * s, c + Vector2(-0.48, 0.44) * s])
			var rc := PackedVector2Array([c + Vector2(0.24, -0.02) * s, c + Vector2(0.48, -0.02) * s, c + Vector2(0.48, 0.44) * s, c + Vector2(0.2, 0.44) * s])
			poly(ci, lc, Color(col, col.a * 0.22))
			poly(ci, rc, Color(col, col.a * 0.22))
			ci.draw_polyline(PackedVector2Array([c + Vector2(-0.48, -0.02) * s, c + Vector2(-0.24, -0.02) * s, c + Vector2(-0.2, 0.44) * s]), col, w, true)
			ci.draw_polyline(PackedVector2Array([c + Vector2(0.48, -0.02) * s, c + Vector2(0.24, -0.02) * s, c + Vector2(0.2, 0.44) * s]), col, w, true)
			ci.draw_line(c + Vector2(-0.3, -0.1) * s, c + Vector2(0.3, -0.1) * s, col, w * 1.3, true)
			ci.draw_polyline(ellipse(c + Vector2(0, 0.26) * s, 0.24 * s, 0.3 * s, 24, PI, TAU), col, w, true)
			for x in [-0.12, 0.0, 0.12]:
				var yy := 0.26 - 0.3 * sqrt(maxf(0.0, 1.0 - pow(x / 0.24, 2)))
				ci.draw_line(c + Vector2(x, -0.1) * s, c + Vector2(x, yy) * s, Color(col, col.a * 0.6), w * 0.6, true)
		3:  # Smooth: a rough line becomes a gentle wave
			var rough := PackedVector2Array()
			for i in 11:
				var x := lerpf(-0.44, 0.44, i / 10.0)
				rough.append(c + Vector2(x, -0.2 + (0.09 if i % 2 == 0 else -0.06)) * s)
			ci.draw_polyline(rough, Color(col, col.a * 0.4), w * 0.8, true)
			var wave := _profile(c, s, func(x: float) -> float: return 0.12 + sin(x * 7.5) * 0.08)
			_earth(ci, wave, c, s, col, w)
			var mid := c + Vector2(0.0, -0.05) * s
			ci.draw_line(mid + Vector2(-0.06, 0.0) * s, mid + Vector2(0.06, 0.0) * s, Color(col, col.a * 0.6), w * 0.7, true)
		4:  # Tunnel: an arch bored through a rock mass
			var rock := ellipse(c + Vector2(0, 0.42) * s, 0.48 * s, 0.82 * s, 30, PI, TAU)
			poly(ci, rock, Color(col, col.a * 0.22))
			ci.draw_polyline(rock, col, w, true)
			ci.draw_line(c + Vector2(-0.48, 0.42) * s, c + Vector2(0.48, 0.42) * s, col, w, true)
			var hole := ellipse(c + Vector2(0, 0.42) * s, 0.19 * s, 0.32 * s, 20, PI, TAU)
			poly(ci, hole, Color(VOID, 0.92 * col.a), col, w)
			ci.draw_line(c + Vector2(-0.3, -0.12) * s, c + Vector2(-0.22, -0.2) * s, Color(col, col.a * 0.5), w * 0.6, true)
			ci.draw_line(c + Vector2(0.24, -0.02) * s, c + Vector2(0.33, -0.1) * s, Color(col, col.a * 0.5), w * 0.6, true)
		6:  # Stairs: a staircase profile climbing to the right, with an arrow up its line
			var st := PackedVector2Array([c + Vector2(-0.46, 0.42) * s, c + Vector2(-0.46, 0.26) * s])
			for k in 4:
				var x0 := -0.46 + k * 0.2
				var y1 := 0.26 - (k + 1) * 0.15
				st.append(c + Vector2(x0 + 0.2, 0.26 - k * 0.15) * s)
				st.append(c + Vector2(x0 + 0.2, y1) * s)
			st.append(c + Vector2(0.46, -0.34) * s)
			st.append(c + Vector2(0.46, 0.42) * s)
			poly(ci, st, Color(col, col.a * 0.22))
			var line := st.slice(1, st.size() - 1)
			ci.draw_polyline(line, col, w, true)
			ci.draw_line(c + Vector2(-0.46, 0.42) * s, c + Vector2(0.46, 0.42) * s, col, w, true)
			arrow(ci, c + Vector2(-0.42, -0.02) * s, c + Vector2(-0.02, -0.34) * s, Color(col, col.a * 0.8), w * 0.8, s * 0.1)
		7:  # Flatten: rough ground cut to a level shelf, with a spirit-level line above it
			var top := _profile(c, s, func(x: float) -> float:
				if absf(x) < 0.28:
					return 0.02
				return 0.02 + (0.16 if x < 0.0 else -0.18) * (absf(x) - 0.28) / 0.18)
			_earth(ci, top, c, s, col, w)
			var ghost := PackedVector2Array()
			for i in 9:
				var x := lerpf(-0.28, 0.28, i / 8.0)
				ghost.append(c + Vector2(x, -0.08 + (0.07 if i % 2 == 0 else -0.05)) * s)
			ci.draw_polyline(ghost, Color(col, col.a * 0.35), w * 0.7, true)
			var ly := -0.34
			ci.draw_line(c + Vector2(-0.34, ly) * s, c + Vector2(0.34, ly) * s, col, w, true)
			for x in [-0.34, 0.34]:
				ci.draw_line(c + Vector2(x, ly - 0.07) * s, c + Vector2(x, ly + 0.07) * s, col, w, true)
			ci.draw_arc(c + Vector2(0, ly) * s, 0.05 * s, 0, TAU, 16, col, w * 0.8, true)


## A lantern. light: 0 (out) .. 1 (bright).
static func draw_lantern(ci: CanvasItem, c: Vector2, s: float, light := 1.0, tint := WARM, alpha := 1.0) -> void:
	var w := maxf(1.2, s * 0.06)
	var frame := Color(0.80, 0.76, 0.68, alpha) if light > 0.05 else Color(0.5, 0.55, 0.65, alpha * 0.8)
	if light > 0.02:
		draw_glow(ci, c + Vector2(0, 0.06) * s, s * (0.5 + 0.5 * light), Color(tint, 0.55 * light * alpha))
	ci.draw_arc(c + Vector2(0, -0.36) * s, 0.09 * s, PI, TAU, 10, frame, w, true)
	poly(ci, PackedVector2Array([c + Vector2(-0.16, -0.24) * s, c + Vector2(0.16, -0.24) * s, c + Vector2(0.22, -0.16) * s, c + Vector2(-0.22, -0.16) * s]), frame)
	var body := PackedVector2Array([c + Vector2(-0.17, -0.16) * s, c + Vector2(0.17, -0.16) * s, c + Vector2(0.2, 0.26) * s, c + Vector2(-0.2, 0.26) * s])
	var core := tint.lerp(WARM_HOT, 0.5) if light > 0.05 else Color(0.16, 0.18, 0.24)
	poly(ci, body, Color(core, alpha * (0.25 + 0.75 * light) if light > 0.05 else alpha * 0.9), frame, w)
	if light > 0.05:
		poly(ci, ellipse(c + Vector2(0, 0.06) * s, 0.07 * s, 0.11 * s, 12), Color(1, 0.97, 0.88, alpha * light))
	poly(ci, PackedVector2Array([c + Vector2(-0.24, 0.26) * s, c + Vector2(0.24, 0.26) * s, c + Vector2(0.2, 0.34) * s, c + Vector2(-0.2, 0.34) * s]), frame)


## A cairn of stacked stones, with a flame when lit.
static func draw_cairn(ci: CanvasItem, c: Vector2, s: float, lit: bool, col := WARM, alpha := 1.0) -> void:
	var w := maxf(1.2, s * 0.055)
	var stone := Color(0.66, 0.70, 0.80, alpha) if lit else Color(0.5, 0.56, 0.68, alpha * 0.85)
	if lit:
		draw_glow(ci, c + Vector2(0, -0.28) * s, s * 0.7, Color(col, 0.5 * alpha))
	var stones := [[Vector2(0, 0.33), 0.4, 0.12], [Vector2(0.02, 0.13), 0.3, 0.1], [Vector2(-0.02, -0.04), 0.21, 0.08]]
	for st in stones:
		var e := ellipse(c + (st[0] as Vector2) * s, (st[1] as float) * s, (st[2] as float) * s, 22)
		if lit:
			poly(ci, e, Color(0.22, 0.24, 0.3, alpha), stone, w)
		else:
			poly(ci, e, Color(0.12, 0.14, 0.2, alpha * 0.6), stone, w)
	if lit:
		var f := PackedVector2Array()
		for i in 21:
			var t := float(i) / 20.0 * TAU
			var r := 0.11 * (1.0 - 0.75 * pow(maxf(0.0, -sin(t)), 2.0))
			f.append(c + Vector2(cos(t) * r * 0.85, -0.24 + sin(t) * r - pow(maxf(0.0, -sin(t)), 3.0) * 0.18) * s)
		poly(ci, f, Color(col.lerp(WARM_HOT, 0.4), alpha))
		poly(ci, ellipse(c + Vector2(0, -0.22) * s, 0.04 * s, 0.06 * s, 10), Color(1, 0.98, 0.9, alpha))


## A hooded pilgrim carrying a lantern on a staff.
static func draw_pilgrim(ci: CanvasItem, c: Vector2, s: float, col := Color(0.78, 0.8, 0.88), light := 1.0, facing := 1.0) -> void:
	var w := maxf(1.2, s * 0.05)
	var f := facing
	var cloak := PackedVector2Array([
		c + Vector2(-0.02 * f, -0.30) * s, c + Vector2(0.12 * f, -0.26) * s, c + Vector2(0.17 * f, -0.1) * s,
		c + Vector2(0.2 * f, 0.42) * s, c + Vector2(-0.2 * f, 0.42) * s, c + Vector2(-0.13 * f, -0.1) * s, c + Vector2(-0.1 * f, -0.26) * s])
	poly(ci, cloak, Color(col.r * 0.42, col.g * 0.44, col.b * 0.52, col.a), col, w)
	poly(ci, ellipse(c + Vector2(0.03 * f, -0.33) * s, 0.1 * s, 0.11 * s, 16), Color(col.r * 0.42, col.g * 0.44, col.b * 0.52, col.a), col, w)
	var staff_top := c + Vector2(0.32 * f, -0.36) * s
	ci.draw_line(c + Vector2(0.26 * f, 0.44) * s, staff_top, col, w, true)
	var lamp := staff_top + Vector2(0.06 * f, 0.12) * s
	if light > 0.02:
		draw_glow(ci, lamp, s * 0.36 * (0.6 + 0.4 * light), Color(WARM, 0.75 * light * col.a))
		poly(ci, ellipse(lamp, 0.05 * s, 0.065 * s, 10), Color(WARM_HOT, col.a * light))
	else:
		poly(ci, ellipse(lamp, 0.05 * s, 0.065 * s, 10), Color(0.2, 0.22, 0.28, col.a), col, w * 0.6)


## Echo: the mountain's will, drawn as ripples around a point.
static func draw_echo(ci: CanvasItem, c: Vector2, s: float, col: Color) -> void:
	var w := maxf(1.4, s * 0.07)
	poly(ci, ellipse(c, 0.09 * s, 0.09 * s, 14), col)
	for i in 3:
		var r := (0.2 + i * 0.13) * s
		var a := Color(col, col.a * (1.0 - i * 0.28))
		ci.draw_arc(c, r, -0.7, 0.7, 12, a, w, true)
		ci.draw_arc(c, r, PI - 0.7, PI + 0.7, 12, a, w, true)


## The Hush: layered, drifting fog bands.
static func draw_hush(ci: CanvasItem, rect: Rect2, col: Color, t := 0.0, bands := 3) -> void:
	for b in bands:
		var y0 := rect.position.y + rect.size.y * (0.18 + b * 0.27)
		var pts := PackedVector2Array()
		var n := 24
		for i in n + 1:
			var x := rect.position.x + rect.size.x * i / n
			pts.append(Vector2(x, y0 + sin(i * 0.8 + t * 1.3 + b * 1.7) * rect.size.y * 0.06))
		var body := pts.duplicate()
		body.append(Vector2(rect.end.x, rect.end.y))
		body.append(Vector2(rect.position.x, rect.end.y))
		poly(ci, body, Color(col, col.a * 0.22))
		ci.draw_polyline(pts, Color(col, col.a * (0.9 - b * 0.2)), maxf(1.2, rect.size.y * 0.04), true)


## A shade of the Hush: a dark wisp with pale eyes.
static func draw_shade(ci: CanvasItem, c: Vector2, s: float, col := Color(0.62, 0.7, 0.95)) -> void:
	var pts := PackedVector2Array()
	for i in 33:
		var t := float(i) / 32.0 * TAU
		var r := 0.28 + 0.06 * sin(t * 5.0) * maxf(0.0, sin(t))
		pts.append(c + Vector2(cos(t) * r * 0.85, sin(t) * r * 1.25 + (0.12 * sin(t * 3.0) if sin(t) > 0.0 else 0.0)) * s)
	draw_glow(ci, c, s * 0.7, Color(col, 0.25))
	poly(ci, pts, Color(0.05, 0.06, 0.1, 0.95), Color(col, 0.7), maxf(1.2, s * 0.045))
	for x in [-0.09, 0.09]:
		draw_glow(ci, c + Vector2(x, -0.07) * s, s * 0.12, Color(col, 0.9))
		poly(ci, ellipse(c + Vector2(x, -0.07) * s, 0.035 * s, 0.05 * s, 10), Color(0.9, 0.94, 1.0))


## A keycap with a label.
static func draw_keycap(ci: CanvasItem, r: Rect2, text: String, col := TEXT, accent := Color(0, 0, 0, 0), fsize := 0) -> void:
	var rad := int(minf(r.size.y * 0.24, 8.0))
	var base := StyleBoxFlat.new()
	base.bg_color = Color(0.05, 0.06, 0.09, 0.95)
	base.set_corner_radius_all(rad)
	base.corner_detail = 6
	base.anti_aliasing = true
	ci.draw_style_box(base, Rect2(r.position + Vector2(0, 2), r.size))
	var top := StyleBoxFlat.new()
	top.bg_color = Color(0.17, 0.19, 0.25, 0.98) if accent.a == 0.0 else Color(accent.r * 0.35, accent.g * 0.35, accent.b * 0.35, 0.98)
	top.set_corner_radius_all(rad)
	top.corner_detail = 6
	top.anti_aliasing = true
	top.border_color = Color(1, 1, 1, 0.16) if accent.a == 0.0 else Color(accent, 0.9)
	top.set_border_width_all(1)
	ci.draw_style_box(top, r)
	var fs := fsize if fsize > 0 else int(r.size.y * 0.52)
	var f := font(2)
	var tw := f.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
	var asc := f.get_ascent(fs)
	var desc := f.get_descent(fs)
	ci.draw_string(f, Vector2(r.get_center().x - tw * 0.5, r.get_center().y + (asc - desc) * 0.5 - 1.0), text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, col)


## Width a keycap needs for its label.
static func keycap_width(text: String, h: float) -> float:
	var fs := int(h * 0.52)
	return maxf(h, font(2).get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x + h * 0.6)


## A mouse with one button lit. which: "left", "right", "wheel" or "".
static func draw_mouse(ci: CanvasItem, c: Vector2, s: float, which: String, accent := WARM) -> void:
	var w := maxf(1.4, s * 0.035)
	var outline := Color(0.75, 0.8, 0.9, 0.9)
	var body := ellipse(c + Vector2(0, 0.05) * s, 0.3 * s, 0.44 * s, 40)
	poly(ci, body, Color(0.1, 0.12, 0.17, 0.95), outline, w)
	var split_y := c.y - 0.06 * s
	if which == "left" or which == "right":
		var sgn := -1.0 if which == "left" else 1.0
		var pts := PackedVector2Array()
		pts.append(Vector2(c.x, split_y))
		for i in 15:
			var a := lerpf(-PI * 0.5, -PI * 0.5 + sgn * PI * 0.5, i / 14.0)
			var p := c + Vector2(0, 0.05) * s + Vector2(cos(a) * 0.3, sin(a) * 0.44) * s
			if p.y <= split_y:
				pts.append(p)
		pts.append(Vector2(c.x + sgn * 0.3 * s * 0.98, split_y))
		poly(ci, pts, Color(accent, 0.85))
	ci.draw_line(Vector2(c.x - 0.29 * s, split_y), Vector2(c.x + 0.29 * s, split_y), outline, w, true)
	ci.draw_line(Vector2(c.x, c.y - 0.39 * s), Vector2(c.x, split_y), outline, w, true)
	var wheel := Rect2(c + Vector2(-0.045, -0.3) * s, Vector2(0.09, 0.16) * s)
	var wsb := StyleBoxFlat.new()
	wsb.bg_color = accent if which == "wheel" else Color(0.3, 0.34, 0.42)
	wsb.set_corner_radius_all(int(0.045 * s))
	wsb.anti_aliasing = true
	ci.draw_style_box(wsb, wheel)
