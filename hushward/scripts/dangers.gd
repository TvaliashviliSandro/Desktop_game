class_name Dangers
extends Node3D
## Expansion 2: the mountain fights back.
##  - Hush surges: a warning, then the Hush swells several metres fast and sinks back partway.
##  - Blizzards (Pale Steps and up): sideways snow, thick fog, wind; pilgrims slow down and Echo
##    regenerates at half speed.
##  - Crumbling ledges: cracked spots on the route collapse into a pit if pilgrims linger on them.
##    Raise the ground on one before they get there to shore it up.

var game: Node
var rng := RandomNumberGenerator.new()
var storm := 0.0          # 0..1 current blizzard strength (eased)
var _storm_target := 0.0
var _storm_t := 0.0       # time left in the current storm
var _next_storm := 120.0
var _next_surge := 75.0
var _surge_warn := -1.0
var ledges: Array[Node3D] = []
var _next_avalanche := 70.0
var _avalanche_warn := -1.0


func _ready() -> void:
	rng.seed = 5150


## Pilgrims walk slower in a blizzard; Echo regenerates slower.
func speed_factor() -> float:
	return 1.0 - game.diff(0.15, 0.3, 0.4) * storm


func echo_factor() -> float:
	return 1.0 - 0.5 * storm


func _process(delta: float) -> void:
	if game == null or not game.started or game.game_over:
		return
	_update_surges(delta)
	_update_storm(delta)
	_update_ledges(delta)
	_update_avalanches(delta)
	_update_test_storm()
	_update_gusts(delta)
	_update_lightning(delta)


func _physics_process(delta: float) -> void:
	if game == null or not game.started or game.game_over:
		return
	_push_gust(delta)


# ------------------------------------------------------------------ avalanches
## From the Pale Steps up, now and then the snowpack lets go above the group: a warning rumble,
## then boulders roll down from uphill. (Never caused by the player's edits.)
func _update_avalanches(delta: float) -> void:
	if game._region < 1:
		return
	if _avalanche_warn >= 0.0:
		_avalanche_warn -= delta
		if _avalanche_warn < 0.0:
			var c: Vector3 = game.pilgrim_centroid()
			var uphill := c + Vector3(rng.randf_range(-8, 8), 0, -rng.randf_range(14, 22))  # the range climbs toward -Z
			game.boulders.avalanche(uphill, int(round((3 + game._region) * game.diff(0.6, 1.0, 1.3))))
			game.hud.message("Stones are falling!", 3.0)
		return
	_next_avalanche -= delta
	if _next_avalanche <= 0.0:
		_next_avalanche = rng.randf_range(60.0, 100.0) * game.diff(1.5, 1.0, 0.75)
		_avalanche_warn = 4.0
		game.audio.sfx("rumble", 0.0, 0.5)
		game.hud.message("The mountain groans above...", 3.5)


# ------------------------------------------------------------------ surges
func _update_surges(delta: float) -> void:
	if game.beacons_lit < 1:
		return
	if _surge_warn >= 0.0:
		_surge_warn -= delta
		if _surge_warn < 0.0:
			var h: float = (6.0 + 1.5 * game.beacons_lit) * game.diff(0.6, 1.0, 1.3)
			game.hush.surge(h, 7.0)
			game.audio.sfx("quiet", -2.0, 0.5)
			game.hud.message("The Hush surges!", 3.0)
		return
	_next_surge -= delta
	if _next_surge <= 0.0:
		_next_surge = rng.randf_range(80.0, 120.0) * maxf(0.55, 1.0 - 0.06 * game.beacons_lit)
		_surge_warn = 7.0
		game.hud.message("The Hush gathers itself below...", 4.5)
		game.hud.tip("surge", "A Hush surge is coming: in a few seconds the fog will swell several metres, then sink back partway. Get the pilgrims to higher ground, or Raise the ground under them.")


