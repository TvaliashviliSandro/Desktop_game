class_name UiStatus
extends Control
## Top-left cluster: Echo arc gauge, lantern-bearers, beacons lit and the Hush depth gauge.

const W := 540.0
const H := 180.0
const MAX_LANTERNS := 10
const MAX_CAIRNS := 8
const HUSH_RANGE := 30.0  # metres of depth the gauge shows

var game: Node
var _t := 0.0
var _echo_s := -1.0
var _gap_s := 20.0
var _box: StyleBoxFlat


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	custom_minimum_size = Vector2(W, H)
	size = Vector2(W, H)
	_box = UiKit.panel_box(22)


func _process(delta: float) -> void:
	_t += delta
	if game == null:
		return
	var e: float = game.echo
	_echo_s = e if _echo_s < 0.0 else lerpf(_echo_s, e, minf(1.0, delta * 6.0))
	_gap_s = lerpf(_gap_s, gap(), minf(1.0, delta * 3.0))
	queue_redraw()


func gap() -> float:
	if game == null or game.pilgrims_alive() == 0:
		return 0.0
	return game.pilgrim_centroid().y - game.hush_level


func _draw() -> void:
	if game == null:
		return
	draw_style_box(_box, Rect2(Vector2.ZERO, Vector2(W, H)))
	_draw_echo(Vector2(88, 90), 58.0)
	draw_line(Vector2(164, 26), Vector2(164, H - 26), Color(1, 1, 1, 0.07), 1.0)
	_draw_lanterns(Vector2(190, 24))
	_draw_beacons(Vector2(190, 100))
	draw_line(Vector2(W - 88, 26), Vector2(W - 88, H - 26), Color(1, 1, 1, 0.07), 1.0)
	_draw_hush(Rect2(W - 58, 50, 18, 94))


func _caption(pos: Vector2, text: String, col := UiKit.TEXT_FAINT, fs := 12) -> float:
	var f := UiKit.font(1, 2)
	draw_string(f, pos, text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, col)
	return f.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x


