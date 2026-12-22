extends Node3D
## HUSHWARD — you are the mountain.
## Orchestrates the world, pilgrims, beacons, the Hush, the Echo economy and the HUD.

const START_PILGRIMS := 6
const CROWN_INDEX := 8  # the 9th beacon is The Crown: lighting it completes the pilgrimage

## Regions: every three beacons the range changes. Name, story line, fog colour, fog density,
## sky horizon tint, Hush tint, snow amount scale.
const REGIONS := [
	["The Foothills of Ash", "Where the lanterns were lit, and the Hush first stirred.", Color(0.3, 0.33, 0.43), 0.0035, Color(0.2, 0.23, 0.33), Color(0.16, 0.18, 0.26), 0.6],
	["The Pale Steps", "Old terraces cut by hands no one remembers. The air grows thin.", Color(0.36, 0.4, 0.52), 0.0045, Color(0.26, 0.3, 0.42), Color(0.18, 0.2, 0.3), 1.0],
	["The Silent Crown", "Ice, wind, and the last light in the world.", Color(0.45, 0.5, 0.62), 0.006, Color(0.34, 0.38, 0.5), Color(0.22, 0.22, 0.34), 1.6],
	["Beyond the Crown", "No map goes further. They climb anyway.", Color(0.42, 0.38, 0.55), 0.005, Color(0.36, 0.3, 0.48), Color(0.24, 0.16, 0.3), 1.3],
]
## One line at each beacon lit: the pilgrims' story, told in fragments.
const STORY := [
	"\"We carry the last of the fire,\" said the eldest. \"Up is the only way left.\"",
	"Below, the villages are already quiet. No one looks back.",
	"A bell, older than the mountain's name. It still remembers how to ring.",
	"Someone carved steps here once. The pilgrims walk them without speaking.",
	"The youngest asks if the Hush can climb. No one answers.",
	"The fire gathers strangers out of the snow. They have been waiting.",
	"Above the clouds now. The stars are close enough to hear.",
	"The wind falls silent. Even the Hush seems to listen.",
	"The Crown. Every lantern that was ever carried here, burning at once.",
]
var victory := false
## 0 Gentle, 1 Normal, 2 Harsh (pause menu > Settings). Scales the dangers.
var difficulty := 1


func diff(gentle: float, normal: float, harsh: float) -> float:
	return [gentle, normal, harsh][clampi(difficulty, 0, 2)]
var _region := -1
var _avalanche_cd := 0.0
var hovered_pilgrim: Node = null
var halted := false  # the player stopped the pilgrims to plan a road

const BEACON_SPACING := 85.0

var rng := RandomNumberGenerator.new()
var world: WorldTerrain
var nav: NavBaker
var hush: Hush
var spirit: Spirit
var hud: Hud
var env: Environment
var sun: DirectionalLight3D
var viewer: VoxelViewer
var boulders: Boulders
var far: FarLands
var audio: GameAudio
var trails: Trails
var guides: Guides
var weather: Weather
var dangers: Dangers

var pilgrims: Array[Pilgrim] = []
var beacons: Array[Beacon] = []
var current_beacon: Beacon
var echo := 60.0
var echo_max := 200.0
var beacons_lit := 0
var pilgrims_lost := 0
var started := false
var game_over := false
var hush_level: float:
	get: return hush.level if hush else -INF

var _args := {}
var _frame := 0
var _spawn_point := Vector3.ZERO
var _world_ready := false
var _wait_frames := 0
var _stray_t := 30.0
var _shade_t := 45.0
var shades_crushed := 0
var max_climb := 0.0
var _base_y := 0.0  # height of the very first camp (climb is measured from here, also after Continue)
var _loaded := {}  # the checkpoint this run continues from (SaveGame), or empty
var group_back := 0.0  # distance to the beacon of the furthest-behind walking pilgrim
var best := {}
var _sing_t := -1.0
var _next_index := 0


func _ready() -> void:
	_parse_args()
	rng.seed = int(_args.get("seed", "20261220"))
	if _args.has("continue") and SaveGame.pending.is_empty():  # test: start from the saved checkpoint
		SaveGame.pending = SaveGame.read()
	if not SaveGame.pending.is_empty():
		_loaded = SaveGame.pending
		SaveGame.pending = {}
		rng.seed = int(_loaded["seed"])
		difficulty = int(_loaded.get("difficulty", difficulty))
	_build_environment()

	world = WorldTerrain.new()
	add_child(world)
	if _loaded.is_empty():
		world.build(rng.seed, "", str(SaveGame.read().get("edits", "")))  # keep the saved run's edits until a new checkpoint
	else:
		world.build(rng.seed, str(_loaded.get("edits", "")))

	nav = NavBaker.new()
	nav.world = world
	add_child(nav)

	hush = Hush.new()
	add_child(hush)

	boulders = Boulders.new()
	boulders.game = self
	add_child(boulders)
	nav.add_geometry_provider(boulders.add_to_nav_source)

	spirit = Spirit.new()
	spirit.game = self
	add_child(spirit)
	hush.follow = spirit.camera

	viewer = VoxelViewer.new()
	viewer.view_distance = 224
	viewer.requires_collisions = true
	add_child(viewer)  # moved to the camera's focus every frame (it used to stay at the origin)

	weather = Weather.new()
	weather.game = self
	if not _args.has("noweather"):
		add_child(weather)

	dangers = Dangers.new()
	dangers.game = self
	if not _args.has("nodangers"):
		add_child(dangers)

	guides = Guides.new()
	guides.game = self
	add_child(guides)

	trails = Trails.new()
	trails.game = self
	add_child(trails)

	audio = GameAudio.new()
	audio.game = self
	if not _args.has("noaudio"):
		add_child(audio)

	var pm := PauseMenu.new()
	pm.game = self
	add_child(pm)
	pm.load_settings.call_deferred()

	# Build + plugin status in the corner, so a player can tell us exactly what is running.
	var status := CanvasLayer.new()
	status.layer = 20
	var sl := Label.new()
	var ok := func(c: String) -> String: return "ok" if ClassDB.class_exists(c) else ("recorded" if c == "OzzPilgrimAnimator" else "MISSING")
	sl.text = "Hushward %s   ·   animation %s   ·   effects %s   ·   far terrain %s" % [BuildInfo.BUILD,
		ok.call("OzzPilgrimAnimator"), ok.call("EffekseerEmitter3D"), ok.call("Terrain3D")]
	sl.add_theme_font_size_override("font_size", 13)
	sl.add_theme_color_override("font_color", Color(0.75, 0.8, 0.9, 0.55))
	sl.set_anchors_preset(Control.PRESET_BOTTOM_RIGHT)
	sl.position = Vector2(-620, -24)
	sl.size = Vector2(610, 20)
	sl.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	status.add_child(sl)
	add_child(status)
	print(sl.text)

	# Tell the player (and the log) if the ozz-animation plugin didn't load on this PC.
	if not ClassDB.class_exists("OzzPilgrimAnimator"):
		push_warning("Hushward: ozz_godot extension NOT loaded")
		print("Hushward: using the recorded ozz animation clips instead")
	else:
		print("Hushward: ozz_godot extension loaded")

	# feature modules from scripts/extras/ (BACKLOG.md); each can be switched off in Settings
	Features.load_extras.call_deferred(self)

	hud = Hud.new()
	hud.game = self
	add_child(hud)

	# Find a flat starting meadow at the foot of the range.
	_spawn_point = find_flat_site(Vector3.ZERO, 60.0, 40)
	_base_y = _spawn_point.y
	if not _loaded.is_empty():
		_base_y = float(_loaded.get("base_y", _base_y))
		_spawn_point = _loaded.get("group_pos", _loaded["lit_pos"] + Vector3(0, 0, 4.0))
	var sy := _spawn_point.y
	spirit.focus = _spawn_point
	hush.level = sy - 26.0
	far = FarLands.new()
	far.game = self
	add_child(far)
	if not _args.has("nofar"):
		far.build_around(_spawn_point)
	hush.rate = 0.0  # still until the journey begins
	if _args.has("autoplay"):
		Engine.time_scale = float(_args.get("autoplay", "1"))


