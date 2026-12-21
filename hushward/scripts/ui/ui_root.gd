class_name UiRoot
extends Control
## Full-screen root that lays the interface out in a 1920x1080-ish design space and scales it to
## the real window, so the HUD keeps its proportions at 720p, 1080p, 1440p and 4K.

const DESIGN_H := 1080.0
const MIN_DESIGN_W := 1280.0

var ui_scale := 1.0


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	set_anchors_preset(Control.PRESET_TOP_LEFT)
	get_viewport().size_changed.connect(_fit)
	_fit()


func _fit() -> void:
	var vs := get_viewport().get_visible_rect().size
	if vs.y <= 0.0:
		return
	var s := vs.y / DESIGN_H
	if s < 1.0:
		s = pow(s, 0.62)  # small windows: shrink gently so text stays readable
	s = minf(s, vs.x / MIN_DESIGN_W)
	ui_scale = maxf(s, 0.4)
	scale = Vector2(ui_scale, ui_scale)
	position = Vector2.ZERO
	size = vs / ui_scale
