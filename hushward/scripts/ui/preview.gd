extends SceneTree
## UI preview harness (development only): shows the HUD/pause menu over a painted backdrop with
## a fake game state, then saves a screenshot. Much faster than booting the voxel world.
##   godot --path . --resolution 1920x1080 -s res://scripts/ui/preview.gd -- --pv=play --pvshot=out.png
## --pv: title | play | pause | over   (pause also takes --pause-tab=N)

class FakeMarker:
	var text := "?"


class FakePilgrim:
	var display_name := "Ilse"
	var stuck := false
	var quiet := 0.0
	var fear := 0.0
	var stamina := 80.0
	var stamina_max := 100.0
	var marker := FakeMarker.new()
	var global_position := Vector3.ZERO
	func is_alive() -> bool:
		return true


class FakeBeacon:
	var global_position := Vector3(40, 8, -60)
	var kind := 0
	var is_lit := false


class FakeSpirit:
	var tool := 2
	var radius := 3.5
	var camera: Camera3D
	var sensitivity := 1.0


class FakeGame extends Node:
	var echo := 132.0
	var echo_max := 200.0
	var pilgrims: Array = []
	var beacons_lit := 2
	var hush_level := -9.0
	var current_beacon := FakeBeacon.new()
	var spirit := FakeSpirit.new()
	var max_climb := 41.0
	var pilgrims_lost := 1
	var best := {"beacons": 3, "climb": 63.0}
	var started := true
	var game_over := false
	var _frame := 0
	var env := Environment.new()
	var sun := DirectionalLight3D.new()
	func pilgrims_alive() -> int:
		return pilgrims.size()
	func pilgrim_centroid() -> Vector3:
		return Vector3(0, 0, 0)


var _frames := 0
var _mode := "play"
var _shot := ""
var _game: FakeGame
var _hud: Hud
var _pm: PauseMenu


func _initialize() -> void:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--pv="):
			_mode = a.get_slice("=", 1)
		if a.begins_with("--pvshot="):
			_shot = a.get_slice("=", 1)
	_backdrop()
	var n3 := Node3D.new()
	root.add_child(n3)
	var cam := Camera3D.new()
	n3.add_child(cam)
	cam.transform = Transform3D(Basis(), Vector3(0, 12, 20)).looking_at(Vector3(0, 0, 0))
	cam.current = true
	_game = FakeGame.new()
	_game.spirit.camera = cam
	var names := ["Ilse", "Bran", "Oda", "Tamsin", "Wil"]
	for i in names.size():
		var p := FakePilgrim.new()
		p.display_name = names[i]
		p.global_position = Vector3(i * 1.5 - 3, 0, 0)
		p.quiet = [0.0, 0.0, 0.25, 0.6, 0.0][i]
		p.stuck = i == 2 or i == 4
		p.marker.text = "!" if i == 4 else "?"
		_game.pilgrims.append(p)
	_game.pilgrims[4].global_position = Vector3(-80, 0, 30)  # off-screen, stuck
	_game.current_beacon.global_position = Vector3(90, 8, -40)
	if _mode == "title":
		_game.started = false
	if _mode == "over":
		_game.game_over = true
		_game.pilgrims.clear()
	root.add_child(_game)
	_pm = PauseMenu.new()
	_pm.game = _game
	root.add_child(_pm)
	_hud = Hud.new()
	_hud.game = _game
	root.add_child(_hud)


func _backdrop() -> void:
	var cl := CanvasLayer.new()
	cl.layer = -1
	root.add_child(cl)
	var tr := TextureRect.new()
	var g := Gradient.new()
	g.offsets = PackedFloat32Array([0.0, 0.45, 0.7, 1.0])
	g.colors = PackedColorArray([Color(0.1, 0.13, 0.22), Color(0.42, 0.45, 0.55), Color(0.62, 0.66, 0.74), Color(0.3, 0.33, 0.42)])
	var gt := GradientTexture2D.new()
	gt.gradient = g
	gt.fill_from = Vector2(0, 0)
	gt.fill_to = Vector2(0, 1)
	tr.texture = gt
	tr.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	tr.stretch_mode = TextureRect.STRETCH_SCALE
	tr.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	cl.add_child(tr)
	var hills := Control.new()
	hills.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	cl.add_child(hills)
	hills.draw.connect(func() -> void:
		var s := hills.size
		for layer in 3:
			var pts := PackedVector2Array()
			for i in 41:
				var x := s.x * i / 40.0
				pts.append(Vector2(x, s.y * (0.45 + layer * 0.12) + sin(i * 0.7 + layer * 2.0) * 60.0 + sin(i * 1.9) * 25.0))
			pts.append(Vector2(s.x, s.y))
			pts.append(Vector2(0, s.y))
			var c := Color(0.85, 0.88, 0.95).lerp(Color(0.2, 0.23, 0.3), layer / 2.0)
			hills.draw_colored_polygon(pts, c))


func _process(_delta: float) -> bool:
	_frames += 1
	if _frames == (70 if _mode == "play" else 3):
		if _mode == "title":
			_hud.show_title()
		elif _mode == "pause":
			_pm.toggle()
		elif _mode == "over":
			_hud.show_game_over()
		elif _mode == "play":
			_hud.message("Beacon 2 is lit. The Hush draws back.", 6.0)
			_hud.tip("stuck", "A pilgrim can't find a way.  Press 5 (Tunnel) and drag through the rock toward the beacon, or 3 (Bridge) and drag across a gap.")
	if _frames == 60 and OS.get_cmdline_user_args().has("--pvdebug"):
		var cm: Camera3D = _game.spirit.camera
		print("ODA behind=", cm.is_position_behind(Vector3(0,1.5,0)), " up=", cm.unproject_position(Vector3(0,1.5,0)), " camgt=", cm.global_transform.origin, " fwd=", -cm.global_transform.basis.z, " vp=", cm.get_viewport().get_visible_rect())
		print("marks size=", _hud.marks.size, " vis=", _hud.marks.is_visible_in_tree(), " proj=", _hud.marks._project(_game.spirit.camera, _game.current_beacon.global_position), " cap a=", _hud._caption.modulate.a, " rect=", _hud._caption.get_global_rect(), " t=", _hud._msg_t, " hint=", _hint_dbg())
	if _frames == 90:
		if _shot != "":
			root.get_viewport().get_texture().get_image().save_png(_shot)
			print("PREVIEW saved ", _shot)
		quit()
	return false


func _hint_dbg() -> String:
	return "%s %s %s" % [_hud.hint.visible, _hud.hint.get_global_rect(), _hud.hint.modulate.a]
