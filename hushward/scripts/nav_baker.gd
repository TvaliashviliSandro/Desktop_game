class_name NavBaker
extends Node3D
## Runtime Recast navmesh for destructible voxel terrain.
## The live voxels in a box covering the pilgrims and their goal are meshed with the Transvoxel
## mesher, handed to NavigationServer3D (Recast) as source geometry, and baked on a worker
## thread. Any terrain edit inside the box schedules a rebake.

signal baked

const MAX_HALF_EXTENT := 90.0
const MARGIN := 18.0

var world: WorldTerrain
var region: NavigationRegion3D
var _busy := false
var _pending := false
var _debounce := -1.0
var _box := AABB()
var _extra_geometry: Array[Callable] = []  # callables(source_geometry) for boulders etc.
var bake_count := 0
var _task_id := -1
var _baking_nm: NavigationMesh


## Quitting or restarting mid-bake used to crash: wait for the worker and for Recast to finish.
func _exit_tree() -> void:
	if _task_id >= 0:
		WorkerThreadPool.wait_for_task_completion(_task_id)
		_task_id = -1
	if _baking_nm != null:
		var waited := 0
		while NavigationServer3D.is_baking_navigation_mesh(_baking_nm) and waited < 3000:
			OS.delay_msec(5)
			waited += 5
	# Release the navmesh before shutdown (a baked region left in place crashed Godot on quit).
	if region:
		region.enabled = false
		region.navigation_mesh = null
var main_thread_ms := 0.0
var _wait_t := 0.0
var last_bake_ms := 0


func _ready() -> void:
	region = NavigationRegion3D.new()
	add_child(region)


func _make_navmesh() -> NavigationMesh:
	var nm := NavigationMesh.new()
	nm.cell_size = 0.25
	nm.cell_height = 0.25
	nm.agent_radius = 0.25
	nm.agent_height = 1.5
	nm.agent_max_climb = 0.85
	nm.agent_max_slope = 56.0
	nm.region_min_size = 1.0
	nm.edge_max_error = 1.4
	nm.detail_sample_distance = 4.0
	nm.filter_low_hanging_obstacles = true
	nm.filter_ledge_spans = true
	nm.filter_walkable_low_height_spans = true
	return nm


func add_geometry_provider(c: Callable) -> void:
	_extra_geometry.append(c)


## Ask for a bake covering these points. Cheap to call often.
func cover(points: PackedVector3Array) -> void:
	if points.is_empty():
		return
	var box := AABB(points[0], Vector3.ZERO)
	for p in points:
		box = box.expand(p)
	box = box.grow(MARGIN)
	box.position.y -= 12.0
	box.size.y += 24.0
	# clamp horizontal size around the centre
	var c := box.get_center()
	box.size.x = minf(box.size.x, MAX_HALF_EXTENT * 2.0)
	box.size.z = minf(box.size.z, MAX_HALF_EXTENT * 2.0)
	box.size.y = minf(box.size.y, 140.0)
	box.position = c - box.size * 0.5
	# Only rebake when the needed box is not already inside the current one.
	if _box.size != Vector3.ZERO and _box.encloses(box):
		return
	_box = box.grow(10.0)
	request()


## Terrain changed somewhere: rebake if it touches the navmesh box.
func notify_edit(center: Vector3, radius: float) -> void:
	if _box.size == Vector3.ZERO:
		return
	if _box.grow(radius).has_point(center):
		_debounce = 0.35


func request() -> void:
	_debounce = 0.05


func _process(delta: float) -> void:
	if _debounce >= 0.0:
		_debounce -= delta
		if _debounce < 0.0:
			if _busy:
				_pending = true
			else:
				_bake()


func _bake() -> void:
	if _box.size == Vector3.ZERO:
		return
	var t0 := Time.get_ticks_msec()
	var origin := Vector3i(floori(_box.position.x), floori(_box.position.y), floori(_box.position.z))
	var size := Vector3i(ceili(_box.size.x), ceili(_box.size.y), ceili(_box.size.z))
	if not world.terrain.is_area_meshed(AABB(Vector3(origin), Vector3(size)).grow(-8.0)) and _wait_t < 1.5:
		# Terrain around here is still streaming in: try again shortly (but never wait forever:
		# parts of a big box can lie outside the loaded area).
		_wait_t += 0.5
		_debounce = 0.5
		return
	_wait_t = 0.0
	# Main thread: only the voxel copy. Meshing runs on a worker thread, Recast on its own thread.
	var t1 := Time.get_ticks_usec()
	var buf: VoxelBuffer = world.copy_box(origin, size)
	main_thread_ms = (Time.get_ticks_usec() - t1) / 1000.0
	_busy = true
	var me: WeakRef = weakref(self)  # the scene may be freed (restart/quit) while the worker runs
	var mesher_ref: VoxelMesherTransvoxel = world.mesher
	_task_id = WorkerThreadPool.add_task(func() -> void:
		var faces: PackedVector3Array = mesher_ref.build_mesh_faces(buf)
		(func() -> void:
			var nb: Object = me.get_ref()
			if nb != null:
				nb.call("_finish_bake", faces, origin, size, t0)).call_deferred())


func _finish_bake(faces: PackedVector3Array, origin: Vector3i, size: Vector3i, t0: int) -> void:
	# Every WorkerThreadPool task must be collected, or Godot frees it at shutdown after the script
	# it points to is gone (that was the crash on quit).
	if _task_id >= 0:
		WorkerThreadPool.wait_for_task_completion(_task_id)
		_task_id = -1
	if OS.get_cmdline_user_args().has("--trace") or OS.get_cmdline_user_args().has("--bot"):
		print("NAVCOST size=%s main_copy=%.1fms faces=%d" % [size, main_thread_ms, faces.size()])
	var source := NavigationMeshSourceGeometryData3D.new()
	if faces.size() > 0:
		source.add_faces(faces, Transform3D(Basis(), Vector3(origin)))
	for c in _extra_geometry:
		c.call(source)
	var nm := _make_navmesh()
	nm.filter_baking_aabb = AABB(Vector3(origin), Vector3(size))
	_baking_nm = nm
	NavigationServer3D.bake_from_source_geometry_data_async(nm, source, _on_baked.bind(nm, t0))


func _on_baked(nm: NavigationMesh, t0: int) -> void:
	if nm == _baking_nm:
		_baking_nm = null
	region.navigation_mesh = nm
	_busy = false
	if OS.get_cmdline_user_args().has("--trace"):
		var v := nm.get_vertices()
		var space := get_world_3d().direct_space_state
		var errs := []
		for i in range(0, v.size(), maxi(1, v.size() / 6)):
			var g: float = world.ground_hit(v[i].x, v[i].z, space, v[i].y + 3.0)
			errs.append("%.2f" % (v[i].y - g))
		print("NAVBAKE verts=%d polys=%d box=%s navY-groundY=%s" % [v.size(), nm.get_polygon_count(), _box, errs])
	bake_count += 1
	last_bake_ms = Time.get_ticks_msec() - t0
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--navdump="):  # debugging: the baked polygons as JSON (web/scripts/path-test.mjs maps)
			var f := FileAccess.open(a.substr(10) + "_%d.json" % bake_count, FileAccess.WRITE)
			var polys := []
			for i in nm.get_polygon_count():
				polys.append(nm.get_polygon(i))
			f.store_string(JSON.stringify({"v": nm.get_vertices(), "p": polys}))
			f.close()
	baked.emit()
	if _pending:
		_pending = false
		_debounce = 0.05
