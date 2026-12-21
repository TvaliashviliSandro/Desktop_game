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
