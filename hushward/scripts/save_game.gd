class_name SaveGame
## T1-05 Save & continue: a checkpoint is written each time the next beacon wakes (after one is lit).
## Continue rebuilds the same mountain (same seed) and starts the group at the last lit beacon with
## the same pilgrims, Echo, Hush distance and difficulty. Terrain edits are not kept (the mountain
## heals while you're away). The save is erased when every lantern goes quiet.

const PATH := "user://hushward_save.cfg"

## Set right before reloading the scene; main.gd reads it in _ready().
static var pending := {}


static func exists() -> bool:
	return FileAccess.file_exists(PATH)


static func read() -> Dictionary:
	var cf := ConfigFile.new()
	if cf.load(PATH) != OK:
		return {}
	var d: Dictionary = cf.get_value("run", "data", {})
	return d if d.has("seed") and d.has("lit_pos") else {}


static func write(d: Dictionary) -> void:
	var cf := ConfigFile.new()
	cf.set_value("run", "data", d)
	cf.save(PATH)


static func erase() -> void:
	if exists():
		DirAccess.remove_absolute(ProjectSettings.globalize_path(PATH))


static func summary(d: Dictionary) -> String:
	var n: int = d.get("pilgrims", []).size()
	return "beacon %d  ·  %d lantern%s  ·  %d m climbed" % [int(d.get("lit", 0)), n, "" if n == 1 else "s", int(d.get("climb", 0.0))]


static func continue_run(tree: SceneTree) -> void:
	var d := read()
	if d.is_empty():
		return
	pending = d
	tree.reload_current_scene()