# ------------------------------------------------------------------ blizzards
func _update_storm(delta: float) -> void:
	if game._region >= 1:
		if _storm_t > 0.0:
			_storm_t -= delta
			if _storm_t <= 0.0:
				_storm_target = 0.0
				game.hud.message("The storm passes.", 3.0)
		else:
			_next_storm -= delta
			if _next_storm <= 0.0:
				_next_storm = rng.randf_range(100.0, 160.0)
				_storm_t = rng.randf_range(30.0, 45.0)
				_storm_target = 1.0
				game.hud.message("A blizzard rolls down from the peaks.", 4.0)
				game.hud.tip("storm", "Blizzard: the pilgrims walk slower and Echo returns at half speed until it passes. Shelter them in a tunnel or keep them moving on easy ground.")
	storm = move_toward(storm, _storm_target, delta / 6.0)
	_apply_storm_look()


var _base_fog := -1.0
func _apply_storm_look() -> void:
	var env: Environment = game.env
	if _base_fog < 0.0 or (storm == 0.0 and _storm_target == 0.0):
		_base_fog = env.fog_density  # follows the region's own fog when calm
	if storm > 0.0:
		env.fog_density = _base_fog * (1.0 + 3.5 * storm)
	var w: Node = game.weather
	if w and w.snow:
		var s: CPUParticles3D = w.snow
		s.direction = Vector3(0.3 + 2.6 * storm, -1.0, 0.1 + 0.8 * storm)
		s.initial_velocity_min = 1.2 + 6.0 * storm
		s.initial_velocity_max = 2.2 + 9.0 * storm
		s.gravity = Vector3(0.25 + 5.0 * storm, -0.35, 0.1 + 1.5 * storm)
	if game.audio and game.audio.wind:
		game.audio.wind.pitch_scale = 1.0 + 0.35 * storm
		game.audio.wind.volume_db += 0.0  # volume is driven in audio.gd; pitch carries the howl


# ------------------------------------------------------------------ crumbling ledges
## Place a few weak spots along the group's route to the new beacon.
func scatter_ledges(from: Vector3, to: Vector3) -> void:
	if game.beacons.size() < 2:
		return  # not on the first, gentle leg
	var n := mini(1 + game.beacons.size() / 3, 3)
	var map := get_world_3d().navigation_map
	var path := NavigationServer3D.map_get_path(map, from, to, true)
	for i in n:
		var p: Vector3
		if path.size() > 4:
			p = path[rng.randi_range(path.size() / 4, path.size() * 3 / 4)]
		else:
			p = from.lerp(to, rng.randf_range(0.3, 0.7))
			p.y = game.world.generated_height(p.x, p.z)
		_make_ledge(p)


func _make_ledge(p: Vector3) -> void:
	var l := Node3D.new()
	l.set_meta("t", 0.0)
	add_child(l)
	l.global_position = p
	var d := Decal.new()
	d.size = Vector3(5, 4, 5)
	d.texture_albedo = _crack_texture()
	d.modulate = Color(0.12, 0.1, 0.09)
	l.add_child(d)
	var dust := CPUParticles3D.new()
	dust.amount = 24
	dust.lifetime = 1.8
	dust.emission_shape = CPUParticles3D.EMISSION_SHAPE_SPHERE
	dust.emission_sphere_radius = 1.8
	dust.direction = Vector3.UP
	dust.spread = 60.0
	dust.initial_velocity_min = 0.2
	dust.initial_velocity_max = 0.6
	dust.gravity = Vector3(0, -0.6, 0)
	dust.scale_amount_min = 0.5
	dust.scale_amount_max = 1.2
	var q := QuadMesh.new()
	q.size = Vector2(0.12, 0.12)
	var m := StandardMaterial3D.new()
	m.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.albedo_color = Color(0.55, 0.5, 0.45, 0.5)
	q.material = m
	dust.mesh = q
	l.add_child(dust)
	ledges.append(l)


var _crack_tex: ImageTexture
func _crack_texture() -> ImageTexture:
	if _crack_tex:
		return _crack_tex
	var size := 128
	var img := Image.create_empty(size, size, false, Image.FORMAT_RGBA8)
	img.fill(Color(0, 0, 0, 0))
	var r := RandomNumberGenerator.new()
	r.seed = 77
	for k in 9:  # jagged cracks radiating from the centre
		var pos := Vector2(size / 2.0, size / 2.0)
		var ang := TAU * k / 9.0 + r.randf_range(-0.3, 0.3)
		for step in 60:
			ang += r.randf_range(-0.45, 0.45)
			pos += Vector2(cos(ang), sin(ang)) * 1.0
			var w := 2 if step < 20 else 1
			for dx in range(-w, w + 1):
				for dy in range(-w, w + 1):
					var x := int(pos.x) + dx
					var y := int(pos.y) + dy
					if x >= 0 and y >= 0 and x < size and y < size:
						img.set_pixel(x, y, Color(1, 1, 1, 0.9 * (1.0 - step / 60.0)))
	img.generate_mipmaps()
	_crack_tex = ImageTexture.create_from_image(img)
	return _crack_tex


