extends Node
## Phone mode (MOBILE.md M-1): lighter graphics and a larger interface on phones and tablets.
## On automatically on Android / iOS; on a computer, --mobile turns it on for testing.
##   30 fps cap · render scale 0.67 with FSR upscaling · Low quality (no volumetric fog, SSAO, glow)
##   voxel view distance 224 -> 176 · short shadows · 40% of the snow · interface 1.3x larger.
## Test: --mobile --fps-report prints the average frame time after the bot has played a while.

var game: Node
var on := false


func setup() -> void:
	on = OS.has_feature("mobile") or game._args.has("mobile")
	if not on:
		return
	UiRoot.boost = 1.3
	for r in UiRoot.all:
		r._fit()
	Engine.max_fps = 30
	var vp := game.get_viewport()
	vp.scaling_3d_mode = Viewport.SCALING_3D_MODE_FSR
	vp.scaling_3d_scale = 0.67
	game.viewer.view_distance = 176
	game.world.terrain.max_view_distance = 192
	game.sun.directional_shadow_max_distance = 60.0
	game.sun.directional_shadow_mode = DirectionalLight3D.SHADOW_ORTHOGONAL
	if game.weather and game.weather.snow:
		game.weather.snow.amount = int(game.weather.snow.amount * 0.4)
	_low_quality.call_deferred()
	print("PHONE MODE on")
	if game._args.has("fps-report"):
		_report.call_deferred()


func _low_quality() -> void:
	await get_tree().process_frame
	for c in game.get_children():
		if c is PauseMenu and c.high_quality:
			c._toggle_quality()
	game.get_viewport().scaling_3d_scale = 0.67  # Low quality sets 0.75; phones go a little lower


func _report() -> void:
	while not game.started:
		await get_tree().process_frame
	await get_tree().create_timer(5.0).timeout
	var t0 := Time.get_ticks_usec()
	var f0 := Engine.get_process_frames()
	var proc := 0.0
	var phys := 0.0
	var n := 0
	var end := Time.get_ticks_msec() + 10000
	while Time.get_ticks_msec() < end:
		await get_tree().process_frame
		proc += Performance.get_monitor(Performance.TIME_PROCESS) * 1000.0
		phys += Performance.get_monitor(Performance.TIME_PHYSICS_PROCESS) * 1000.0
		n += 1
	var ms := (Time.get_ticks_usec() - t0) / 1000.0 / maxf(1.0, Engine.get_process_frames() - f0)
	print("FPS REPORT: %.1f ms per frame (%.0f fps); scripts %.2f ms, physics %.2f ms per frame" % [ms, 1000.0 / ms, proc / maxf(n, 1), phys / maxf(n, 1)])


## Phones: the back button opens/closes the pause menu (instead of quitting), and the game pauses itself
## when the app goes to the background (a call, the home button), so the Hush doesn't rise unseen.
func _notification(what: int) -> void:
	if game == null or not game.started:
		return
	if _menu() == null:
		return
	match what:
		NOTIFICATION_WM_GO_BACK_REQUEST:
			_menu().toggle()
		NOTIFICATION_APPLICATION_PAUSED, NOTIFICATION_APPLICATION_FOCUS_OUT:
			if on and not get_tree().paused and not game.game_over:
				_menu().toggle()


func _menu() -> Node:
	for c in game.get_children():
		if c is PauseMenu:
			return c
	return null

