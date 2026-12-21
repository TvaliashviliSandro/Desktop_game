// OzzPilgrimAnimator: guillaumeblanc/ozz-animation runtime driving a Godot Skeleton3D.
#pragma once

#include <godot_cpp/classes/node.hpp>
#include <godot_cpp/classes/skeleton3d.hpp>
#include <godot_cpp/variant/node_path.hpp>
#include <godot_cpp/variant/packed_string_array.hpp>
#include <godot_cpp/variant/transform3d.hpp>

#include <memory>
#include <vector>

#include "ozz/animation/runtime/animation.h"
#include "ozz/animation/runtime/sampling_job.h"
#include "ozz/animation/runtime/skeleton.h"
#include "ozz/base/maths/simd_math.h"
#include "ozz/base/maths/soa_transform.h"
#include "ozz/base/memory/unique_ptr.h"

namespace godot {

class OzzPilgrimAnimator : public Node {
	GDCLASS(OzzPilgrimAnimator, Node)

public:
	enum { ANIM_WALK = 0, ANIM_IDLE = 1, ANIM_SING = 2, ANIM_COUNT = 3 };

	OzzPilgrimAnimator();
	~OzzPilgrimAnimator();

	bool build_default_rig();
	bool is_rig_built() const { return skeleton_ != nullptr; }
	void setup_skeleton(Skeleton3D *p_skeleton);
	bool advance(double p_delta);
	PackedStringArray get_joint_names() const;
	PackedInt32Array get_joint_parents() const;
	int get_joint_count() const;
	Transform3D get_joint_model_transform(int p_joint) const;
	double get_animation_duration(int p_anim) const;
	void reset_time();

	void set_walk_weight(double v) { weights_[ANIM_WALK] = (float)v; }
	double get_walk_weight() const { return weights_[ANIM_WALK]; }
	void set_idle_weight(double v) { weights_[ANIM_IDLE] = (float)v; }
	double get_idle_weight() const { return weights_[ANIM_IDLE]; }
	void set_sing_weight(double v) { weights_[ANIM_SING] = (float)v; }
	double get_sing_weight() const { return weights_[ANIM_SING]; }
	void set_speed(double v) { speed_ = (float)v; }
	double get_speed() const { return speed_; }
	void set_skeleton_path(const NodePath &p) {
		skeleton_path_ = p;
		bone_map_dirty_ = true;
	}
	NodePath get_skeleton_path() const { return skeleton_path_; }

protected:
	static void _bind_methods();

private:
	Skeleton3D *_resolve_skeleton();

	ozz::unique_ptr<ozz::animation::Skeleton> skeleton_;
	ozz::unique_ptr<ozz::animation::Animation> animations_[ANIM_COUNT];
	std::unique_ptr<ozz::animation::SamplingJob::Context> contexts_[ANIM_COUNT];
	std::vector<ozz::math::SoaTransform> locals_[ANIM_COUNT];
	std::vector<ozz::math::SoaTransform> blended_;
	std::vector<ozz::math::Float4x4> models_;
	std::vector<int> bone_map_;
	bool bone_map_dirty_ = true;
	uint64_t mapped_skeleton_id_ = 0;

	float weights_[ANIM_COUNT] = { 0.f, 1.f, 0.f };
	float times_[ANIM_COUNT] = { 0.f, 0.f, 0.f };
	float speed_ = 1.f;
	NodePath skeleton_path_;
};

} // namespace godot