func _update_ledges(delta: float) -> void:
	for l in ledges.duplicate():
		if not is_instance_valid(l):
			ledges.erase(l)
			continue
		var weight := 0  # how many pilgrims are standing on it
		for p in game.pilgrims:
			if p.is_alive() and Vector2(p.global_position.x - l.global_position.x, p.global_position.z - l.global_position.z).length() < 2.6:
				weight += 1
		if weight > 0:
			var t: float = l.get_meta("t") + delta * weight
			l.set_meta("t", t)
			if t > 2.0 and not l.has_meta("warned"):
				l.set_meta("warned", true)
				game.hud.message("The ledge is cracking!", 2.0)
				game.audio.sfx("rumble", -6.0, 1.4)
				game.hud.tip("ledge", "Cracked ledges collapse if pilgrims linger on them. Raise the ground on a cracked spot before they reach it to shore it up.")
			if t > 5.0 * game.diff(1.6, 1.0, 0.8):
				_collapse(l)
		else:
			l.set_meta("t", maxf(0.0, l.get_meta("t") - delta * 0.5))


func _collapse(l: Node3D) -> void:
	ledges.erase(l)
	var p := l.global_position
	game.world.dig(p + Vector3(0, -1.6, 0), 3.2)
	game.audio.sfx("rumble", 0.0, 0.7)
	Fx.burst(game, "ef_parts_hit01.efkefc", p, 0.15)
	game.hud.message("The ledge gives way!", 3.0)
	game.on_terrain_edited(p, 4.0)
	l.queue_free()


## The player raised ground near a weak spot: it's shored up and safe.
func on_edit(center: Vector3, radius: float, raised: bool) -> void:
	if not raised:
		return
	for l in ledges.duplicate():
		if l.global_position.distance_to(center) < radius + 2.0:
			ledges.erase(l)
			game.hud.message("Ledge shored up.", 2.0)
			var tw: Tween = l.create_tween()
			tw.tween_property(l, "scale", Vector3(0.01, 0.01, 0.01), 0.6)
			tw.tween_callback(l.queue_free)


# ------------------------------------------------------------------ wind gusts (T2-08)
## In a strong blizzard, gusts shove the pilgrims downwind (+X/+Z, the way the snow blows) for a
## moment. A pilgrim with solid ground within 2 m on the windward side at chest height is sheltered.
const WIND_DIR := Vector3(0.95, 0.0, 0.31)
const GUST_SPEED := 3.0
var _next_gust := 8.0
var _gust_t := 0.0
var _gust_warned := false
var gusts := 0


func _update_gusts(delta: float) -> void:
	if storm <= 0.6:
		_gust_t = 0.0
		return
	_next_gust -= delta
	if _next_gust <= 0.0:
		_next_gust = rng.randf_range(6.0, 12.0) * game.diff(1.4, 1.0, 0.8)
		_gust_t = 0.9
		gusts += 1
		game.audio.sfx("grind", -10.0, 0.45)
		if not _gust_warned:
			_gust_warned = true
			game.hud.message("Gusts! Raise a wall on the windward side to shelter them.", 4.0)
		if _test_storm:
			print("TEST gust %d sheltered=%d" % [gusts, _count_sheltered()])


func _push_gust(delta: float) -> void:
	if _gust_t <= 0.0:
		return
	_gust_t -= delta
	var dir := WIND_DIR.normalized()
	# the pilgrims' own steering pulls velocity back toward where they want to go at ~8/s; adding
	# this much each tick holds them ~GUST_SPEED m/s off course while the gust lasts
	var k: float = clampf(delta * 8.0, 0.0, 1.0) * GUST_SPEED * game.diff(0.7, 1.0, 1.2) * storm
	for p in game.pilgrims:
		if is_instance_valid(p) and p.is_alive() and not game.halted and not sheltered(p):
			p.velocity += dir * k


