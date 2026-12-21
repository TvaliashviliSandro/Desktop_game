class_name UiArt
extends Control
## A small, gently animated illustration drawn in code. `kind` picks the picture.

var kind := ""
var accent := UiKit.WARM
var keys: PackedStringArray = []   # for "keys": the keycaps to draw in a row
var _t := 0.0


static func make(k: String, sz: Vector2, col := UiKit.WARM) -> UiArt:
	var a := UiArt.new()
	a.kind = k
	a.accent = col
	a.custom_minimum_size = sz
	a.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return a


static func keycaps(k: PackedStringArray, h := 30.0) -> UiArt:
	var a := UiArt.new()
	a.kind = "keys"
	a.keys = k
	var w := 0.0
	for s in k:
		w += UiKit.keycap_width(s, h) + 6.0
	a.custom_minimum_size = Vector2(w - 6.0, h + 3.0)
	a.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return a


func _process(delta: float) -> void:
	if kind in ["walk", "hush", "echo", "tools", "shade", "tip_shade", "tip_lit", "tip_stuck", "tip_refuse", "tip_echo", "lantern_out"]:
		_t += delta
		queue_redraw()


func _draw() -> void:
	var r := Rect2(Vector2.ZERO, size)
	var c := size * 0.5
	match kind:
		"walk": _walk(r)
		"hush": _hush(r)
		"tools": _tools(r)
		"echo": _echo(r)
		"keys":
			var x := 0.0
			var h := size.y - 3.0
			for s in keys:
				var w := UiKit.keycap_width(s, h)
				UiKit.draw_keycap(self, Rect2(x, 0, w, h), s)
				x += w + 6.0
		"mouse_left": UiKit.draw_mouse(self, c, size.y, "left", accent)
		"mouse_right": UiKit.draw_mouse(self, c, size.y, "right", UiKit.COLD)
		"mouse_wheel": UiKit.draw_mouse(self, c, size.y, "wheel", UiKit.COLD)
		"mouse_middle": UiKit.draw_mouse(self, c, size.y, "wheel", UiKit.COLD_DIM)
		"lantern": UiKit.draw_lantern(self, c, size.y, 1.0)
		"lantern_out":
			UiKit.draw_lantern(self, c, size.y * 0.9, 0.0, UiKit.COLD_DIM, 0.9)
			for i in 3:
				var ph := fmod(_t * 0.35 + i / 3.0, 1.0)
				var p := c + Vector2(sin(ph * 6.0 + i) * size.x * 0.08, -size.y * (0.42 + ph * 0.5))
				UiKit.draw_glow(self, p, size.y * 0.12 * (1.0 - ph), Color(0.7, 0.75, 0.9, 0.5 * (1.0 - ph)))
		"cairn": UiKit.draw_cairn(self, c, size.y, true, accent)
		"cairn_dim": UiKit.draw_cairn(self, c, size.y, false, accent)
		"climb":
			var w := maxf(1.6, size.y * 0.06)
			var pts := PackedVector2Array([Vector2(size.x * 0.1, size.y * 0.85), Vector2(size.x * 0.4, size.y * 0.55), Vector2(size.x * 0.55, size.y * 0.65), Vector2(size.x * 0.88, size.y * 0.2)])
			var body := pts.duplicate()
			body.append(Vector2(size.x * 0.88, size.y * 0.9))
			body.append(Vector2(size.x * 0.1, size.y * 0.9))
			UiKit.poly(self, body, Color(accent, 0.2))
			draw_polyline(pts, accent, w, true)
			UiKit.arrow(self, Vector2(size.x * 0.74, size.y * 0.62), Vector2(size.x * 0.74, size.y * 0.12), Color(accent, 0.9), w * 0.8, size.y * 0.12)
		"pilgrim": UiKit.draw_pilgrim(self, c, size.y, Color(0.85, 0.87, 0.95), 1.0)
		"pilgrim_out": UiKit.draw_pilgrim(self, c, size.y, Color(0.55, 0.6, 0.72, 0.8), 0.0)
		"echo_icon": UiKit.draw_echo(self, c, size.y, accent)
		"shade", "tip_shade":
			UiKit.draw_shade(self, c + Vector2(0, sin(_t * 2.0) * size.y * 0.04), size.y * 0.9)
		"tip_lit":
			UiKit.draw_cairn(self, c + Vector2(0, size.y * 0.08), size.y * 0.85, true, UiKit.WARM)
		"tip_stuck", "tip_refuse":
			var mc := UiKit.WARM if kind == "tip_stuck" else UiKit.DANGER
			var pulse := 0.5 + 0.5 * sin(_t * 4.0)
			UiKit.draw_glow(self, c, size.y * 0.55, Color(mc, 0.2 + 0.2 * pulse))
			UiKit.draw_pilgrim(self, c + Vector2(-size.x * 0.06, size.y * 0.12), size.y * 0.7, Color(0.85, 0.87, 0.95), 1.0)
			var f := UiKit.font(2)
			var m := "?" if kind == "tip_stuck" else "!"
			var fs := int(size.y * 0.36)
			draw_string(f, c + Vector2(size.x * 0.16, -size.y * 0.12), m, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, mc)
		"tip_echo":
			var pulse := 0.5 + 0.5 * sin(_t * 3.0)
			draw_arc(c, size.y * 0.38, PI * 0.75, PI * 2.25, 40, Color(1, 1, 1, 0.1), size.y * 0.07, true)
			draw_arc(c, size.y * 0.38, PI * 0.75, PI * 0.95, 8, Color(UiKit.DANGER, 0.6 + 0.4 * pulse), size.y * 0.07, true)
			UiKit.draw_echo(self, c, size.y * 0.42, Color(UiKit.COLD, 0.9))
		"tip":
			UiKit.draw_glow(self, c, size.y * 0.5, Color(UiKit.COLD, 0.25))
			UiKit.draw_lantern(self, c, size.y * 0.8, 1.0)
		_:
			if kind.begins_with("tool"):
				var i := int(kind.substr(4))
				UiKit.draw_tool_icon(self, i, c, minf(size.x, size.y), Spirit.TOOL_COLORS[i])