func _parse_args() -> void:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--"):
			var kv := a.substr(2).split("=", true, 1)
			_args[kv[0]] = kv[1] if kv.size() > 1 else "1"


func _build_environment() -> void:
	var we := WorldEnvironment.new()
	env = Environment.new()
	var sky := Sky.new()
	var sm := ShaderMaterial.new()  # stars, moon, veil, horizon glow (shaders/sky.gdshader)
	sm.shader = load("res://shaders/sky.gdshader")
	sky.sky_material = sm
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.ambient_light_energy = 1.3
	env.tonemap_mode = Environment.TONE_MAPPER_AGX
	env.tonemap_exposure = 1.25
	env.glow_enabled = true
	env.glow_intensity = 0.9
	env.glow_bloom = 0.08
	env.glow_hdr_threshold = 1.2
	env.fog_enabled = true
	env.fog_light_color = Color(0.3, 0.33, 0.43)
	env.fog_density = 0.0035
	env.fog_aerial_perspective = 0.6
	env.fog_sky_affect = 0.4
	env.volumetric_fog_enabled = not _args.has("lowfx")
	if _args.has("test-pause"):
		get_tree().create_timer(3.0).timeout.connect(func() -> void:
			for c in get_children():
				if c is PauseMenu:
					c.toggle()
			get_tree().create_timer(2.0, true).timeout.connect(func() -> void:
				get_viewport().get_texture().get_image().save_png(str(_args["shot"]))
				print("SHOT saved (pause menu)")
				get_tree().quit()))
	env.volumetric_fog_density = 0.006
	env.volumetric_fog_albedo = Color(0.6, 0.65, 0.8)
	env.volumetric_fog_length = 96.0
	env.ssao_enabled = not _args.has("lowfx")
	env.ssao_intensity = 1.6
	env.adjustment_enabled = true
	env.adjustment_saturation = 0.85
	env.adjustment_contrast = 1.08
	we.environment = env
	add_child(we)

	# Cold, low moon: long shadows, blue light. Lanterns are the only warmth in the world.
	sun = DirectionalLight3D.new()
	sun.light_color = Color(0.62, 0.7, 0.95)
	sun.light_energy = 1.35
	sun.shadow_enabled = true
	sun.directional_shadow_max_distance = 220.0
	sun.rotation = Vector3(deg_to_rad(-32), deg_to_rad(150), 0)
	sun.light_volumetric_fog_energy = 0.6
	add_child(sun)
	# Faint, shadowless sky-fill from the opposite side: shadowed rock stays readable, not black.
	var fill := DirectionalLight3D.new()
	fill.light_color = Color(0.45, 0.52, 0.75)
	fill.light_energy = 0.4
	fill.shadow_enabled = false
	fill.light_specular = 0.0
	fill.rotation = Vector3(deg_to_rad(-50), deg_to_rad(-40), 0)
	add_child(fill)