func sheltered(p: Node3D) -> bool:
	var space := get_world_3d().direct_space_state
	var from := p.global_position + Vector3(0, 1.1, 0)
	var q := PhysicsRayQueryParameters3D.create(from, from - WIND_DIR.normalized() * 2.0, 1)
	q.exclude = [(p as CollisionObject3D).get_rid()]
	return not space.intersect_ray(q).is_empty()


func _count_sheltered() -> int:
	var n := 0
	for p in game.pilgrims:
		if is_instance_valid(p) and p.is_alive() and sheltered(p):
			n += 1
	return n


# ------------------------------------------------------------------ lightning (T2-09)
## In storms from region 2 up, lightning strikes the highest ground within 25 m of the group.
var _next_bolt := 12.0
var strikes := 0
var _flash: DirectionalLight3D
var _scorch_tex: ImageTexture


func _update_lightning(delta: float) -> void:
	if game._region < 2 or storm <= 0.6:
		return
	_next_bolt -= delta
	if _next_bolt > 0.0:
		return
	_next_bolt = rng.randf_range(15.0, 30.0) * game.diff(1.6, 1.0, 0.7)
	var c: Vector3 = game.pilgrim_centroid()
	var space := get_world_3d().direct_space_state
	var best := Vector3(c.x, -INF, c.z)
	for i in 28:
		var a := rng.randf() * TAU
		var r := sqrt(rng.randf()) * 25.0
		var x := c.x + cos(a) * r
		var z := c.z + sin(a) * r
		var y: float = game.world.ground_hit(x, z, space)
		if is_nan(y):
			y = game.world.generated_height(x, z)
		if y > best.y:
			best = Vector3(x, y, z)
	# the group itself counts as "ground" too: a pilgrim standing on the top is the top
	for p in game.pilgrims:
		if is_instance_valid(p) and p.is_alive() and p.global_position.distance_to(c) < 25.0 and p.global_position.y + 0.5 > best.y:
			best = p.global_position
	if _test_storm and strikes == 1:
		for p in game.pilgrims:
			if is_instance_valid(p) and p.is_alive():
				best = p.global_position  # test: make sure a strike on a pilgrim works
				break
	strike(best)


func strike(at: Vector3) -> void:
	strikes += 1
	game.hud.tip("lightning", "Lightning strikes the highest ground near the group: don't let them camp on summits.")
	_bolt_visual(at)
	_scorch(at)
	if _flash == null:
		_flash = DirectionalLight3D.new()
		_flash.light_color = Color(0.85, 0.9, 1.0)
		_flash.shadow_enabled = false
		_flash.light_energy = 0.0
		_flash.rotation = Vector3(-1.2, 0.4, 0)
		add_child(_flash)
	var env: Environment = game.env
	var amb := env.ambient_light_energy
	var tw := create_tween()
	tw.tween_property(_flash, "light_energy", 3.5, 0.03)
	tw.parallel().tween_property(env, "ambient_light_energy", amb + 2.5, 0.03)
	tw.tween_property(_flash, "light_energy", 0.4, 0.06)
	tw.tween_property(_flash, "light_energy", 2.5, 0.03)
	tw.tween_property(_flash, "light_energy", 0.0, 0.15)
	tw.parallel().tween_property(env, "ambient_light_energy", amb, 0.15)
	get_tree().create_timer(0.5).timeout.connect(func() -> void:
		if is_instance_valid(game) and game.audio:
			game.audio.sfx("rumble", 2.0, 0.45))
	var hit := 0
	for p in game.pilgrims:
		if is_instance_valid(p) and p.is_alive() and Vector2(p.global_position.x - at.x, p.global_position.z - at.z).length() < 3.0:
			p.struck(Vector3(0, 6, 0))
			hit += 1
	if hit > 0:
		game.hud.message("Lightning! %d pilgrim%s thrown down." % [hit, "" if hit == 1 else "s"], 3.0)
	print("%sLIGHTNING strike %d at %s hit=%d" % ["TEST " if _test_storm else "", strikes, at, hit])


