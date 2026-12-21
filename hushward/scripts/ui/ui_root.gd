class_name UiRoot
extends Control
## Full-screen root that lays the interface out in a 1920x1080-ish design space and scales it to
## the real window, so the HUD keeps its proportions at 720p, 1080p, 1440p and 4K.

const DESIGN_H := 1080.0
const MIN_DESIGN_W := 1280.0

var ui_scale := 1.0
## Phones (extras/phone_mode.gd): everything a bit larger, so fingers can hit it and text stays readable.
static var boost := 1.0
static var all: Array[UiRoot] = []


## True on phones and tablets (and with --mobile): hide keyboard hints, use finger wording.
static func is_touch() -> bool:
	return OS.has_feature("mobile") or OS.get_cmdline_user_args().has("--mobile")


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	set_anchors_preset(Control.PRESET_TOP_LEFT)
	get_viewport().size_changed.connect(_fit)
	all.append(self)
	tree_exiting.connect(func() -> void: all.erase(self))
	_fit()


func _fit() -> void:
	var vs := get_viewport().get_visible_rect().size
	if vs.y <= 0.0:
		return
	var s := vs.y / DESIGN_H
	if s < 1.0:
		s = pow(s, 0.62)  # small windows: shrink gently so text stays readable
	s *= boost
	s = minf(s, vs.x / MIN_DESIGN_W)
	ui_scale = maxf(s, 0.4)
	scale = Vector2(ui_scale, ui_scale)
	position = Vector2.ZERO
	size = vs / ui_scale