func _process(delta: float) -> void:
	# The voxel world streams in around the viewer: keep it where the player is looking, and
	# a little ahead of the pilgrims, so the world never ends.
	if spirit and spirit.pivot:
		viewer.global_position = spirit.pivot.global_position
	if _world_ready:
		_frame += 1
	if not _world_ready:
		_try_start_world()
	elif started and not game_over:
		_update_game(delta)
		if _args.has("bot"):
			_bot(delta)
		if _args.has("pathstats"):
			_path_stats(delta)
	_update_shader_params()
	if _args.has("shot"):
		_handle_test_capture()
	if _args.has("trace") and _frame == int(_args.get("checkat", "150")):
		for b in get_tree().get_nodes_in_group("boulder"):
			if (b as Node3D).global_position.distance_to(pilgrim_centroid()) < 12.0:
				print("NEAR-BOULDER %s d=%.1f frozen=%s" % [b.global_position, b.global_position.distance_to(_spawn_point), b.freeze])
		for n in get_children():
			if n is Node3D and n.global_position.distance_to(_spawn_point) < 6.0 and not (n is Pilgrim):
				print("NEAR-NODE %s %s" % [n.name, n.get_class()])
		print("STUCK=%s" % str(pilgrims.map(func(p): return p.stuck)))
		for pp in pilgrims:
			var nx := pp.agent.get_next_path_position()
			print("    next=%s dy=%.2f wall=%s refusing=%s waiting=%s state=%s to_beacon=%s hush=%.1f vel=%s" % [nx, nx.y - pp.global_position.y, pp.is_on_wall(), pp._refusing, pp._waiting, Pilgrim.State.keys()[pp.state], pp.to_beacon, hush.level, pp.velocity])
			print("  %s pos=%s stuck=%s pathlen=%d reach=%s final=%s" % [pp.display_name, pp.global_position, pp.stuck, pp.agent.get_current_navigation_path().size(), pp.agent.is_target_reachable(), pp.agent.get_final_position()])
		var c := pilgrim_centroid()
		for mi in find_children("*", "MeshInstance3D", true, false):
			var m3 := mi as MeshInstance3D
			if m3.is_visible_in_tree() and m3.global_position.distance_to(c) < 8.0 and not (m3.get_parent() is Pilgrim or m3.get_parent().get_parent() is Pilgrim or (m3.get_parent().get_parent() and m3.get_parent().get_parent().get_parent() is Pilgrim)):
				print("NEAR-MESH %s parent=%s mesh=%s scale=%s" % [m3.get_path(), m3.get_parent().name, m3.mesh.get_class() if m3.mesh else "null", m3.global_transform.basis.get_scale()])
	if _args.has("test-dangers") and _world_ready:
		if _frame == 30:
			beacons_lit = 2
			_region = 1
			dangers._next_surge = 1.0
			dangers._next_storm = 1.0
			dangers._make_ledge(pilgrim_centroid() + Vector3(0, -0.3, 0))
			print("TEST dangers armed, hush=%.1f" % hush.level)
		if _frame == 30 + 60 * 12:
			print("TEST after 12 s: hush=%.1f surging=%s storm=%.2f fog=%.4f ledges=%d" % [hush.level, hush.is_surging(), dangers.storm, env.fog_density, dangers.ledges.size()])
		if _frame == 30 + 60 * 30:
			print("TEST after 30 s: hush=%.1f storm=%.2f" % [hush.level, dangers.storm])
	if _args.has("test-tools2") and _world_ready and _frame == 30:
		echo = 200.0
		var sp := get_world_3d().direct_space_state
		var a := _spawn_point + Vector3(4, 0, 4)
		a.y = world.surface_y(a.x, a.z, sp)
		var b := a + Vector3(0, 5, -12)
		print("TEST stairs ok=%s" % spirit.do_stairs(a, b))
		var n := maxi(2, ceili(5.0 / 0.45))
		var good := 0
		for i in n:
			var t := (i + 0.5) / n
			var c := a.lerp(b, t)
			var top := a.y + 5.0 * float(i + 1) / n
			var solid := world.tool.get_voxel_f(Vector3i(Vector3(c.x, top - 0.4, c.z).floor())) < 0.0
			var air := world.tool.get_voxel_f(Vector3i(Vector3(c.x, top + 0.9, c.z).floor())) > 0.0
			if solid and air:
				good += 1
		print("TEST stairs: %d / %d steps have a solid tread with headroom" % [good, n])
		set_meta("sa", a)
		set_meta("sb", b)
		nav.cover(PackedVector3Array([a, b]))
		nav.request()
		# flatten: 60 frames at one spot
		var f0 := _spawn_point + Vector3(-8, 0, 2)
		f0.y = world.surface_y(f0.x, f0.z, sp)
		spirit.tool = Spirit.Tool.FLATTEN
		spirit._flat_y = f0.y
		for i in 60:
			for o in [Vector3(0,0,0), Vector3(1.5,0,0), Vector3(-1.5,0,0), Vector3(0,0,1.5), Vector3(0,0,-1.5)]:
				spirit._hit_pos = f0 + o
				spirit._hit_normal = Vector3.UP
				spirit._brush(1.0 / 30.0)
		var heights := []
		for o in [-2.0, -1.0, 0.0, 1.0, 2.0]:
			var y := f0.y + 6.0
			while y > f0.y - 6.0 and world.tool.get_voxel_f(Vector3i(Vector3(f0.x + o, y, f0.z).floor())) > 0.0:
				y -= 0.25
			heights.append("%.2f" % (y - f0.y))
		print("TEST flatten heights rel. plane: %s" % " ".join(heights))
	if _args.has("test-tools2") and _world_ready and _frame == 600:
		var path := NavigationServer3D.map_get_path(get_world_3d().navigation_map, get_meta("sa"), get_meta("sb"), true)
		var end: Vector3 = path[path.size() - 1] if path.size() > 0 else Vector3.INF
		print("TEST stairs walkable: route ends %.1f m from the top (%d points)" % [end.distance_to(get_meta("sb")), path.size()])
	if _args.has("test-undo") and _world_ready:
		if _frame == 30:
			echo = 100.0
			var a := _spawn_point + Vector3(2, 0, -2)
			var b := a + Vector3(0, 0, -14)
			set_meta("probe", Vector3i((a.lerp(b, 0.5) + Vector3(0, 1.45, 0)).floor()))
			set_meta("before", world.tool.get_voxel_f(get_meta("probe")))
			spirit.do_tunnel(a, b)
			print("TEST tunnel: sdf %.2f -> %.2f echo=%.1f" % [get_meta("before"), world.tool.get_voxel_f(get_meta("probe")), echo])
			spirit.undo_last()
			print("TEST undo: sdf now %.2f echo=%.1f" % [world.tool.get_voxel_f(get_meta("probe")), echo])
			# brush stroke undo
			var p0 := Vector3(_spawn_point.x + 6, world.surface_y(_spawn_point.x + 6, _spawn_point.z, get_world_3d().direct_space_state), _spawn_point.z)
			var probe2 := Vector3i((p0 + Vector3(0, -0.8, 0)).floor())
			var s0 := world.tool.get_voxel_f(probe2)
			spirit.tool = Spirit.Tool.CARVE
			spirit._stroke = {"tiles": [], "saved": {}, "cost": 0.0, "center": Vector3.ZERO, "r": 5.0}
			for i in 40:
				spirit._hit_pos = p0
				spirit._hit_normal = Vector3.UP
				spirit._brush(1.0 / 30.0)
			spirit._undo.append({"tiles": spirit._stroke.tiles, "cost": spirit._stroke.cost, "center": p0, "r": 5.0})
			spirit._stroke = {}
			var s1 := world.tool.get_voxel_f(probe2)
			var e1 := echo
			spirit.undo_last()
			print("TEST carve undo: sdf %.2f -> %.2f -> %.2f, echo %.1f -> %.1f" % [s0, s1, world.tool.get_voxel_f(probe2), e1, echo])
	if _args.has("test-halt") and _world_ready:
		if _frame == 120:
			toggle_halt()
			set_meta("hp", pilgrim_centroid())
		if _frame == 600:
			print("TEST halt: halted=%s moved=%.2f m stuck=%d" % [halted, pilgrim_centroid().distance_to(get_meta("hp")), pilgrims.filter(func(p): return p.stuck).size()])
			toggle_halt()
			set_meta("hp", pilgrim_centroid())
		if _frame == 900:
			print("TEST go: halted=%s moved=%.2f m" % [halted, pilgrim_centroid().distance_to(get_meta("hp"))])
	if _args.has("test-region") and _world_ready and _frame == 20:
		_update_region(3)
	if _args.has("test-avalanche") and _world_ready:
		if _frame == 30:
			_region = 2
			dangers._next_avalanche = 0.1
			var before := get_tree().get_nodes_in_group("boulder").size()
			set_meta("b0", before)
			for i in 10:
				on_terrain_edited(_spawn_point + Vector3(5, 0, -8), 2.0)  # edits must NOT start avalanches
			print("TEST edits -> boulders %d (was %d)" % [get_tree().get_nodes_in_group("boulder").size(), before])
		if _frame == 30 + 60 * 6:
			print("TEST timed avalanche -> boulders %d (was %d)" % [get_tree().get_nodes_in_group("boulder").size(), get_meta("b0")])
	if _args.has("test-win") and _world_ready:
		if _frame == 30:
			current_beacon.kind = Beacon.Kind.CROWN
			pilgrims[0].arrived.emit(pilgrims[0])
		if _frame == 500:
			print("TEST win: victory=%s game_over=%s hush_rate=%.3f" % [victory, game_over, hush.rate])
			if not _args.has("keep-card"):
				continue_endless()
		if _frame == 900:
			print("TEST endless: game_over=%s hush_rate=%.3f current=%d region=%d" % [game_over, hush.rate, current_beacon.index, _region])
	if _args.has("test-weather") and _world_ready and _frame == 50:
		print("WEATHER in_tree=%s emitting=%s pos=%s cam=%s amount=%d" % [weather.is_inside_tree(), weather.snow.emitting, weather.snow.global_position, spirit.camera.global_position, weather.snow.amount])
	if _args.has("test-guide") and _world_ready and _frame == 60:
		echo = 100.0
		var b := current_beacon.global_position
		var dir := (b - _spawn_point)
		dir.y = 0
		var side := dir.normalized().cross(Vector3.UP)
		for t in [0.3, 0.6]:
			var p := _spawn_point.lerp(b, t) + side * 12.0
			p = Vector3(p.x, world.surface_y(p.x, p.z, get_world_3d().direct_space_state), p.z)
			print("GUIDE placed=%s at %s" % [guides.place(p), p])
	if _args.has("test-guide") and _world_ready and _frame % 600 == 0:
		print("GUIDE t=%d centroid=%s lanterns=%d lit=%d" % [_frame, pilgrim_centroid(), guides.lanterns.size(), beacons_lit])
	if _args.has("test-brush") and _world_ready:
		var p0 := _spawn_point + Vector3(10, 0, -6)
		if _frame == 10:
			echo = 200.0
			spirit.following = false
			spirit.focus = p0
			spirit.yaw = 0.8
			spirit.pitch = -0.5
			spirit.distance = 22.0
			spirit.snap()
		if _frame == 20 or _frame == 66:
			var sp := get_world_3d().direct_space_state
			var prof := []
			for i in range(-12, 13):
				var x := p0.x + i * 0.5
				prof.append("%.2f" % world.ground_hit(x, p0.z, sp, p0.y + 30.0))
			print("PROFILE %s: %s" % ["before" if _frame == 20 else "after", " ".join(prof)])
		if _frame > 20 and _frame <= 65:
			spirit.tool = Spirit.Tool.CARVE
			spirit._hit_pos = Vector3(p0.x, world.surface_y(p0.x, p0.z, get_world_3d().direct_space_state), p0.z)
			spirit._brush(1.0 / 30.0)
		if _frame > 65 and _frame <= 110:
			var p1 := p0 + Vector3(-7, 0, 3)
			spirit.tool = Spirit.Tool.RAISE
			spirit._hit_pos = Vector3(p1.x, world.surface_y(p1.x, p1.z, get_world_3d().direct_space_state), p1.z)
			spirit._brush(1.0 / 30.0)
	if _args.has("test-far") and _world_ready:
		if _frame == 30:
			spirit.following = false
			spirit.focus = Vector3(0, world.generated_height(0, -600), -600)
			spirit.snap()
		if _frame == 900:
			var space := get_world_3d().direct_space_state
			var g := world.ground_hit(0, -600, space)
			print("TEST far: meshed=%s ground=%.1f generated=%.1f" % [world.terrain.is_area_meshed(AABB(Vector3(-20, world.generated_height(0, -600) - 10, -620), Vector3(40, 20, 40))), g, world.generated_height(0, -600)])
	if _args.has("test-gather") and _world_ready and _frame == 20:
		current_beacon.kind = Beacon.Kind.GATHERING
		pilgrims[0].arrived.emit(pilgrims[0])
		print("TEST gather: pilgrims now %d alive" % pilgrims_alive())
	if _args.has("test-light") and _world_ready and _frame == 20:
		current_beacon.light()
		spirit.following = false
		spirit.focus = current_beacon.global_position
		spirit.snap()
	if _args.has("test-restart") and _world_ready and _frame == 600 and not OS.has_environment("HW_RESTARTED"):
		OS.set_environment("HW_RESTARTED", "1")
		print("TEST restarting scene")
		get_tree().reload_current_scene()
		return
	if _args.has("test-gameover") and _world_ready and _frame == 20:
		beacons_lit = 2
		max_climb = 41.0
		for p in pilgrims.duplicate():
			p._be_quieted()
	if _args.has("test-shade") and _world_ready and _frame == 20:
		var sh := Shade.new()
		sh.game = self
		sh.add_to_group("shade")
		add_child(sh)
		sh.global_position = pilgrims[0].global_position + Vector3(3.0, 0, 2.0)
		spirit.following = false
		spirit.focus = sh.global_position
		spirit.snap()
	if _args.has("test-tunnel") and _world_ready and _frame == 20:
		echo = 200.0
		var a := _spawn_point + Vector3(0, -0.2, 0)
		var dir := (current_beacon.global_position - a)
		dir.y = 0
		var b := a + dir.normalized() * 18.0
		b.y = a.y - 4.0  # down into the hillside, so it really is a tunnel
		print("TEST tunnel ok=%s from %s to %s" % [spirit.do_tunnel(a, b), a, b])
		spirit.following = false
		spirit.focus = a.lerp(b, 0.3)
		spirit.snap()
	if _args.has("test-boulder") and _world_ready:
		_test_boulder()
	if _args.has("trace") and _frame % 30 == 0 and _world_ready:
		var parts := []
		for p in pilgrims:
			parts.append("%s:%s y=%.1f st=%d q=%.2f f=%.2f stuck=%s nav=%s" % [p.display_name, Pilgrim.State.keys()[p.state], p.global_position.y, int(p.stamina), p.quiet, p.fear, p.stuck, p.agent.is_navigation_finished()])
		if pilgrims.size() > 0:
			var q: Pilgrim = pilgrims[0]
			var path := q.agent.get_current_navigation_path()
			print("  P0 pos=%s path=%d next=%s fin=%s reach=%s vel=%s safe=%s final=%s" % [q.global_position, path.size(), q.agent.get_next_path_position(), q.agent.is_navigation_finished(), q.agent.is_target_reachable(), q.velocity, q._safe_velocity, q.agent.get_final_position()])
		print("F%d hush=%.1f spawn=%s beacon=%s | %s" % [_frame, hush.level, _spawn_point, current_beacon.global_position if current_beacon else Vector3.ZERO, " ; ".join(parts)])