func _bolt_visual(at: Vector3) -> void:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var p := at + Vector3(rng.randf_range(-6, 6), 60.0, rng.randf_range(-6, 6))
	var segs := 14
	for i in segs:
		var t := float(i + 1) / segs
		var q := p.lerp(at, 1.0 / (segs - i)) + (Vector3(rng.randf_range(-1.6, 1.6), 0, rng.randf_range(-1.6, 1.6)) if i < segs - 1 else Vector3.ZERO)
		var w := 0.25 * (1.2 - t * 0.6)
		for axis in [Vector3(w, 0, 0), Vector3(0, 0, w)]:
			st.add_vertex(p - axis)
			st.add_vertex(p + axis)
			st.add_vertex(q + axis)
			st.add_vertex(p - axis)
			st.add_vertex(q + axis)
			st.add_vertex(q - axis)
		p = q
	var mi := MeshInstance3D.new()
	mi.mesh = st.commit()
	var m := StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	m.albedo_color = Color(0.9, 0.95, 1.0)
	m.disable_fog = true
	mi.material_override = m
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(mi)
	var l := OmniLight3D.new()
	l.light_color = Color(0.8, 0.88, 1.0)
	l.omni_range = 35.0
	l.light_energy = 14.0
	l.position = at + Vector3(0, 3, 0)
	add_child(l)
	var tw := create_tween()
	tw.tween_interval(0.15)
	tw.tween_property(l, "light_energy", 0.0, 0.2)
	tw.tween_callback(mi.queue_free)
	tw.tween_callback(l.queue_free)


## A glowing scar: bright orange-white at first, cooling to a dark burn over a minute.
func _scorch(at: Vector3) -> void:
	var d := Decal.new()
	d.size = Vector3(3.5, 3.0, 3.5)
	d.texture_albedo = _scorch_texture()
	d.texture_emission = _scorch_texture()
	d.emission_energy = 4.0
	d.modulate = Color(1.0, 0.65, 0.35)
	add_child(d)
	d.global_position = at
	var glow := OmniLight3D.new()
	glow.light_color = Color(1.0, 0.5, 0.2)
	glow.omni_range = 4.0
	glow.light_energy = 1.6
	glow.position = Vector3(0, 0.5, 0)
	d.add_child(glow)
	var tw := d.create_tween().set_parallel(true)
	tw.tween_property(d, "emission_energy", 0.25, 40.0)
	tw.tween_property(d, "modulate", Color(0.25, 0.18, 0.15), 40.0)
	tw.tween_property(glow, "light_energy", 0.0, 40.0)


func _scorch_texture() -> ImageTexture:
	if _scorch_tex:
		return _scorch_tex
	var size := 96
	var img := Image.create_empty(size, size, false, Image.FORMAT_RGBA8)
	var r := RandomNumberGenerator.new()
	r.seed = 31
	var noise := FastNoiseLite.new()
	noise.seed = 31
	noise.frequency = 0.09
	for y in size:
		for x in size:
			var v := Vector2(x - size / 2.0, y - size / 2.0)
			var d := v.length() / (size / 2.0)
			var n := noise.get_noise_2d(x, y) * 0.35
			var a := clampf(1.0 - (d + n) * 1.2, 0.0, 1.0)
			# streaks radiating out
			var ang := v.angle()
			a = maxf(a, clampf(0.6 - d, 0.0, 1.0) * pow(absf(sin(ang * 7.0 + n * 6.0)), 6.0))
			img.set_pixel(x, y, Color(1, 1, 1, a))
	img.generate_mipmaps()
	_scorch_tex = ImageTexture.create_from_image(img)
	return _scorch_tex


# ------------------------------------------------------------------ test hook: --test-storm
var _test_storm := false
var _test_armed := false
func _update_test_storm() -> void:
	if _test_armed or not game._args.has("test-storm"):
		return
	_test_armed = true
	_test_storm = true
	game._region = 2
	_storm_target = 1.0
	storm = 1.0
	_storm_t = 9999.0
	_next_gust = 1.0
	_next_bolt = 3.0
	print("TEST storm armed region=2 storm=1")
