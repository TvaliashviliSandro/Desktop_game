class_name Features
## On/off switches for every backlog feature (see BACKLOG.md). Settings > Experimental can flip them;
## the player's choices are saved in user://hushward_features.cfg. To remove a feature for good,
## delete its file in scripts/extras/ (or its code) and its entry here.

const DEFAULTS := {
	# id: [enabled_by_default, "label shown in Settings > Experimental"]
}

static var _state := {}


static func enabled(id: String) -> bool:
	if _state.is_empty():
		_load()
	if _state.has(id):
		return _state[id]
	return true  # unknown ids (new extras) default on


static func set_enabled(id: String, on: bool) -> void:
	_state[id] = on
	var cf := ConfigFile.new()
	for k in _state:
		cf.set_value("f", k, _state[k])
	cf.save("user://hushward_features.cfg")


static func _load() -> void:
	_state = {"_loaded": true}
	var cf := ConfigFile.new()
	if cf.load("user://hushward_features.cfg") == OK:
		for k in cf.get_section_keys("f"):
			_state[k] = cf.get_value("f", k)


## Every script in res://scripts/extras/ is a feature module: a Node with `var game` and an optional
## `func setup()`. Its id is the file name. main.gd calls this once at start.
static func load_extras(game: Node) -> void:
	var dir := DirAccess.open("res://scripts/extras")
	if dir == null:
		return
	var files := []
	for f in dir.get_files():
		var name := f.trim_suffix(".remap")
		if name.ends_with(".gd"):
			files.append(name)
	files.sort()
	for f in files:
		var id: String = f.get_basename()
		if not enabled(id):
			continue
		var scr := load("res://scripts/extras/" + f) as GDScript
		if scr == null:
			continue
		var node: Node = scr.new()
		node.name = "extra_" + id
		node.set("game", game)
		game.add_child(node)
		if node.has_method("setup"):
			node.call("setup")
		print("extra loaded: " + id)


static func extra_ids() -> PackedStringArray:
	var out := PackedStringArray()
	var dir := DirAccess.open("res://scripts/extras")
	if dir:
		for f in dir.get_files():
			var name := f.trim_suffix(".remap")
			if name.ends_with(".gd"):
				out.append(name.get_basename())
	return out