func _try_start_world() -> void:
	var box := AABB(_spawn_point - Vector3(16, 12, 16), Vector3(32, 24, 32))
	_wait_frames += 1
	# Prefer to wait for visuals, but never forever: some spots never report as meshed.
	if not world.terrain.is_area_meshed(box) and _wait_frames < 300:
		if _args.has("trace") and _wait_frames % 120 == 0:
			print("WAIT meshing around %s (frame %d)" % [_spawn_point, _wait_frames])
		return
	var space := get_world_3d().direct_space_state
	# Collision streams in after visuals: wait until the whole spawn ring is solid.
	for i in 9:
		var a := TAU * i / 8.0
		if is_nan(world.ground_hit(_spawn_point.x + cos(a) * 6.0, _spawn_point.z + sin(a) * 6.0, space)):
			if _args.has("trace") and _wait_frames % 120 == 0:
				print("WAIT collision around %s (frame %d)" % [_spawn_point, _wait_frames])
			return
	_world_ready = true
	_spawn_point.y = world.surface_y(_spawn_point.x, _spawn_point.z, space)
	if not _loaded.is_empty():
		_restore_checkpoint(space)
	else:
		_place_next_beacon(_spawn_point)
		for i in START_PILGRIMS:
			var a := TAU * i / START_PILGRIMS
			var p := _spawn_point + Vector3(cos(a), 0, sin(a)) * 2.2
			p.y = world.surface_y(p.x, p.z, space) + 0.3
			_add_pilgrim(p)
	nav.cover(PackedVector3Array([_spawn_point, current_beacon.global_position]))
	far.grass_near(_spawn_point, 2500)
	_place_strays()
	hud.show_title()
	if _args.has("autostart"):
		begin_journey()


func begin_journey() -> void:
	if started:
		return
	started = true
	trails.recenter(pilgrim_centroid())
	audio.start()
	hush.rate = 0.045 * diff(0.75, 1.0, 1.25)
	hud.hide_title()
	if not _loaded.is_empty():
		hush.rate = float(_loaded.get("hush_rate", hush.rate))
		hud.message("The pilgrimage goes on from beacon %d." % beacons_lit, 5.0)
	else:
		hud.message("They climb. You are the mountain: shape a way for them.", 5.0)
	_send_pilgrims_to(current_beacon)