func _draw_echo(c: Vector2, r: float) -> void:
	var frac := clampf(_echo_s / maxf(1.0, game.echo_max), 0.0, 1.0)
	var a0 := PI * 0.75
	var sweep := PI * 1.5
	var col := UiKit.COLD
	var low := _echo_s < 15.0
	if low:
		var pulse := 0.5 + 0.5 * sin(_t * 6.0)
		col = UiKit.WARM.lerp(UiKit.DANGER, pulse * 0.6)
	# track with tick marks
	draw_arc(c, r, a0, a0 + sweep, 64, Color(1, 1, 1, 0.10), 9.0, true)
	for i in 11:
		var a := a0 + sweep * i / 10.0
		var d := Vector2(cos(a), sin(a))
		draw_line(c + d * (r - 12.0), c + d * (r - (16.0 if i % 5 == 0 else 14.0)), Color(1, 1, 1, 0.18 if i % 5 == 0 else 0.09), 1.2, true)
	if frac > 0.002:
		var a1 := a0 + sweep * frac
		draw_arc(c, r, a0, a1, maxi(4, int(64 * frac)), Color(col, 0.22), 16.0, true)
		draw_arc(c, r, a0, a1, maxi(4, int(64 * frac)), col, 7.0, true)
		draw_arc(c, r, a0, a1, maxi(4, int(64 * frac)), Color(1, 1, 1, 0.35), 2.0, true)
		var tip := c + Vector2(cos(a1), sin(a1)) * r
		UiKit.draw_glow(self, tip, 22.0, Color(col, 0.9))
		draw_circle(tip, 4.0, Color(1, 1, 1, 0.95), true, -1.0, true)
	UiKit.draw_glow(self, c, r * 0.9, Color(col, 0.08 + 0.06 * frac))
	UiKit.draw_echo(self, c + Vector2(0, -24), 20.0, Color(col, 0.85))
	var f := UiKit.font(2)
	var txt := str(int(round(_echo_s)))
	var fs := 34
	var tw := f.get_string_size(txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
	draw_string(f, c + Vector2(-tw * 0.5, 16), txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, Color(0, 0, 0, 0.5))
	draw_string(f, c + Vector2(-tw * 0.5, 14), txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, UiKit.TEXT)
	var f2 := UiKit.font(1, 3)
	var cap := "ECHO"
	var cw := f2.get_string_size(cap, HORIZONTAL_ALIGNMENT_LEFT, -1, 12).x
	draw_string(f2, c + Vector2(-cw * 0.5, r * 0.84), cap, HORIZONTAL_ALIGNMENT_LEFT, -1, 12, Color(col, 0.9) if not low else col)


func _draw_lanterns(o: Vector2) -> void:
	var alive: Array = []
	for p in game.pilgrims:
		if p.is_alive():
			alive.append(p)
	var x := o.x + _caption(o + Vector2(0, 12), "LANTERNS") + 10.0
	var f := UiKit.font(2)
	draw_string(f, Vector2(x, o.y + 13), str(alive.size()), HORIZONTAL_ALIGNMENT_LEFT, -1, 15, UiKit.WARM_HOT)
	var stuck_n := 0
	for p in alive:
		if p.stuck:
			stuck_n += 1
	if stuck_n > 0:
		var pulse := 0.6 + 0.4 * sin(_t * 5.0)
		var msg := "%d LOST THE WAY" % stuck_n
		draw_string(UiKit.font(1, 2), Vector2(x + 26, o.y + 12), msg, HORIZONTAL_ALIGNMENT_LEFT, -1, 11, Color(UiKit.WARM, pulse))
	var step := 29.0
	var y := o.y + 48.0
	var i := 0
	for p in alive:
		if i >= MAX_LANTERNS:
			break
		var c := Vector2(o.x + 14 + i * step, y)
		var quiet: float = clampf(p.quiet, 0.0, 1.0)
		var tint := UiKit.WARM.lerp(UiKit.COLD_DIM, quiet)
		if p.stuck:
			var mark: String = p.marker.text if p.marker else "?"
			var danger := mark == "!"
			var pc := UiKit.DANGER if danger else UiKit.WARM
			var pulse := 0.5 + 0.5 * sin(_t * 6.0 + i)
			UiKit.draw_glow(self, c, 22.0 + 4.0 * pulse, Color(pc, 0.35 + 0.35 * pulse))
			draw_arc(c + Vector2(0, 1), 15.0, 0, TAU, 28, Color(pc, 0.5 + 0.4 * pulse), 1.8, true)
			var mw := f.get_string_size(mark, HORIZONTAL_ALIGNMENT_LEFT, -1, 13).x
			draw_string(f, c + Vector2(-mw * 0.5, -19), mark, HORIZONTAL_ALIGNMENT_LEFT, -1, 13, pc)
		UiKit.draw_lantern(self, c, 32.0, 1.0 - quiet * 0.85, tint, 1.0 - quiet * 0.35)
		i += 1
	if alive.size() > MAX_LANTERNS:
		draw_string(f, Vector2(o.x + 14 + i * step - 6, y + 6), "+%d" % (alive.size() - MAX_LANTERNS), HORIZONTAL_ALIGNMENT_LEFT, -1, 14, UiKit.TEXT_DIM)
		return
	# the ones who went quiet: dark, extinguished lanterns
	var lost: int = mini(game.pilgrims_lost, MAX_LANTERNS - i)
	for k in lost:
		UiKit.draw_lantern(self, Vector2(o.x + 14 + (i + k) * step, y), 28.0, 0.0, UiKit.COLD_DIM, 0.5)


func _draw_beacons(o: Vector2) -> void:
	var lit: int = game.beacons_lit
	var x := o.x + _caption(o + Vector2(0, 12), "BEACONS LIT") + 10.0
	draw_string(UiKit.font(2), Vector2(x, o.y + 13), str(lit), HORIZONTAL_ALIGNMENT_LEFT, -1, 15, UiKit.WARM_HOT)
	var y := o.y + 46.0
	var shown := mini(lit, MAX_CAIRNS)
	for i in shown:
		UiKit.draw_cairn(self, Vector2(o.x + 14 + i * 30.0, y), 32.0, true, UiKit.WARM)
	var nx := o.x + 14 + shown * 30.0
	if lit > MAX_CAIRNS:
		draw_string(UiKit.font(2), Vector2(nx - 6, y + 6), "+%d" % (lit - MAX_CAIRNS), HORIZONTAL_ALIGNMENT_LEFT, -1, 14, UiKit.TEXT_DIM)
		nx += 26.0
	var b = game.current_beacon
	if b and not b.is_lit:
		var kc: Color = Beacon.KIND_COLORS[b.kind]
		var pulse := 0.5 + 0.5 * sin(_t * 2.0)
		UiKit.draw_cairn(self, Vector2(nx, y), 32.0, false, kc, 0.55 + 0.35 * pulse)
		if b.kind != 0:
			draw_string(UiKit.font(1, 1), Vector2(nx + 22, y + 6), Beacon.KIND_NAMES[b.kind], HORIZONTAL_ALIGNMENT_LEFT, -1, 12, Color(kc, 0.85))


func _draw_hush(r: Rect2) -> void:
	var g := _gap_s
	var danger := clampf((14.0 - g) / 10.0, 0.0, 1.0)  # 0 safe .. 1 critical
	var col := UiKit.COLD.lerp(UiKit.WARM, clampf(danger * 1.6, 0.0, 1.0))
	if danger > 0.6:
		col = UiKit.WARM.lerp(UiKit.DANGER, (danger - 0.6) / 0.4 * (0.6 + 0.4 * sin(_t * 7.0)))
	var f := UiKit.font(1, 2)
	var cap := "HUSH"
	var cw := f.get_string_size(cap, HORIZONTAL_ALIGNMENT_LEFT, -1, 11).x
	draw_string(f, Vector2(r.get_center().x - cw * 0.5, r.position.y - 30), cap, HORIZONTAL_ALIGNMENT_LEFT, -1, 11, UiKit.TEXT_FAINT)
	var track := StyleBoxFlat.new()
	track.bg_color = Color(1, 1, 1, 0.06)
	track.set_corner_radius_all(9)
	track.anti_aliasing = true
	track.border_color = Color(1, 1, 1, 0.1)
	track.set_border_width_all(1)
	draw_style_box(track, r)
	# fog fills from the bottom: the closer it is to the group, the higher it reaches
	var fill := clampf(1.0 - g / HUSH_RANGE, 0.0, 1.0)
	var fh := r.size.y * fill
	if fh > 8.0:
		var top := r.end.y - fh
		var pts := PackedVector2Array()
		for i in 9:
			var x := lerpf(r.position.x + 2, r.end.x - 2, i / 8.0)
			pts.append(Vector2(x, top + sin(i * 1.1 + _t * 3.0) * 1.6))
		var body := pts.duplicate()
		body.append(Vector2(r.end.x - 2, r.end.y - 4))
		body.append(Vector2(r.end.x - 6, r.end.y - 1))
		body.append(Vector2(r.position.x + 6, r.end.y - 1))
		body.append(Vector2(r.position.x + 2, r.end.y - 4))
		UiKit.poly(self, body, Color(col, 0.55))
		draw_polyline(pts, Color(col.lightened(0.3), 0.95), 1.6, true)
		UiKit.draw_glow(self, Vector2(r.get_center().x, top), 16.0 + danger * 10.0, Color(col, 0.5))
	# the group sits at the top of the gauge
	UiKit.draw_pilgrim(self, Vector2(r.get_center().x, r.position.y - 8.0), 22.0, Color(0.85, 0.87, 0.95), 1.0)
	var txt := "%d m" % int(maxf(0.0, round(g)))
	var tw := UiKit.font(2).get_string_size(txt, HORIZONTAL_ALIGNMENT_LEFT, -1, 15).x
	draw_string(UiKit.font(2), Vector2(r.get_center().x - tw * 0.5, r.end.y + 22), txt, HORIZONTAL_ALIGNMENT_LEFT, -1, 15, col if danger > 0.05 else UiKit.TEXT)
	# depth ticks on the left
	for i in 4:
		var yy := r.position.y + r.size.y * (i + 1) / 4.0
		draw_line(Vector2(r.position.x - 7, yy), Vector2(r.position.x - 3, yy), Color(1, 1, 1, 0.2), 1.0, true)
