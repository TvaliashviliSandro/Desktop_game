extends RefCounted
## Plugin-free loader for Effekseer effects (Hushward addition, not part of upstream addon).
##
## Upstream EffekseerForGodot4 converts *.efkefc / *.efkmat / *.efkmodel / *.efkcurve to
## resources with GDScript EditorImportPlugins that only exist while the editor plugin
## (res://addons/effekseer/plugin.cfg) is enabled. This helper:
##   1. uses the imported resource if the project was imported with the plugin enabled, else
##   2. builds the EffekseerEffect directly from the raw .efkefc at runtime.
## Raw-file mode needs the .efkefc/.efkmat/.efkmodel files to be present in the exported
## pack (add "*.efkefc,*.efkmat,*.efkmodel,*.efkcurve" to the export preset's
## "include_filter"). Textures (.png) are imported by Godot's normal texture importer.
##
## Usage:
##   const EfkLoader = preload("res://addons/effekseer/runtime/efk_runtime_loader.gd")
##   var emitter := EfkLoader.spawn(self, "res://assets/effects/ef_fire01.efkefc", Vector3(0, 1, 0))

const _SUB_EXTS := ["efkmat", "efkmodel", "efkcurve"]

static var _effect_cache := {}
static var _sub_cache := {}   # keeps EffekseerResource objects alive (ResourceCache is weak)
static var _scanned_dirs := {}


static func load_effect(path: String) -> Resource:
	if _effect_cache.has(path):
		return _effect_cache[path]
	var effect: Resource = null
	if FileAccess.file_exists(path + ".import") and ResourceLoader.exists(path):
		effect = ResourceLoader.load(path)
	if effect == null:
		effect = _load_raw(path)
	if effect != null:
		_effect_cache[path] = effect
	return effect


## Creates an EffekseerEmitter3D under `parent`, plays the effect once, frees itself when done.
static func spawn(parent: Node, path: String, position := Vector3.ZERO, autofree := true) -> Node3D:
	var effect := load_effect(path)
	if effect == null:
		push_error("Effekseer: cannot load " + path)
		return null
	var emitter = ClassDB.instantiate("EffekseerEmitter3D")
	emitter.effect = effect
	emitter.autoplay = false
	emitter.autofree = autofree
	parent.add_child(emitter)
	emitter.global_position = position
	emitter.play()
	return emitter


static func _load_raw(path: String) -> Resource:
	if not FileAccess.file_exists(path):
		return null
	_register_sub_resources(path.get_base_dir())
	var effect = ClassDB.instantiate("EffekseerEffect")
	effect.import(path, true)        # reads binary + loads textures/materials/models via ResourceLoader
	effect.take_over_path(path)      # native load() resolves relative paths from resource_path
	effect.load()
	return effect


## Registers raw .efkmat/.efkmodel/.efkcurve files in Godot's ResourceCache so that
## ResourceLoader.load() inside the native code finds them without the import plugin.
static func _register_sub_resources(dir: String) -> void:
	if _scanned_dirs.has(dir):
		return
	_scanned_dirs[dir] = true
	_scan(dir, 0)


static func _scan(dir: String, depth: int) -> void:
	if depth > 3:
		return
	for f in DirAccess.get_files_at(dir):
		var file := f.trim_suffix(".remap")
		if file.get_extension() in _SUB_EXTS:
			var p := dir.path_join(file)
			if ResourceLoader.has_cached(p) or _sub_cache.has(p):
				continue
			if FileAccess.file_exists(p + ".import") and ResourceLoader.exists(p):
				_sub_cache[p] = ResourceLoader.load(p)
				continue
			var res = ClassDB.instantiate("EffekseerResource")
			res.load(p)
			res.take_over_path(p)
			_sub_cache[p] = res
	for d in DirAccess.get_directories_at(dir):
		if not d.begins_with("."):
			_scan(dir.path_join(d), depth + 1)