func _add_pilgrim(pos: Vector3) -> Pilgrim:
	var p := Pilgrim.new()
	p.setup(self, rng, _next_index)
	_next_index += 1
	add_child(p)
	p.global_position = pos
	if _args.has("trace"):
		print("SPAWN %s at %s" % [p.display_name, pos])
	p.arrived.connect(_on_pilgrim_arrived)
	p.lost.connect(_on_pilgrim_lost)
	p.stuck_changed.connect(func(pl: Pilgrim, s: bool) -> void:
		if s:
			hud.message("%s can't find a way." % pl.display_name, 2.5))
	pilgrims.append(p)
	return p


func _place_next_beacon(from: Vector3) -> void:
	var space := get_world_3d().direct_space_state
	var idx := beacons.size()
	var spacing := minf(55.0 + idx * 12.0, 100.0)
	var dir_angle := rng.randf_range(-0.55, 0.55)
	var guess := from + Vector3(sin(dir_angle), 0, -cos(dir_angle)) * spacing
	# Later cairns stand on shoulders and summits. The first one is a gentle introduction:
	# only a little higher than the camp, on fairly level ground.
	var want_y := from.y + 8.0 if idx == 0 else INF
	var best := guess
	var best_y := -INF
	var best_score := INF
	for i in 14:
		var c := guess + Vector3(rng.randf_range(-22, 22), 0, rng.randf_range(-22, 22))
		var y := world.generated_height(c.x, c.z)
		var score := -y if want_y == INF else absf(y - want_y) + absf(world.generated_height(c.x + 3, c.z) - y) * 3.0
		if score < best_score:
			best_score = score
			best_y = y
			best = c
	best.y = best_y
	var b := _make_beacon(beacons.size(), best)
	current_beacon = b
	_update_region(b.index)
	if dangers.is_inside_tree():
		get_tree().create_timer(3.0).timeout.connect(func() -> void:
			if is_instance_valid(b):
				dangers.scatter_ledges(pilgrim_centroid(), b.global_position))
	boulders.scatter(from, best)


func _make_beacon(index: int, pos: Vector3) -> Beacon:
	var b := Beacon.new()
	b.index = index
	# every third cairn is special
	if b.index == CROWN_INDEX:
		b.kind = Beacon.Kind.CROWN
		b.scale = Vector3.ONE * 1.6
	elif b.index % 3 == 2:
		b.kind = Beacon.Kind.DEEP_BELL if (b.index / 3) % 2 == 0 else Beacon.Kind.GATHERING
	add_child(b)
	b.global_position = pos
	beacons.append(b)
	return b


## T1-05: start from a checkpoint (see SaveGame): the last lit beacon, the next one, the same pilgrims.
func _restore_checkpoint(space: PhysicsDirectSpaceState3D) -> void:
	var d := _loaded
	var lit_i := int(d["lit"]) - 1
	var lb := _make_beacon(lit_i, d["lit_pos"])
	lb.light()
	beacons_lit = int(d["lit"])
	victory = lit_i >= CROWN_INDEX
	var nb := _make_beacon(lit_i + 1, d["next_pos"])
	current_beacon = nb
	_update_region(nb.index)
	boulders.scatter(lb.global_position, nb.global_position)
	if dangers.is_inside_tree():
		get_tree().create_timer(3.0).timeout.connect(func() -> void:
			if is_instance_valid(nb):
				dangers.scatter_ledges(pilgrim_centroid(), nb.global_position))
	var ids: Array = d.get("pilgrims", [])
	for i in ids.size():
		var a := TAU * i / maxf(ids.size(), 1.0)
		var p := _spawn_point + Vector3(cos(a), 0, sin(a)) * 2.2
		p.y = world.surface_y(p.x, p.z, space) + 0.3
		Pilgrim.restore_next = ids[i]
		_add_pilgrim(p)
		Pilgrim.restore_next = {}
	echo = float(d.get("echo", echo))
	hush.level = lb.global_position.y + float(d.get("hush_rel", -26.0))
	pilgrims_lost = int(d.get("lost", 0))
	max_climb = float(d.get("climb", 0.0))
	rng.state = int(d.get("rng_state", rng.state))
	print("CONTINUE from beacon %d with %d pilgrims (seed %d)" % [beacons_lit, ids.size(), rng.seed])


func _write_checkpoint() -> void:
	if beacons.size() < 2 or game_over:
		return
	var ids := []
	for p in pilgrims:
		if p.is_alive() and not p.is_in_group("stray"):
			ids.append(p.identity())
	var lit_b := beacons[-2]
	world.save_edits()
	SaveGame.write({
		"seed": rng.seed, "rng_state": rng.state, "difficulty": difficulty,
		"lit": beacons_lit, "lit_pos": lit_b.global_position, "next_pos": current_beacon.global_position,
		"echo": echo, "hush_rel": hush.level - lit_b.global_position.y, "hush_rate": hush.rate,
		"pilgrims": ids, "group_pos": pilgrim_centroid(), "edits": world.edits_file, "lost": pilgrims_lost, "climb": max_climb, "base_y": _base_y,
	})


## Flattest ground near `center` (using the generator, so it works before chunks load).
func find_flat_site(center: Vector3, radius: float, samples: int, min_y := -INF) -> Vector3:
	var best := Vector3(center.x, world.generated_height(center.x, center.z), center.z)
	var best_score := INF
	for i in samples:
		var c := center + Vector3(rng.randf_range(-radius, radius), 0, rng.randf_range(-radius, radius))
		var h := world.generated_height(c.x, c.z)
		if h < min_y:
			continue
		var slope := 0.0
		for o in [Vector2(2, 0), Vector2(-2, 0), Vector2(0, 2), Vector2(0, -2), Vector2(3, 3), Vector2(-3, -3)]:
			slope = maxf(slope, absf(world.generated_height(c.x + o.x, c.z + o.y) - h))
		var score := slope + c.distance_to(center) * 0.02
		if score < best_score:
			best_score = score
			best = Vector3(c.x, h, c.z)
	return best


func _send_pilgrims_to(_b: Beacon) -> void:
	guides.retarget()  # via any guide lanterns the player placed, then to the beacon