func _ground(pts: PackedVector2Array, col: Color, bottom: float) -> void:
	var body := pts.duplicate()
	body.append(Vector2(pts[pts.size() - 1].x, bottom))
	body.append(Vector2(pts[0].x, bottom))
	UiKit.poly(self, body, Color(0.12, 0.15, 0.22, 0.9))
	draw_polyline(pts, col, 2.0, true)


func _backdrop(r: Rect2) -> void:
	# faint ridgelines far away
	var far := PackedVector2Array()
	for i in 25:
		var x := r.size.x * i / 24.0
		far.append(Vector2(x, r.size.y * (0.38 + 0.12 * sin(i * 0.9) + 0.06 * sin(i * 2.3))))
	var fb := far.duplicate()
	fb.append(Vector2(r.size.x, r.size.y))
	fb.append(Vector2(0, r.size.y))
	UiKit.poly(self, fb, Color(0.16, 0.2, 0.3, 0.35))


func _walk(r: Rect2) -> void:
	var w := r.size.x
	var h := r.size.y
	_backdrop(r)
	var slope := func(x: float) -> float: return h * (0.86 - 0.5 * smoothstep(0.0, 1.0, x / w)) + sin(x * 0.05) * 3.0
	var pts := PackedVector2Array()
	for i in 41:
		var x := w * i / 40.0
		pts.append(Vector2(x, slope.call(x)))
	_ground(pts, Color(UiKit.COLD_DIM, 0.8), h)
	# the path: a dotted line up toward the beacon
	for i in 12:
		var x := lerpf(w * 0.1, w * 0.8, i / 11.0)
		draw_circle(Vector2(x, slope.call(x) - 3.0), 1.6, Color(UiKit.WARM, 0.55), true, -1.0, true)
	var cx := w * 0.86
	UiKit.draw_cairn(self, Vector2(cx, slope.call(cx) - h * 0.15), h * 0.34, true, UiKit.WARM)
	for i in 3:
		var x := fmod(w * (0.12 + i * 0.16) + _t * 14.0, w * 0.62) + w * 0.06
		var bob := absf(sin(_t * 5.0 + i * 1.3)) * 2.0
		UiKit.draw_pilgrim(self, Vector2(x, slope.call(x) - h * 0.13 - bob), h * 0.28, Color(0.85, 0.87, 0.95), 1.0)


