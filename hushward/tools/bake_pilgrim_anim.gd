extends SceneTree
## Records the ozz-animation pilgrim rig (skeleton + walk/idle/sing clips) into plain data so the
## game can animate the same pilgrims on PCs where the ozz_godot extension does not load.
## Run: godot --headless --path . -s res://tools/bake_pilgrim_anim.gd

const OUT := "res://addons/ozz_godot/baked_pilgrim_anim.bin"
const CLIPS := [["walk", 1.0, 40], ["idle", 3.0, 60], ["sing", 4.0, 80]]


func _init() -> void:
	var anim: Node = ClassDB.instantiate("OzzPilgrimAnimator")
	if anim == null or not anim.build_default_rig():
		push_error("ozz_godot not available")
		quit(1)
		return
	var skel := Skeleton3D.new()
	root.add_child(skel)
	root.add_child(anim)
	anim.setup_skeleton(skel)
	anim.skeleton_path = anim.get_path_to(skel)
	var bones := []
	for i in skel.get_bone_count():
		bones.append({"name": skel.get_bone_name(i), "parent": skel.get_bone_parent(i), "rest": skel.get_bone_rest(i)})
	var clips := {}
	for c in CLIPS:
		var name: String = c[0]
		var dur: float = c[1]
		var n: int = c[2]
		anim.walk_weight = 1.0 if name == "walk" else 0.0
		anim.idle_weight = 1.0 if name == "idle" else 0.0
		anim.sing_weight = 1.0 if name == "sing" else 0.0
		anim.speed = 1.0
		anim.reset_time()
		anim.advance(0.0)
		var frames := []
		for f in n:
			var pose := []
			for i in skel.get_bone_count():
				pose.append([skel.get_bone_pose_position(i), skel.get_bone_pose_rotation(i), skel.get_bone_pose_scale(i)])
			frames.append(pose)
			anim.advance(dur / n)
		clips[name] = {"duration": dur, "frames": frames}
	var fa := FileAccess.open(OUT, FileAccess.WRITE)
	fa.store_var({"bones": bones, "clips": clips})
	fa.close()
	print("BAKED %d bones, clips %s -> %s" % [bones.size(), clips.keys(), OUT])
	quit(0)