func _update_game(delta: float) -> void:
	# Navmesh must always cover everyone and their goal.
	var pts := PackedVector3Array()
	for p in pilgrims:
		if p.is_alive():
			pts.append(p.global_position)
	if current_beacon:
		pts.append(current_beacon.global_position)
	nav.cover(pts)

	_check_tips()
	_avalanche_cd -= delta
	hovered_pilgrim = null
	if spirit._hit:
		var bd := 3.0
		for p in pilgrims:
			var d: float = p.global_position.distance_to(spirit._hit_pos)
			if p.is_alive() and d < bd:
				bd = d
				hovered_pilgrim = p
	group_back = 0.0
	if current_beacon:
		for p in pilgrims:
			if p.is_alive() and not p.stuck and not p.is_in_group("stray"):
				group_back = maxf(group_back, p.flat_distance_to_target())
	echo = minf(echo_max, echo + delta * 0.9 * Engine.time_scale * diff(1.25, 1.0, 0.85) * (dangers.echo_factor() if dangers.is_inside_tree() else 1.0))  # the mountain slowly gathers its will

	# Strays: lone pilgrims waiting on the mountainside join when the group passes.
	for s in get_tree().get_nodes_in_group("stray"):
		var st := s as Pilgrim
		for p in pilgrims:
			if p != st and p.is_alive() and not p.is_in_group("stray") and p.global_position.distance_to(st.global_position) < 7.0:
				st.remove_from_group("stray")
				pilgrims.append(st)
				guides.retarget()
				hud.message("%s joins the climb." % st.display_name, 3.0)
				break

	# Shades of the Hush start hunting once the first beacon is lit.
	if beacons_lit > 0 and not _args.has("noshades"):
		_shade_t -= delta
		if _shade_t <= 0.0:
			# the climb gets harder: shades come sooner with every beacon lit
			_shade_t = rng.randf_range(30.0, 40.0) * maxf(0.4, 1.0 - 0.15 * (beacons_lit - 1))
			_spawn_shade()

	# After a beacon is lit and the singing is done, move on.
	if _sing_t >= 0.0:
		_sing_t -= delta
		if _sing_t < 0.0:
			_place_next_beacon(current_beacon.global_position)
			_place_strays()
			far.grass_near(current_beacon.global_position, 1200)
			if not _args.has("nofar"):
				far.build_around((beacons[-2].global_position + current_beacon.global_position) * 0.5)
			_send_pilgrims_to(current_beacon)
			_write_checkpoint()
			if current_beacon.kind == Beacon.Kind.CAIRN:
				hud.message("A new beacon wakes, higher up.", 3.0)
			else:
				hud.message("Far above, a %s wakes." % Beacon.KIND_NAMES[current_beacon.kind], 3.5)

	max_climb = maxf(max_climb, pilgrim_centroid().y - _base_y) if pilgrims_alive() > 0 else max_climb
	if pilgrims_alive() == 0:
		game_over = true
		SaveGame.erase()
		_save_best()
		hush.rate = 0.4
		hud.show_game_over()


func _check_tips() -> void:
	for p in pilgrims:
		if not p.is_alive():
			continue
		if p.stuck and p.marker.text == "?":
			hud.tip("stuck", "A pilgrim can't find a way.  Press 5 (Tunnel) and drag through the rock toward the beacon, or 3 (Bridge) and drag across a gap.")
		if p.stuck and p.marker.text == "!":
			hud.tip("refuse", "Their only way leads down into the Hush, so they refuse it.  Press 2 (Raise) to build higher ground, or Bridge over the low part.")
	if echo < 8.0:
		hud.tip("echo", "Out of Echo.  It slowly returns on its own, and each pilgrim who reaches a beacon gives some back.")
	if beacons_lit == 1:
		hud.tip("lit", "A beacon is lit: the Hush draws back a little.  Shades won't come near a lit beacon.")
	if not get_tree().get_nodes_in_group("shade").is_empty():
		hud.tip("shade", "A shade is climbing toward the lanterns.  Press 1 (Carve) and click right under it to throw it off, or roll a boulder onto it.")


func _spawn_shade() -> void:
	if get_tree().get_nodes_in_group("shade").size() >= mini(2 + beacons_lit, 5):
		return
	var c := pilgrim_centroid()
	var map := get_world_3d().navigation_map
	# Shades come from below: pick the lowest walkable ground near the group, out of sight.
	var best := Vector3.INF
	for i in 16:
		var a := rng.randf() * TAU
		var p := c + Vector3(cos(a), 0, sin(a)) * rng.randf_range(18.0, 40.0)
		p.y = hush.level
		var q := NavigationServer3D.map_get_closest_point(map, p)
		var d := Vector2(q.x - c.x, q.z - c.z).length()
		if d > 12.0 and d < 50.0 and q.y < c.y - 4.0 and (best == Vector3.INF or q.y < best.y):
			best = q
	if best == Vector3.INF:
		return
	var sh := Shade.new()
	sh.game = self
	sh.add_to_group("shade")
	add_child(sh)
	sh.global_position = best
	hud.message("Something stirs below.", 3.0)
	if _args.has("trace") or _args.has("bot"):
		print("SHADE spawned at %s (group at %s)" % [best, c])


func on_shade_crushed(_s: Node) -> void:
	shades_crushed += 1
	echo = minf(echo_max, echo + 15.0)
	hud.message("The mountain throws off a shade.", 3.0)


func _place_strays() -> void:
	# one stray waits somewhere between the group and the next beacon
	if current_beacon == null or rng.randf() > 0.7:
		return
	var a := pilgrim_centroid() if pilgrims_alive() > 0 else _spawn_point
	var b := current_beacon.global_position
	var p := a.lerp(b, rng.randf_range(0.35, 0.7))
	p = find_flat_site(p, 16.0, 16, hush.level + 12.0) + Vector3(0, 0.5, 0)
	var st := Pilgrim.new()
	st.setup(self, rng, _next_index)
	_next_index += 1
	add_child(st)
	st.global_position = p
	st.add_to_group("stray")
	st.arrived.connect(_on_pilgrim_arrived)
	st.lost.connect(_on_pilgrim_lost)


func _on_pilgrim_arrived(p: Pilgrim) -> void:
	if p.is_in_group("stray") or current_beacon == null:
		return
	echo = minf(echo_max, echo + 12.0)
	if p.role == Pilgrim.Role.ELDER:
		echo = minf(echo_max, echo + 15.0)  # the elder knows the old songs
	if not current_beacon.is_lit:
		current_beacon.light()
		audio.sfx("bell", -2.0)
		beacons_lit += 1
		_bot_last_d = -1.0
		echo = minf(echo_max, echo + 25.0)
		hush.rate += 0.012 * diff(0.75, 1.0, 1.25)
		if beacons_lit - 1 < STORY.size():
			get_tree().create_timer(4.8).timeout.connect(hud.message.bind(STORY[beacons_lit - 1], 7.0))
		match current_beacon.kind:
			Beacon.Kind.CROWN:
				hush.recede(30.0)
				audio.sfx("bell", 2.0, 0.5)
				hud.message("The Crown is lit.", 5.0)
				get_tree().create_timer(6.0).timeout.connect(_win)
			Beacon.Kind.DEEP_BELL:
				hush.recede(10.0)
				audio.sfx("bell", 0.0, 0.6)
				hud.message("The Deep Bell sounds. The Hush falls far back.", 4.5)
			Beacon.Kind.GATHERING:
				hush.recede(5.0)
				_gather_strays(2)
				hud.message("The Gathering Fire calls the lost out of the dark.", 4.5)
			_:
				hush.recede(5.0)
				hud.message("Beacon %d is lit. The Hush draws back." % beacons_lit, 4.0)
		_sing_t = 9.0


func toggle_halt() -> void:
	if not started or game_over:
		return
	halted = not halted
	hud.set_halted(halted)
	if halted:
		hud.message("The pilgrims wait. Shape their road, then press Space to send them.", 4.0)
		hud.tip("halt", "While they wait you can Carve, Raise, Bridge, Tunnel and place guide lanterns. The glowing dots show the route they'll take. The Hush keeps rising, so don't wait too long.")
	else:
		hud.message("They walk on.", 2.0)
		guides.retarget()


func _win() -> void:
	if victory:
		return
	victory = true
	game_over = true  # pauses the journey (Hush stops) until the player chooses
	hush.rate = 0.0
	max_climb = maxf(max_climb, pilgrim_centroid().y - _base_y)
	_save_best()
	hud.show_game_over(true)


