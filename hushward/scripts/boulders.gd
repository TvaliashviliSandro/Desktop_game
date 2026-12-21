class_name Boulders
extends Node3D
## Loose boulders resting on the slopes. Jolt rigid bodies, frozen until the ground under them
## is carved away (or a shaping edit shakes them), then they roll. A rolling boulder knocks the
## light out of any pilgrim it hits, and a settled one blocks paths (it is baked into the navmesh).

const PER_BEACON := 14

var game: Node
var rng := RandomNumberGenerator.new()


func _ready() -> void:
	rng.seed = 99173


## Scatter boulders on steep-ish ground between two points (the next leg of the climb).
func scatter(a: Vector3, b: Vector3) -> void:
	var placed := 0
	for i in PER_BEACON * 4:
		if placed >= PER_BEACON:
			break
		var p := a.lerp(b, rng.randf()) + Vector3(rng.randf_range(-30, 30), 0, rng.randf_range(-12, 12))
		var h: float = game.world.generated_height(p.x, p.z)
		var hx: float = game.world.generated_height(p.x + 2.0, p.z)
		var hz: float = game.world.generated_height(p.x, p.z + 2.0)
		var slope := maxf(absf(hx - h), absf(hz - h)) / 2.0
		if slope < 0.35 or slope > 1.4:
			continue  # boulders sit on slopes, above the danger, not on cliffs
		if h < game.hush_level + 6.0:
			continue
		if Vector2(p.x - a.x, p.z - a.z).length() < 45.0 or Vector2(p.x - b.x, p.z - b.z).length() < 20.0:
			continue  # never block the camp or the beacon itself
		_spawn(Vector3(p.x, h, p.z), rng.randf_range(0.8, 1.9))
		placed += 1


func _spawn(ground: Vector3, r: float) -> RigidBody3D:
	var rb := RigidBody3D.new()
	rb.add_to_group("boulder")
	rb.collision_layer = 4
	rb.collision_mask = 1 | 2 | 4
	rb.mass = r * r * r * 900.0
	rb.freeze = true
	rb.freeze_mode = RigidBody3D.FREEZE_MODE_STATIC
	rb.contact_monitor = true
	rb.max_contacts_reported = 4
	rb.continuous_cd = true
	var pm := PhysicsMaterial.new()
	pm.friction = 0.9
	pm.bounce = 0.15
	rb.physics_material_override = pm
	var cs := CollisionShape3D.new()
	var sh := SphereShape3D.new()
	sh.radius = r
	cs.shape = sh
	rb.add_child(cs)
	var mi := MeshInstance3D.new()
	mi.mesh = RockMesh.get_mesh(rng.randi())  # one of a few cached sculpted variants
	mi.material_override = RockMesh.material()
	# The mesh spans roughly 0.8-1.1 of its radius; scale it to sit within the collision sphere.
	mi.scale = Vector3(rng.randf_range(0.98, 1.12), rng.randf_range(0.92, 1.05), rng.randf_range(0.98, 1.12)) * r
	mi.rotation.y = rng.randf() * TAU
	rb.add_child(mi)
	rb.set_meta("radius", r)
	add_child(rb)
	rb.global_position = ground + Vector3(0, r * 0.7, 0)
	rb.rotation = Vector3(rng.randf() * TAU, rng.randf() * TAU, 0)
	rb.body_entered.connect(_on_hit.bind(rb))


## A shaping edit happened: wake boulders whose support may be gone.
	return rb


func on_edit(center: Vector3, radius: float) -> void:
	var space := get_world_3d().direct_space_state
	for b in get_tree().get_nodes_in_group("boulder"):
		var rb := b as RigidBody3D
		var r: float = rb.get_meta("radius")
		if not rb.freeze or rb.global_position.distance_to(center) > radius + r + 3.0:
			continue
		# Is there still ground right under it?
		var q := PhysicsRayQueryParameters3D.create(rb.global_position, rb.global_position + Vector3.DOWN * (r + 0.6), 1)
		var hit := space.intersect_ray(q)
		if hit.is_empty() or rb.global_position.distance_to(center) < radius + r * 0.5:
			loosen(rb)


## Avalanche: a few boulders break loose above a spot and roll down the slope.
func avalanche(at: Vector3, count: int) -> void:
	var space := get_world_3d().direct_space_state
	for i in count:
		var p := at + Vector3(rng.randf_range(-7, 7), 0, rng.randf_range(-7, 7))
		var top: float = game.world.ground_hit(p.x, p.z, space, at.y + 40.0)
		if is_nan(top):
			continue
		var rb := _spawn(Vector3(p.x, top + 4.0 + i * 1.5, p.z), rng.randf_range(0.7, 1.3))
		loosen(rb)


func loosen(rb: RigidBody3D) -> void:
	rb.freeze = false
	rb.sleeping = false
	rb.apply_central_impulse(Vector3(rng.randf_range(-1, 1), 0, rng.randf_range(-1, 1)) * rb.mass * 0.5)
	rb.set_meta("rolling", true)


func _on_hit(body: Node, rb: RigidBody3D) -> void:
	if body is Pilgrim and rb.linear_velocity.length() > 4.0:
		(body as Pilgrim).struck(rb.linear_velocity)


func _physics_process(_delta: float) -> void:
	# Boulders that have come to rest become new terrain features for the navmesh.
	for b in get_tree().get_nodes_in_group("boulder"):
		var rb := b as RigidBody3D
		if rb.has_meta("rolling") and (rb.sleeping or rb.linear_velocity.length() < 0.15):
			rb.remove_meta("rolling")
			game.nav.notify_edit(rb.global_position, 3.0)
		if rb.global_position.y < game.hush_level - 30.0:
			rb.queue_free()  # swallowed


## NavBaker geometry provider: settled boulders are obstacles.
func add_to_nav_source(source: NavigationMeshSourceGeometryData3D) -> void:
	for b in get_tree().get_nodes_in_group("boulder"):
		var rb := b as RigidBody3D
		var r: float = rb.get_meta("radius")
		var bm := BoxMesh.new()
		# footprint a bit wider than the rock, reaching into the ground so Recast cuts it out
		bm.size = Vector3(r * 2.3, r * 2.0 + 1.0, r * 2.3)
		source.add_mesh_array(bm.get_mesh_arrays(), Transform3D(Basis(), rb.global_position - Vector3(0, 0.5, 0)))