func _hush(r: Rect2) -> void:
	var w := r.size.x
	var h := r.size.y
	_backdrop(r)
	var pts := PackedVector2Array([Vector2(0, h * 0.95), Vector2(w * 0.18, h * 0.62), Vector2(w * 0.42, h * 0.46), Vector2(w * 0.62, h * 0.4), Vector2(w * 0.8, h * 0.5), Vector2(w, h * 0.72)])
	_ground(pts, Color(UiKit.COLD_DIM, 0.8), h)
	UiKit.draw_pilgrim(self, Vector2(w * 0.5, h * 0.3), h * 0.28, Color(0.85, 0.87, 0.95), 1.0)
	UiKit.draw_pilgrim(self, Vector2(w * 0.62, h * 0.27), h * 0.26, Color(0.85, 0.87, 0.95), 1.0, -1.0)
	var level := h * (0.78 - 0.08 * (0.5 + 0.5 * sin(_t * 0.8)))
	UiKit.draw_hush(self, Rect2(0, level, w, h - level), Color(0.55, 0.66, 0.92, 0.9), _t)
	for x in [0.16, 0.86]:
		var y0 := h * 0.95
		UiKit.arrow(self, Vector2(w * x, y0), Vector2(w * x, level - h * 0.06), Color(UiKit.DANGER, 0.85), 2.2, 9.0)
	# keep-above line
	var gy := h * 0.52
	var x0 := w * 0.3
	while x0 < w * 0.78:
		draw_line(Vector2(x0, gy), Vector2(x0 + 6, gy), Color(UiKit.WARM, 0.5), 1.4, true)
		x0 += 11.0


func _tools(r: Rect2) -> void:
	var n: int = Spirit.TOOL_NAMES.size()
	var cell := r.size.x / n
	var s := minf(cell * 0.56, r.size.y * 0.44)
	for i in n:
		var cx := cell * (i + 0.5)
		var tc: Color = Spirit.TOOL_COLORS[i]
		var lift := maxf(0.0, sin(_t * 1.6 - i * 0.7)) * 4.0
		var tw := minf(cell * 0.8, r.size.y * 0.62)
		var tile := Rect2(cx - tw * 0.5, r.size.y * 0.08 - lift, tw, r.size.y * 0.62)
		var sb := UiKit.panel_box(12, Color(tc.r * 0.15, tc.g * 0.15, tc.b * 0.18, 0.7), Color(tc, 0.45), 0.0, false)
		draw_style_box(sb, tile)
		UiKit.draw_tool_icon(self, i, Vector2(cx, tile.get_center().y), s, tc)
		var kh := r.size.y * 0.18
		UiKit.draw_keycap(self, Rect2(cx - kh * 0.5, r.size.y * 0.76, kh, kh), str(i + 1), Color.WHITE, tc)


func _echo(r: Rect2) -> void:
	var w := r.size.x
	var h := r.size.y
	var c := Vector2(w * 0.5, h * 0.52)
	var rad := h * 0.34
	var frac := 0.45 + 0.3 * sin(_t * 0.9)
	draw_arc(c, rad, PI * 0.75, PI * 2.25, 48, Color(1, 1, 1, 0.08), 7.0, true)
	draw_arc(c, rad, PI * 0.75, PI * 0.75 + PI * 1.5 * frac, 48, UiKit.COLD, 6.0, true)
	UiKit.draw_glow(self, c + Vector2(cos(PI * 0.75 + PI * 1.5 * frac), sin(PI * 0.75 + PI * 1.5 * frac)) * rad, 16.0, Color(UiKit.COLD, 0.9))
	UiKit.draw_echo(self, c, h * 0.3, UiKit.COLD)
	# spend: shaping takes Echo away
	var lx := w * 0.14
	UiKit.draw_tool_icon(self, 0, Vector2(lx, h * 0.45), h * 0.32, Spirit.TOOL_COLORS[0])
	var f := UiKit.font(2)
	draw_string(f, Vector2(lx - 9, h * 0.86), "−", HORIZONTAL_ALIGNMENT_LEFT, -1, int(h * 0.2), UiKit.DANGER.lightened(0.2))
	UiKit.arrow(self, Vector2(c.x - rad - 8, c.y - 2), Vector2(lx + h * 0.2, h * 0.45), Color(Spirit.TOOL_COLORS[0], 0.6), 1.6, 7.0)
	# earn: lit beacons give it back
	var rx := w * 0.86
	UiKit.draw_cairn(self, Vector2(rx, h * 0.45), h * 0.34, true, UiKit.WARM)
	draw_string(f, Vector2(rx - 9, h * 0.86), "+", HORIZONTAL_ALIGNMENT_LEFT, -1, int(h * 0.2), Color(0.6, 1.0, 0.7))
	UiKit.arrow(self, Vector2(rx - h * 0.2, h * 0.45), Vector2(c.x + rad + 8, c.y - 2), Color(UiKit.WARM, 0.6), 1.6, 7.0)