## Keep climbing after the Crown: endless mode.
func continue_endless() -> void:
	if not victory or not game_over:
		return
	game_over = false
	hush.rate = 0.045 + 0.012 * beacons_lit
	hud.hide_game_over()
	hud.message("The pilgrimage goes on, into the unmapped peaks.", 5.0)


func _update_region(beacon_index: int) -> void:
	var r := mini(beacon_index / 3, REGIONS.size() - 1)
	if r == _region:
		return
	_region = r
	var reg: Array = REGIONS[r]
	if beacon_index > 0:
		hud.region_card(reg[0], reg[1])
	# the land itself changes mood: fog, sky, Hush and snow
	var tw := create_tween().set_parallel(true)
	tw.tween_property(env, "fog_light_color", reg[2], 8.0)
	tw.tween_property(env, "fog_density", reg[3], 8.0)
	var sky_mat := env.sky.sky_material as ShaderMaterial
	if sky_mat:
		var from: Color = sky_mat.get_shader_parameter("horizon") if sky_mat.get_shader_parameter("horizon") != null else Color(0.2, 0.23, 0.33)
		tw.tween_method(func(c: Color) -> void: sky_mat.set_shader_parameter("horizon", c), from, reg[4], 8.0)
	var hm := hush.surface.material_override as ShaderMaterial
	if hm:
		hm.set_shader_parameter("edge_color", reg[5])
	if weather and weather.snow:
		weather.snow.amount = int(2600 * float(reg[6]))
	if audio:
		audio.set_region(r)


func _gather_strays(n: int) -> void:
	var space := get_world_3d().direct_space_state
	for i in n:
		var a := rng.randf() * TAU
		var pos := current_beacon.global_position + Vector3(cos(a), 0, sin(a)) * rng.randf_range(4.0, 7.0)
		var g := world.ground_hit(pos.x, pos.z, space, pos.y + 20.0)
		if is_nan(g):
			g = world.generated_height(pos.x, pos.z)  # collision not streamed in here yet
		pos.y = g + 0.3
		var p := _add_pilgrim(pos)
		p.state = Pilgrim.State.SING
		Fx.burst(self, "ef_holy01.efkefc", pos + Vector3.UP, 0.2)


func _on_pilgrim_lost(p: Pilgrim) -> void:
	pilgrims.erase(p)
	if p.is_in_group("stray"):
		return
	pilgrims_lost += 1
	audio.sfx("quiet", -4.0)
	hud.message("%s has gone quiet." % p.display_name, 4.0)


const BEST_PATH := "user://hushward_best.cfg"


func _save_best() -> void:
	var cf := ConfigFile.new()
	cf.load(BEST_PATH)
	var prev_b := int(cf.get_value("best", "beacons", 0))
	var prev_c := float(cf.get_value("best", "climb", 0.0))
	best = {"beacons": prev_b, "climb": prev_c, "new": beacons_lit > prev_b or (beacons_lit == prev_b and max_climb > prev_c)}
	if best["new"]:
		cf.set_value("best", "beacons", beacons_lit)
		cf.set_value("best", "climb", max_climb)
		cf.save(BEST_PATH)


func spend_echo(amount: float) -> bool:
	if game_over or echo < amount:
		return false
	echo -= amount
	return true


## Raise/Smooth/Bridge can grow ground around a pilgrim's feet: lift anyone buried to the surface.
## Reads the voxels directly (collision is rebuilt a moment later, so a raycast would see old ground).
func unbury(center: Vector3, radius: float) -> void:
	for p in pilgrims:
		if not p.is_alive() or p.global_position.distance_to(center) > radius + 2.5:
			continue
		var base := p.global_position + Vector3.UP * 0.35
		if world.tool.get_voxel_f(Vector3i(base.floor())) >= -0.1:
			continue
		var y := base.y
		while y < base.y + radius * 2.0 + 4.0:
			y += 0.25
			if world.tool.get_voxel_f(Vector3i(Vector3(base.x, y, base.z).floor())) > 0.2:
				p.global_position.y = y + 0.1
				p.velocity = Vector3.ZERO
				p._fall_start_y = 0.0
				break


func on_terrain_edited(center: Vector3, radius: float) -> void:
	unbury(center, radius)
	# (avalanches are random events now, in dangers.gd: editing never triggers them)
	nav.notify_edit(center, radius)
	boulders.on_edit(center, radius)
	if not started:
		begin_journey()


func pilgrims_alive() -> int:
	var n := 0
	for p in pilgrims:
		if p.is_alive():
			n += 1
	return n


func pilgrim_centroid() -> Vector3:
	var c := Vector3.ZERO
	var n := 0
	for p in pilgrims:
		if p.is_alive():
			c += p.global_position
			n += 1
	return c / n if n > 0 else _spawn_point


func role_near(role: int, pos: Vector3, r: float, except: Node) -> bool:
	for p in pilgrims:
		if p != except and p.is_alive() and p.role == role and p.global_position.distance_to(pos) < r:
			return true
	return false


func lanterns_near(pos: Vector3, r: float, except: Node) -> int:
	var n := 0
	for p in pilgrims:
		if p != except and p.is_alive() and p.global_position.distance_to(pos) < r:
			n += 1
	if current_beacon and current_beacon.is_lit and current_beacon.global_position.distance_to(pos) < 20.0:
		n += 1
	return n


func _update_shader_params() -> void:
	var m := world.terrain.material_override as ShaderMaterial
	if m:
		m.set_shader_parameter("hush_level", hush.level)


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo:
		match (event as InputEventKey).keycode:
			KEY_ENTER:
				if _world_ready and not started:
					begin_journey()
			KEY_SPACE:
				if _world_ready and not started:
					begin_journey()
				elif started and not game_over:
					toggle_halt()
			KEY_C:
				if victory and game_over:
					continue_endless()
			KEY_L:
				if _world_ready and not started and SaveGame.exists():
					SaveGame.continue_run(get_tree())
			KEY_R:
				if game_over:
					get_tree().reload_current_scene()


# ---------------------------------------------------------------- test/screenshot harness
var _shots_taken := 0
func _handle_test_capture() -> void:
	var frames := int(_args.get("frames", "240"))
	if _frame == frames:
		if _args.has("cam"):
			var c: PackedStringArray = str(_args["cam"]).split(",")
			spirit.following = false
			spirit.yaw = float(c[0])
			spirit.pitch = float(c[1])
			spirit.distance = float(c[2])
			spirit.snap()
	if _frame == frames + 1:
		spirit.cursor.visible = false
		spirit.cursor.set_process(false)
	if _frame == frames + 30:
		if DisplayServer.get_name() != "headless":
			var img := get_viewport().get_texture().get_image()
			img.save_png(str(_args["shot"]))
		print("BOTSTATS actions=%d shades=%d crushed=%d progress=%.0fm stuck=%d" % [bot_actions, get_tree().get_nodes_in_group("shade").size(), shades_crushed, Vector2(pilgrim_centroid().x - _spawn_point.x, pilgrim_centroid().z - _spawn_point.z).length(), pilgrims.filter(func(p): return p.is_alive() and p.stuck).size()])
		print("SHOT saved %s  fps=%d echo=%d alive=%d lit=%d hush=%.1f navbakes=%d last_bake_ms=%d" % [
			_args["shot"], Engine.get_frames_per_second(), echo, pilgrims_alive(), beacons_lit,
			hush.level, nav.bake_count, nav.last_bake_ms])
		get_tree().quit()


