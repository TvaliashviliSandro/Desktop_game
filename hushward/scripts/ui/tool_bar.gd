class_name UiToolBar
extends Control
## Bottom tool bar: one rounded tile per tool (8) with drawn icons, key numbers and names; the selected
## tool lifts and glows in its own colour. A brush ring on the right shows the brush size.

const TILE := Vector2(92, 104)
const GAP := 8.0
const BRUSH_W := 124.0
const PAD := 14.0
const R_MIN := 1.5
const R_MAX := 6.0

var game: Node
var _lift := [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
var _ring_r := 20.0
var _t := 0.0
var _flash := 0.0
var _last_tool := -1
var _box: StyleBoxFlat


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_STOP  # tiles and the brush are tappable (phones have no 1-8 keys)
	var w := total_width()
	custom_minimum_size = Vector2(w, TILE.y + PAD * 2 + 36)
	size = custom_minimum_size
	_box = UiKit.panel_box(24)


## Only the bar itself takes clicks; the hint pill above it lets them through to the world.
func _has_point(p: Vector2) -> bool:
	return Rect2(0, 36.0, total_width(), TILE.y + PAD * 2).has_point(p)


## Tap a tile to pick that tool; tap the left/right half of the brush ring for a smaller/larger brush.
func _gui_input(event: InputEvent) -> void:
	if not (event is InputEventMouseButton) or not event.pressed or (event as InputEventMouseButton).button_index != MOUSE_BUTTON_LEFT:
		return
	if game == null or game.spirit == null:
		return
	var p: Vector2 = (event as InputEventMouseButton).position
	var n := Spirit.TOOL_NAMES.size()
	var i := int((p.x - PAD) / (TILE.x + GAP))
	if p.x >= PAD and i < n and p.x - PAD - i * (TILE.x + GAP) <= TILE.x:
		game.spirit.tool = i
		game.spirit.nav_mode = false  # picking a tool means: shape the land
	else:
		var bx := PAD + n * (TILE.x + GAP) + 18.0
		if p.x >= bx:
			var left := p.x < bx + BRUSH_W * 0.5
			game.spirit.radius = clampf(game.spirit.radius + (-0.5 if left else 0.5), R_MIN, R_MAX)
	accept_event()


func total_width() -> float:
	return bar_width()


static func bar_width() -> float:
	var n := Spirit.TOOL_NAMES.size()
	return PAD * 2 + TILE.x * n + GAP * (n - 1) + 18 + BRUSH_W


func _process(delta: float) -> void:
	_t += delta
	if game == null or game.spirit == null:
		return
	var tool: int = game.spirit.tool
	if tool != _last_tool:
		_flash = 1.0
		_last_tool = tool
	_flash = maxf(0.0, _flash - delta * 2.5)
	for i in Spirit.TOOL_NAMES.size():
		_lift[i] = lerpf(_lift[i], 1.0 if i == tool and not game.spirit.nav_mode else 0.0, minf(1.0, delta * 12.0))
	var rr: float = lerpf(9.0, 34.0, clampf((game.spirit.radius - R_MIN) / (R_MAX - R_MIN), 0.0, 1.0))
	_ring_r = lerpf(_ring_r, rr, minf(1.0, delta * 12.0))
	queue_redraw()


func _draw() -> void:
	if game == null or game.spirit == null:
		return
	var top := 36.0
	var bar := Rect2(0, top, total_width(), TILE.y + PAD * 2)
	draw_style_box(_box, bar)
	var tool: int = game.spirit.tool
	var x := PAD
	for i in Spirit.TOOL_NAMES.size():
		_draw_tile(i, Rect2(x, top + PAD - _lift[i] * 10.0, TILE.x, TILE.y), i == tool and not game.spirit.nav_mode)
		x += TILE.x + GAP
	x += 8.0
	draw_line(Vector2(x, top + 22), Vector2(x, bar.end.y - 22), Color(1, 1, 1, 0.08), 1.0)
	_draw_brush(Rect2(x + 10, top + PAD, BRUSH_W, TILE.y), tool)
	if not game.spirit.nav_mode:
		_draw_cost_pill(tool, PAD + tool * (TILE.x + GAP) + TILE.x * 0.5, top + PAD - _lift[tool] * 10.0 - 12.0)


func _draw_tile(i: int, r: Rect2, sel: bool) -> void:
	var tc: Color = Spirit.TOOL_COLORS[i]
	var k: float = _lift[i]
	var sb := StyleBoxFlat.new()
	sb.set_corner_radius_all(16)
	sb.corner_detail = 8
	sb.anti_aliasing = true
	sb.bg_color = Color(1, 1, 1, 0.035).lerp(Color(tc.r * 0.3, tc.g * 0.3, tc.b * 0.32, 0.85), k)
	sb.border_color = Color(1, 1, 1, 0.07).lerp(Color(tc, 0.95), k)
	sb.set_border_width_all(1 if k < 0.5 else 2)
	if k > 0.05:
		sb.shadow_color = Color(tc, 0.35 * k + 0.3 * _flash * k)
		sb.shadow_size = int(14 * k)
	draw_style_box(sb, r)
	var ic := Color(UiKit.TEXT_DIM, 0.85).lerp(tc.lightened(0.15), k)
	if k > 0.05:
		UiKit.draw_glow(self, r.position + Vector2(r.size.x * 0.5, 47), 48.0, Color(tc, 0.18 * k))
	var out_of_echo: bool = game.echo < Spirit.TOOL_COST[i] * 0.5
	if out_of_echo:
		ic = Color(ic, ic.a * 0.45)
	UiKit.draw_tool_icon(self, i, r.position + Vector2(r.size.x * 0.5, 47), 54.0, ic)
	if not UiRoot.is_touch():
		UiKit.draw_keycap(self, Rect2(r.position + Vector2(8, 8), Vector2(22, 22)), UiKit.TOOL_KEYS[i], UiKit.TEXT if not sel else Color.WHITE, tc if sel else Color(0, 0, 0, 0), 13)
	var name: String = Spirit.TOOL_NAMES[i].to_upper()
	var f := UiKit.font(2 if sel else 1, 2)
	var fs := 13
	var tw := f.get_string_size(name, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
	draw_string(f, Vector2(r.get_center().x - tw * 0.5, r.end.y - 12), name, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, UiKit.TEXT_FAINT.lerp(Color.WHITE, k))


func _draw_brush(r: Rect2, tool: int) -> void:
	var f := UiKit.font(1, 2)
	var cap := "BRUSH"
	var cw := f.get_string_size(cap, HORIZONTAL_ALIGNMENT_LEFT, -1, 11).x
	draw_string(f, Vector2(r.get_center().x - cw * 0.5, r.position.y + 12), cap, HORIZONTAL_ALIGNMENT_LEFT, -1, 11, UiKit.TEXT_FAINT)
	var c := Vector2(r.get_center().x, r.position.y + 50)
	var tc: Color = Spirit.TOOL_COLORS[tool]
	var fixed: bool = tool == Spirit.Tool.BRIDGE or tool == Spirit.Tool.TUNNEL or Spirit.TOOL_NAMES[tool] == "Stairs"
	for rr in [9.0, 34.0]:
		draw_arc(c, rr, 0, TAU, 40, Color(1, 1, 1, 0.06), 1.0, true)
	if fixed:
		for k in 12:
			var a := TAU * k / 12.0 + _t * 0.4
			draw_arc(c, 16.0, a, a + TAU / 24.0, 4, Color(tc, 0.6), 2.0, true)
		draw_circle(c, 2.5, Color(tc, 0.7), true, -1.0, true)
	else:
		UiKit.draw_glow(self, c, _ring_r + 12.0, Color(tc, 0.16))
		draw_arc(c, _ring_r, 0, TAU, 48, tc, 2.4, true)
		draw_circle(c, 2.5, Color(tc, 0.9), true, -1.0, true)
	# keycaps [ ] and the size
	var ky := r.end.y - 22.0
	var touch := UiRoot.is_touch()
	UiKit.draw_keycap(self, Rect2(r.position.x + 6, ky, 20, 20), "−" if touch else "[", UiKit.TEXT, Color(0, 0, 0, 0), 12)
	UiKit.draw_keycap(self, Rect2(r.end.x - 26, ky, 20, 20), "+" if touch else "]", UiKit.TEXT, Color(0, 0, 0, 0), 12)
	var txt := "—" if fixed else "%.1f m" % game.spirit.radius
	var f2 := UiKit.font(2)
	var tw := f2.get_string_size(txt, HORIZONTAL_ALIGNMENT_LEFT, -1, 14).x
	draw_string(f2, Vector2(r.get_center().x - tw * 0.5, ky + 15), txt, HORIZONTAL_ALIGNMENT_LEFT, -1, 14, UiKit.TEXT)


func _draw_cost_pill(tool: int, cx: float, bottom: float) -> void:
	var cost: float = Spirit.TOOL_COST[tool] if tool < Spirit.TOOL_COST.size() else 1.0
	var tname: String = Spirit.TOOL_NAMES[tool]
	var txt := ""
	if tname == "Stairs":
		txt = "Drag bottom to top  ·  %.1f Echo / m" % cost
	elif tname == "Flatten":
		txt = "Hold  ·  levels to where you clicked"
	elif tool == Spirit.Tool.BRIDGE or tool == Spirit.Tool.TUNNEL:
		txt = "Drag end to end  ·  %.1f Echo / m" % cost
	elif tool == Spirit.Tool.LANTERN:
		txt = ("Tap to place  ·  %.0f Echo  ·  tap one to remove" if UiRoot.is_touch() else "Click to place  ·  %.0f Echo  ·  click one to remove") % cost
	else:
		var r: float = game.spirit.radius
		txt = "Hold  ·  pay only for ground that moves"
	var tc: Color = Spirit.TOOL_COLORS[tool]
	var broke: bool = game.echo < 1.0
	if broke:
		txt = "Out of Echo  ·  it returns slowly"
		tc = UiKit.DANGER
	var f := UiKit.font(1, 1)
	var fs := 13
	var tw := f.get_string_size(txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
	var pr := Rect2(cx - tw * 0.5 - 14, bottom - 26, tw + 28, 26)
	pr.position.x = clampf(pr.position.x, 0.0, total_width() - pr.size.x)
	var sb := UiKit.panel_box(13, Color(0.02, 0.03, 0.05, 0.82), Color(tc, 0.55), 0.0, false)
	draw_style_box(sb, pr)
	draw_string(f, Vector2(pr.position.x + 14, pr.position.y + 18), txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, tc.lightened(0.25))
