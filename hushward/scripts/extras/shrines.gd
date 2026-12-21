extends Node3D
## T2-01 Echo shrines: when a new beacon appears, 1-2 small glowing standing stones rise 8-20 m off
## the straight line from the group to the beacon. A living pilgrim who comes within 2.5 m wakes it:
## +40 Echo, a high bell, and the stone goes dark. Use guide lanterns to route pilgrims past them.

var game: Node
var shrines: Array[Node3D] = []
var _last_beacon: Node = null
var _rng := RandomNumberGenerator.new()
var _t := 0.0
var _mesh: ArrayMesh

const REWARD := 40.0
const TOUCH := 2.5


func setup() -> void:
	_rng.seed = 4242
	_mesh = _stone_mesh()


func _process(delta: float) -> void:
	if game == null or not game.started:
		return
	_t += delta
	if game.current_beacon != _last_beacon and is_instance_valid(game.current_beacon):
		_last_beacon = game.current_beacon
		_place_for(game.current_beacon.global_position)
	var space := get_world_3d().direct_space_state
	for s in shrines.duplicate():
		if not is_instance_valid(s):
			shrines.erase(s)
			continue
		var light: OmniLight3D = s.get_meta("light")
		var ph: float = s.get_meta("phase")
		var k := 0.5 + 0.5 * sin(_t * 1.6 + ph)
		light.light_energy = 2.0 + 2.0 * k
		(s.get_meta("mat") as StandardMaterial3D).emission_energy_multiplier = 0.35 + 0.6 * k
		# settle onto the live ground once its collision has loaded (player edits move it)
		if not s.get_meta("settled"):
			var g: float = game.world.ground_hit(s.global_position.x, s.global_position.z, space, s.global_position.y + 6.0)
			if not is_nan(g):
				s.global_position.y = g - 0.15
				s.set_meta("settled", true)
		if game.game_over:
			continue
		for p in game.pilgrims:
			if is_instance_valid(p) and p.is_alive() and p.global_position.distance_to(s.global_position + Vector3(0, 0.6, 0)) < TOUCH:
				_wake(s)
				break


func _place_for(beacon_pos: Vector3) -> void:
	var from: Vector3 = game.pilgrim_centroid()
	var line := Vector3(beacon_pos.x - from.x, 0, beacon_pos.z - from.z)
	if line.length() < 10.0:
		return
	var dir := line.normalized()
	var side := Vector3(-dir.z, 0, dir.x)
	var n := 1 if _rng.randf() < 0.45 else 2
	var force_near: bool = game._args.has("test-shrine")
	for i in n:
		var best := Vector3.INF
		var best_score := INF
		var sgn := 1.0 if (i == 0) == (_rng.randf() < 0.5) else -1.0
		for tries in 10:
			var t := _rng.randf_range(0.25, 0.75)
			var off := _rng.randf_range(8.0, 20.0) * sgn
			var c := from + line * t + side * off
			var y: float = game.world.generated_height(c.x, c.z)
			var slope := absf(game.world.generated_height(c.x + 1.5, c.z) - y) + absf(game.world.generated_height(c.x, c.z + 1.5) - y)
			var score := slope + absf(y - lerpf(from.y, beacon_pos.y, t)) * 0.15  # not up a cliff
			if score < best_score:
				best_score = score
				best = Vector3(c.x, y, c.z)
		if force_near and i == 0:
			best = from + dir * 6.0 + side * 3.0
			best.y = game.world.generated_height(best.x, best.z)
		if best != Vector3.INF:
			_make_shrine(best)
	if game._args.has("test-shrine"):
		print("TEST shrines placed %d near %s" % [n, from])


func _make_shrine(p: Vector3) -> void:
	var s := Node3D.new()
	add_child(s)
	s.global_position = p - Vector3(0, 0.15, 0)
	s.rotation.y = _rng.randf() * TAU
	var mi := MeshInstance3D.new()
	mi.mesh = _mesh
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.28, 0.32, 0.38)
	m.roughness = 0.85
	m.emission_enabled = true
	m.emission = Color(0.35, 0.7, 1.0)
	m.emission_energy_multiplier = 0.6
	mi.material_override = m
	s.add_child(mi)
	var l := OmniLight3D.new()
	l.light_color = Color(0.45, 0.75, 1.0)
	l.omni_range = 9.0
	l.light_energy = 2.0
	l.position = Vector3(0, 1.4, 0)
	s.add_child(l)
	s.set_meta("light", l)
	s.set_meta("mat", m)
	s.set_meta("phase", _rng.randf() * TAU)
	s.set_meta("settled", false)
	shrines.append(s)


func _wake(s: Node3D) -> void:
	shrines.erase(s)
	game.echo = minf(game.echo + REWARD, game.echo_max)
	game.audio.sfx("bell", -4.0, 1.8)
	game.hud.message("An Echo shrine sings: +40 Echo", 3.0)
	game.hud.tip("shrine", "Echo shrines glow off the path. Place a guide lantern by one to lead the pilgrims past it.")
	var l: OmniLight3D = s.get_meta("light")
	var m: StandardMaterial3D = s.get_meta("mat")
	var tw := s.create_tween().set_parallel(true)
	tw.tween_property(l, "light_energy", 6.0, 0.15)
	tw.chain().tween_property(l, "light_energy", 0.0, 1.5)
	tw.parallel().tween_property(m, "emission_energy_multiplier", 0.0, 1.5)
	tw.parallel().tween_property(m, "albedo_color", Color(0.16, 0.16, 0.17), 1.5)
	print("SHRINE woken echo=%d" % game.echo)


## A rough, slightly leaning standing stone: a tapered 6-sided prism with jittered vertices,
## plus a carved glowing band (emission covers the whole stone; the pulse makes it breathe).
func _stone_mesh() -> ArrayMesh:
	var r := RandomNumberGenerator.new()
	r.seed = 99
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var sides := 6
	var rings := [[0.0, 0.42], [0.7, 0.38], [1.3, 0.3], [1.75, 0.16], [1.9, 0.02]]
	var pts := []
	for ring in rings:
		var row := []
		for i in sides:
			var a := TAU * i / sides
			var rad: float = ring[1] * r.randf_range(0.8, 1.15)
			row.append(Vector3(cos(a) * rad * 1.25, ring[0], sin(a) * rad * 0.8) + Vector3(ring[0] * 0.08, 0, 0))
		pts.append(row)
	for j in pts.size() - 1:
		for i in sides:
			var a: Vector3 = pts[j][i]
			var b: Vector3 = pts[j][(i + 1) % sides]
			var c: Vector3 = pts[j + 1][(i + 1) % sides]
			var d: Vector3 = pts[j + 1][i]
			for v in [a, b, c, a, c, d]:
				st.add_vertex(v)
	st.generate_normals()
	return st.commit()