var _tb: RigidBody3D
var _tb_start := Vector3.ZERO
func _test_boulder() -> void:
	if _frame == 60:
		var best_d := INF
		for b in get_tree().get_nodes_in_group("boulder"):
			var d := (b as Node3D).global_position.distance_to(_spawn_point)
			if d < best_d:
				best_d = d
				_tb = b
		if _tb == null:
			print("TEST boulder: none placed")
			return
		_tb_start = _tb.global_position
		var r: float = _tb.get_meta("radius")
		echo = 999.0
		for i in 3:
			world.dig(_tb_start + Vector3(0, -r - 0.5 - i, 0), 2.5)
		on_terrain_edited(_tb_start, 4.0)
		print("TEST boulder at %s r=%.1f frozen=%s count=%d" % [_tb_start, r, _tb.freeze, get_tree().get_nodes_in_group("boulder").size()])
	if _frame == 400 and is_instance_valid(_tb):
		print("TEST fx available=%s" % Fx.available())
		print("TEST boulder moved %.1f m, frozen=%s, now %s" % [_tb.global_position.distance_to(_tb_start), _tb.freeze, _tb.global_position])


# ---------------------------------------------------------------- test bot
## --bot: plays like a simple player. When every pilgrim is stuck, it bridges from the closest
## reachable point toward the beacon with the real Bridge tool (paying Echo). Proves solvability.
var _bot_t := 0.0
var bot_actions := 0
var _bot_last_d := -1.0
var _bot_swing := 0
func _bot(delta: float) -> void:
	_bot_t -= delta
	if _bot_t > 0.0 or not started or game_over or current_beacon == null or current_beacon.is_lit:
		return
	_bot_t = 3.0
	for sh in get_tree().get_nodes_in_group("shade"):
		if not sh.dying and pilgrims.any(func(p): return p.is_alive() and p.global_position.distance_to(sh.global_position) < 8.0):
			if spend_echo(3.0):
				spirit._hit_pos = (sh as Node3D).global_position
				spirit._hit_normal = Vector3.UP
				world.dig(spirit._hit_pos - Vector3(0, 1.0, 0), 2.5)
				for s2 in get_tree().get_nodes_in_group("shade"):
					if (s2 as Node3D).global_position.distance_to(spirit._hit_pos) < 4.0:
						on_shade_crushed(s2)
						s2.dissolve()
				print("BOT defends against a shade at %s" % spirit._hit_pos)
				return
	var alive := pilgrims.filter(func(p): return p.is_alive())
	if alive.is_empty() or alive.filter(func(p): return p.stuck).size() * 2 < alive.size():
		return  # act when most are stuck
	var lead: Pilgrim = alive.filter(func(p): return p.stuck)[0]
	var a: Vector3 = lead.agent.get_final_position() - Vector3(0, 0.6, 0)
	var goal: Vector3 = current_beacon.global_position
	var d_now := Vector2(a.x - goal.x, a.z - goal.z).length()
	# Did the last action help? If not, swing the direction for the next try.
	if _bot_last_d >= 0.0 and d_now > _bot_last_d - 1.5:
		_bot_swing += 1
	else:
		_bot_swing = 0
	_bot_last_d = d_now
	var swings := [0.0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5]
	var ang: float = swings[_bot_swing % swings.size()]
	var flat := Vector3(goal.x - a.x, 0, goal.z - a.z).normalized().rotated(Vector3.UP, ang)
	var dist := minf(d_now, 18.0)
	var end := a + flat * dist
	end.y = clampf(goal.y, a.y - dist * 0.5, a.y + dist * 0.5)
	# Rock along the way -> tunnel; air -> bridge.
	var solid := 0
	for i in 9:
		var p := a.lerp(end, (i + 1) / 10.0) + Vector3(0, 1.2, 0)
		if world.tool.get_voxel_f(Vector3i(p.floor())) < 0.0:
			solid += 1
	var before := echo
	var kind := "tunnel" if solid >= 3 else "bridge"
	if kind == "tunnel":
		spirit.do_tunnel(a, end)
	else:
		spirit._do_bridge(a, end)
	bot_actions += 1
	print("BOT %s #%d swing=%.1f %s -> %s (echo %.0f -> %.0f) d=%.1f" % [kind, bot_actions, ang, a, end, before, echo, d_now])


# ---------------------------------------------------------------- path stats (--pathstats; web/PC comparison)
## Sampled every 0.5 s of game time: seconds with most pilgrims stuck, pilgrim-seconds stuck, metres walked
## and gained toward / lost from each pilgrim's target, the group's closest approach to the first beacon and
## when beacons were lit. Same numbers as web/scripts/path-test.mjs. --pathpos also prints the tracks.
var _ps_acc := 0.0
var _ps_t := 0.0
var _ps_major := 0.0
var _ps_any := 0.0
var _ps_min_d := INF
var _ps_d0 := -1.0
var _ps_lit := []
var _ps_prev := {}
var _ps_toward := 0.0
var _ps_away := 0.0
var _ps_walked := 0.0
func _path_stats(delta: float) -> void:
	_ps_acc += delta
	_ps_t += delta
	if _ps_acc < 0.5:
		return
	_ps_acc = 0.0
	var al := pilgrims.filter(func(p): return p.is_alive())
	var st := al.filter(func(p): return p.stuck).size()
	if al.size() > 0 and st * 2 >= al.size():
		_ps_major += 0.5
	_ps_any += 0.5 * st
	if _ps_lit.size() < beacons_lit:
		_ps_lit.append(snappedf(_ps_t, 0.5))
	for p in al:
		var key: int = p.get_instance_id()
		var d2: float = p.flat_distance_to_target()
		var prev: Array = _ps_prev.get(key, [])
		if prev.size() == 3 and (prev[2] as Vector3).is_equal_approx(p.target):
			var dd: float = prev[0] - d2
			if dd > 0.0:
				_ps_toward += dd
			else:
				_ps_away -= dd
			_ps_walked += Vector2(p.global_position.x - (prev[1] as Vector3).x, p.global_position.z - (prev[1] as Vector3).z).length()
		_ps_prev[key] = [d2, p.global_position, p.target]
		if _args.has("pathpos"):
			print("PSPOS %s %.1f %.1f %d" % [p.display_name, p.global_position.x, p.global_position.z, 1 if p.stuck else 0])
	if _args.has("pathpos") and current_beacon != null:
		print("PSBEACON %.1f %.1f" % [current_beacon.global_position.x, current_beacon.global_position.z])
	if beacons_lit == 0 and current_beacon != null:
		var c := pilgrim_centroid()
		var d := Vector2(c.x - current_beacon.global_position.x, c.z - current_beacon.global_position.z).length()
		if _ps_d0 < 0.0:
			_ps_d0 = d
		_ps_min_d = minf(_ps_min_d, d)
	if int(_ps_t * 2.0) % 60 == 0:
		print("PATHSTATS t=%.0f major_stuck=%.1f pilgrim_stuck_s=%.1f alive=%d lit=%d lit_at=%s b1_d0=%.1f b1_min_d=%.1f stuck_now=%d actions=%d walked=%.0f toward=%.0f away=%.0f" % [_ps_t, _ps_major, _ps_any, al.size(), beacons_lit, str(_ps_lit), _ps_d0, _ps_min_d, st, bot_actions, _ps_walked, _ps_toward, _ps_away])
