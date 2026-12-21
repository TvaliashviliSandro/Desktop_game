extends Node
## T1-11 Rescue the quieted: when a pilgrim is lost, their lantern lingers as a faint ghost light for
## 60 s where they fell. Raise the ground under it (a metre above where it was, and a metre clear of
## the Hush), or let the Hush fall a metre below a pilgrim it took, and they come back: same name,
## role and look. Test: `-- --autostart --test-rescue` prints "TEST rescue ok/fail".

var game: Node

const WINDOW := 60.0
const CHECK := 0.5

var ghosts: Array = []   # Dictionary per ghost
var _hooked := {}        # pilgrim instance id -> true
var _test_t := -1.0
var _test_done := false


func setup() -> void:
	if OS.get_cmdline_user_args().has("--test-rescue"):
		_test_t = 0.0


func _process(delta: float) -> void:
	if game == null:
		return
	for p in game.pilgrims:
		if is_instance_valid(p) and not _hooked.has(p.get_instance_id()):
			_hooked[p.get_instance_id()] = true
			p.lost.connect(_on_lost)
	for g in ghosts.duplicate():
		_update_ghost(g, delta)
	if _test_t >= 0.0:
		_run_test(delta)


func _on_lost(p: Pilgrim) -> void:
	if game.game_over or p.is_in_group("stray"):
		return
	var space: PhysicsDirectSpaceState3D = p.get_world_3d().direct_space_state
	var pos := p.global_position
	var ground: float = game.world.ground_hit(pos.x, pos.z, space, pos.y + 3.0)
	if is_nan(ground):
		ground = pos.y
	var hush_y: float = game.hush.level
	var g := {
		"id": p.identity(),
		"pos": pos,
		"ground0": ground,
		"by_hush": pos.y - hush_y < 1.5,  # taken by the Hush itself (not a fall, shade or boulder)
		"t": WINDOW,
		"check": 1.0,
	}
	g.node = _make_ghost(pos, p.lantern_color, p.display_name)
	ghosts.append(g)
	if game.hud:
		game.hud.tip("rescue", "A quieted pilgrim's lantern lingers for a minute. Raise the ground under the ghost light (above the Hush), and they may come back.")
	print("GHOST %s at %s (by_hush=%s)" % [p.display_name, pos, g.by_hush])


func _make_ghost(pos: Vector3, col: Color, who: String) -> Node3D:
	var root := Node3D.new()
	game.add_child(root)
	root.global_position = pos + Vector3.UP * 1.2
	var m := MeshInstance3D.new()
	var sm := SphereMesh.new()
	sm.radius = 0.11
	sm.height = 0.22
	m.mesh = sm
	var mat := StandardMaterial3D.new()
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.albedo_color = Color(0.7, 0.85, 1.0, 0.55).lerp(col, 0.3)
	mat.emission_enabled = true
	m.material_override = mat
	m.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	root.add_child(m)
	var light := OmniLight3D.new()
	light.light_color = Color(0.65, 0.8, 1.0).lerp(col, 0.25)
	light.light_energy = 0.9
	light.omni_range = 5.0
	light.shadow_enabled = false
	root.add_child(light)
	var l := Label3D.new()
	l.name = "Count"
	l.font_size = 30
	l.outline_size = 10
	l.modulate = Color(0.75, 0.88, 1.0, 0.85)
	l.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	l.no_depth_test = true
	l.fixed_size = true
	l.pixel_size = 0.0005
	l.position.y = 0.55
	l.set_meta("who", who)
	root.add_child(l)
	return root


func _update_ghost(g: Dictionary, delta: float) -> void:
	var node: Node3D = g.node
	g.t -= delta
	if g.t <= 0.0 or game.game_over:
		_fade_out(g)
		return
	var hush_y: float = game.hush.level
	var pos: Vector3 = g.pos
	# bob, and stay just above the Hush so the player can see it
	var base_y := maxf(pos.y + 1.2, hush_y + 0.6)
	node.global_position.y = base_y + sin(Time.get_ticks_msec() * 0.0018 + pos.x) * 0.18
	var lbl: Label3D = node.get_node("Count")
	lbl.text = "%s  %d" % [lbl.get_meta("who"), ceili(g.t)]
	var fade := clampf(g.t / 10.0, 0.25, 1.0)
	(node.get_child(1) as OmniLight3D).light_energy = (0.7 + 0.25 * sin(Time.get_ticks_msec() * 0.004)) * fade
	g.check -= delta
	if g.check > 0.0:
		return
	g.check = CHECK
	var space := node.get_world_3d().direct_space_state
	var ground: float = game.world.ground_hit(pos.x, pos.z, space, maxf(pos.y, hush_y) + 40.0)
	if is_nan(ground):
		return
	var raised: bool = ground >= g.ground0 + 1.0 and ground >= hush_y + 1.0
	var receded: bool = g.by_hush and hush_y <= pos.y - 1.0 and ground >= hush_y + 1.0
	if raised or receded:
		_bring_back(g, Vector3(pos.x, ground + 0.35, pos.z))


func _bring_back(g: Dictionary, at: Vector3) -> void:
	ghosts.erase(g)
	(g.node as Node).queue_free()
	Pilgrim.restore_next = g.id
	var p: Pilgrim = game._add_pilgrim(at)
	Pilgrim.restore_next = {}
	game.pilgrims_lost = maxi(0, game.pilgrims_lost - 1)
	game.unbury(at, 1.5)
	if game.current_beacon and game.started:
		game.guides.retarget()
	Fx.burst(game, "ef_holy01.efkefc", at + Vector3.UP, 0.25)
	game.audio.sfx("bell", -3.0, 1.25)
	if game.hud:
		game.hud.message("%s returns from the Hush!" % p.display_name, 4.0)
	var barks := game.get_node_or_null("extra_barks")
	if barks and barks.has_method("say"):
		barks.call_deferred("say", p, "return", true)
	print("RESCUED %s at %s role=%d" % [p.display_name, at, p.role])


func _fade_out(g: Dictionary) -> void:
	ghosts.erase(g)
	var node: Node3D = g.node
	var tw := node.create_tween()
	tw.tween_property(node, "scale", Vector3.ONE * 0.01, 1.5)
	tw.tween_callback(node.queue_free)


## --test-rescue: quiet the first pilgrim 2 s after the journey starts, raise ground under its ghost
## at 4 s, and check they come back with the same name.
var _test_name := ""
var _test_ghost_seen := false
func _run_test(delta: float) -> void:
	if _test_done or not game.started or game.pilgrims.is_empty():
		return
	_test_t += delta
	if _test_name == "" and _test_t > 2.0:
		var p: Pilgrim = game.pilgrims[0]
		_test_name = p.display_name
		print("TEST rescue: quieting %s (role %d)" % [_test_name, p.role])
		p._be_quieted()
	elif _test_name != "" and _test_t > 4.0 and _test_t < 9.0 and not ghosts.is_empty():
		_test_ghost_seen = true
		var g: Dictionary = ghosts[0]
		if fmod(_test_t, 1.0) < delta:
			var c: Vector3 = g.pos + Vector3.DOWN * 0.5
			game.world.raise(c, 2.2)
			game.on_terrain_edited(c, 2.2)
	elif _test_t > 12.0:
		_test_done = true
		var back := false
		for p in game.pilgrims:
			if p.display_name == _test_name and p.is_alive():
				back = true
		print("TEST rescue %s (ghost=%s, back=%s)" % ["ok" if back and _test_ghost_seen else "fail", _test_ghost_seen, back])
