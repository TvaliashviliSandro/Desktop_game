// OzzPilgrimAnimator implementation.
// Skeleton + clips are authored procedurally with ozz offline Raw* structures,
// built with ozz SkeletonBuilder / AnimationBuilder, then played with the ozz
// runtime jobs (SamplingJob -> BlendingJob -> LocalToModelJob).
#include "ozz_pilgrim_animator.h"

#include <godot_cpp/core/class_db.hpp>
#include <godot_cpp/variant/utility_functions.hpp>

#include <cmath>
#include <cstring>
#include <functional>

#include "ozz/animation/offline/animation_builder.h"
#include "ozz/animation/offline/raw_animation.h"
#include "ozz/animation/offline/raw_skeleton.h"
#include "ozz/animation/offline/skeleton_builder.h"
#include "ozz/animation/runtime/blending_job.h"
#include "ozz/animation/runtime/local_to_model_job.h"
#include "ozz/base/maths/quaternion.h"
#include "ozz/base/maths/transform.h"
#include "ozz/base/maths/vec_float.h"
#include "ozz/base/span.h"

using namespace godot;
namespace oa = ozz::animation;
namespace oo = ozz::animation::offline;
namespace om = ozz::math;

namespace {

// Hooded pilgrim rig, Y-up, facing -Z (Godot forward), character's right = +X.
// Total height ~1.6 m (head joint at 1.50 m, hood top ~1.65 m).
struct JointDef {
	const char *name;
	const char *parent;
	float x, y, z;
};

const JointDef kJoints[] = {
	{ "root", nullptr, 0.f, 0.f, 0.f },
	{ "hips", "root", 0.f, 0.95f, 0.f },
	{ "spine", "hips", 0.f, 0.15f, 0.f },
	{ "chest", "spine", 0.f, 0.20f, 0.f },
	{ "neck", "chest", 0.f, 0.12f, 0.f },
	{ "head", "neck", 0.f, 0.08f, 0.f },
	{ "upperarm_l", "chest", -0.20f, 0.06f, 0.f },
	{ "forearm_l", "upperarm_l", 0.f, -0.28f, 0.f },
	{ "hand_l", "forearm_l", 0.f, -0.25f, 0.f },
	{ "upperarm_r", "chest", 0.20f, 0.06f, 0.f },
	{ "forearm_r", "upperarm_r", 0.f, -0.28f, 0.f },
	{ "hand_r", "forearm_r", 0.f, -0.25f, 0.f },
	{ "thigh_l", "hips", -0.10f, -0.05f, 0.f },
	{ "shin_l", "thigh_l", 0.f, -0.42f, 0.f },
	{ "foot_l", "shin_l", 0.f, -0.42f, 0.f },
	{ "thigh_r", "hips", 0.10f, -0.05f, 0.f },
	{ "shin_r", "thigh_r", 0.f, -0.42f, 0.f },
	{ "foot_r", "shin_r", 0.f, -0.42f, 0.f },
};
constexpr int kNumJoints = sizeof(kJoints) / sizeof(kJoints[0]);

const JointDef *find_def(const char *name) {
	for (const JointDef &d : kJoints) {
		if (std::strcmp(d.name, name) == 0) {
			return &d;
		}
	}
	return nullptr;
}

void add_children(oo::RawSkeleton::Joint::Children &out, const char *parent) {
	for (const JointDef &d : kJoints) {
		bool match = (parent == nullptr) ? (d.parent == nullptr)
										 : (d.parent != nullptr && std::strcmp(d.parent, parent) == 0);
		if (!match) {
			continue;
		}
		oo::RawSkeleton::Joint j;
		j.name = d.name;
		j.transform = om::Transform::identity();
		j.transform.translation = om::Float3(d.x, d.y, d.z);
		add_children(j.children, d.name);
		out.push_back(std::move(j));
	}
}

// Euler (radians) -> quaternion, applied Y * X * Z.
om::Quaternion euler(float rx, float ry = 0.f, float rz = 0.f) {
	om::Quaternion qx = om::Quaternion::FromAxisAngle(om::Float3(1.f, 0.f, 0.f), rx);
	om::Quaternion qy = om::Quaternion::FromAxisAngle(om::Float3(0.f, 1.f, 0.f), ry);
	om::Quaternion qz = om::Quaternion::FromAxisAngle(om::Float3(0.f, 0.f, 1.f), rz);
	return qy * qx * qz;
}

struct Pose {
	om::Float3 t;
	om::Quaternion r = om::Quaternion::identity();
	om::Float3 s = om::Float3::one();
	bool has_t = false; // when false, rest translation is used
};

// Fills a RawAnimation by sampling a pose function at `keys` evenly spaced
// times; the last key equals the first so the loop is seamless.
// pose_fn(joint_name, phase[0..2pi), Pose&).
using PoseFn = std::function<void(const char *, float, Pose &)>;

bool build_clip(const oa::Skeleton &skel, const char *clip_name, float duration, int keys,
		const PoseFn &fn, ozz::unique_ptr<oa::Animation> &out) {
	oo::RawAnimation raw;
	raw.name = clip_name;
	raw.duration = duration;
	const int n = skel.num_joints();
	raw.tracks.resize(n);
	auto names = skel.joint_names();
	for (int j = 0; j < n; ++j) {
		const JointDef *def = find_def(names[j]);
		om::Float3 rest_t(def->x, def->y, def->z);
		oo::RawAnimation::JointTrack &track = raw.tracks[j];
		for (int k = 0; k <= keys; ++k) {
			float time = duration * float(k) / float(keys);
			float phase = 6.28318530718f * float(k % keys) / float(keys);
			Pose p;
			fn(names[j], phase, p);
			om::Float3 t = p.has_t ? p.t : rest_t;
			track.translations.push_back({ time, t });
			track.rotations.push_back({ time, om::Normalize(p.r) });
			track.scales.push_back({ time, p.s });
		}
	}
	if (!raw.Validate()) {
		UtilityFunctions::push_error("OzzPilgrimAnimator: invalid raw animation ", clip_name);
		return false;
	}
	oo::AnimationBuilder builder;
	out = builder(raw);
	return out != nullptr;
}

inline bool is(const char *a, const char *b) { return std::strcmp(a, b) == 0; }

// Rotation that cancels the spine->chest->right-arm chain of a clip, so a prop
// skinned to hand_r (the staff) stays upright whatever the arm does.
om::Quaternion cancel_arm_chain(void (*fn)(const char *, float, Pose &), float p) {
	static const char *chain[] = { "hips", "spine", "chest", "upperarm_r", "forearm_r" };
	om::Quaternion q = om::Quaternion::identity();
	for (const char *j : chain) {
		Pose jp;
		fn(j, p, jp);
		q = q * jp.r;
	}
	return om::Conjugate(om::Normalize(q));
}

void walk_pose(const char *n, float p, Pose &o);
void idle_pose(const char *n, float p, Pose &o);
void sing_pose(const char *n, float p, Pose &o);

// ---- walk: 1.0 s cycle, legs swing, arms counter-swing, bob, hip twist ----
void walk_pose(const char *n, float p, Pose &o) {
	const float s = std::sin(p), c = std::cos(p);
	if (is(n, "hips")) {
		o.has_t = true;
		o.t = om::Float3(0.f, 0.925f + 0.022f * std::cos(2.f * p), 0.f);
		o.r = euler(0.f, 0.10f * s, 0.035f * s);
	} else if (is(n, "spine")) {
		o.r = euler(-0.08f, -0.06f * s, -0.02f * s);
	} else if (is(n, "chest")) {
		o.r = euler(-0.04f, -0.05f * s);
	} else if (is(n, "neck")) {
		o.r = euler(0.06f, 0.04f * s);
	} else if (is(n, "head")) {
		o.r = euler(0.04f + 0.02f * std::cos(2.f * p), 0.03f * s);
	} else if (is(n, "thigh_l")) {
		o.r = euler(0.48f * s);
	} else if (is(n, "thigh_r")) {
		o.r = euler(-0.48f * s);
	} else if (is(n, "shin_l")) {
		o.r = euler(-0.10f - 0.65f * std::max(0.f, c));
	} else if (is(n, "shin_r")) {
		o.r = euler(-0.10f - 0.65f * std::max(0.f, -c));
	} else if (is(n, "foot_l")) {
		o.r = euler(0.15f * std::max(0.f, c) - 0.1f * s);
	} else if (is(n, "foot_r")) {
		o.r = euler(0.15f * std::max(0.f, -c) + 0.1f * s);
	} else if (is(n, "upperarm_l")) {
		o.r = euler(-0.38f * s, 0.f, -0.06f);
	} else if (is(n, "upperarm_r")) {
		o.r = euler(0.38f * s, 0.f, 0.06f);
	} else if (is(n, "forearm_l")) {
		o.r = euler(0.30f - 0.15f * s);
	} else if (is(n, "forearm_r")) {
		o.r = euler(0.30f + 0.15f * s);
	} else if (is(n, "hand_r")) {
		// Keep the staff (skinned to hand_r) upright, planted slightly ahead.
		o.r = cancel_arm_chain(walk_pose, p) * euler(-0.12f * s);
	}
}

// ---- idle: 3 s breathing, tiny weight shift ----
void idle_pose(const char *n, float p, Pose &o) {
	const float s = std::sin(p), c = std::cos(p);
	if (is(n, "hips")) {
		o.has_t = true;
		o.t = om::Float3(0.012f * c, 0.95f - 0.006f * s, 0.f);
		o.r = euler(0.f, 0.f, 0.015f * c);
	} else if (is(n, "spine")) {
		o.r = euler(-0.03f + 0.015f * s, 0.f, -0.012f * c);
	} else if (is(n, "chest")) {
		o.r = euler(0.025f * s);
		o.s = om::Float3(1.f + 0.025f * s, 1.f + 0.01f * s, 1.f + 0.03f * s);
	} else if (is(n, "neck")) {
		o.r = euler(-0.02f * s);
	} else if (is(n, "head")) {
		o.r = euler(-0.06f - 0.03f * s, 0.05f * std::sin(p * 1.f + 1.f));
	} else if (is(n, "upperarm_l")) {
		o.r = euler(0.04f + 0.03f * s, 0.f, -0.08f - 0.02f * s);
	} else if (is(n, "upperarm_r")) {
		o.r = euler(0.04f + 0.03f * s, 0.f, 0.08f + 0.02f * s);
	} else if (is(n, "forearm_l") || is(n, "forearm_r")) {
		o.r = euler(0.25f + 0.04f * s);
	} else if (is(n, "hand_r")) {
		o.r = cancel_arm_chain(idle_pose, p) * euler(0.f, 0.f, 0.03f);
	} else if (is(n, "shin_l") || is(n, "shin_r")) {
		o.r = euler(-0.03f);
	}
}

// ---- sing: 4 s, head raised, both hands forward on a staff, gentle sway ----
void sing_pose(const char *n, float p, Pose &o) {
	const float s = std::sin(p), c = std::cos(p);
	const float s2 = std::sin(2.f * p);
	if (is(n, "hips")) {
		o.has_t = true;
		o.t = om::Float3(0.03f * s, 0.94f - 0.01f * s2, 0.f);
		o.r = euler(0.f, 0.05f * s, 0.06f * s);
	} else if (is(n, "spine")) {
		o.r = euler(0.08f + 0.02f * s2, 0.f, -0.05f * s);
	} else if (is(n, "chest")) {
		o.r = euler(0.08f + 0.02f * s2, -0.03f * s, -0.02f * s);
		o.s = om::Float3(1.f + 0.03f * s2, 1.f, 1.f + 0.04f * s2);
	} else if (is(n, "neck")) {
		o.r = euler(0.18f + 0.04f * s2);
	} else if (is(n, "head")) {
		o.r = euler(0.30f + 0.06f * s2, 0.06f * c, 0.05f * s);
	} else if (is(n, "upperarm_l")) {
		o.r = euler(0.95f + 0.05f * s2, 0.f, 0.32f);
	} else if (is(n, "upperarm_r")) {
		o.r = euler(0.95f + 0.05f * s2, 0.f, -0.32f);
	} else if (is(n, "forearm_l")) {
		o.r = euler(0.75f - 0.05f * s2, 0.f, 0.25f);
	} else if (is(n, "forearm_r")) {
		o.r = euler(0.75f - 0.05f * s2, 0.f, -0.25f);
	} else if (is(n, "hand_l")) {
		o.r = euler(-1.2f, 0.f, -0.3f);
	} else if (is(n, "hand_r")) {
		// Staff stands upright in front of the chest, swaying with the song.
		o.r = cancel_arm_chain(sing_pose, p) * euler(0.f, 0.f, 0.05f * s);
	} else if (is(n, "thigh_l")) {
		o.r = euler(0.04f, 0.f, -0.05f);
	} else if (is(n, "thigh_r")) {
		o.r = euler(-0.04f, 0.f, 0.05f);
	} else if (is(n, "shin_l") || is(n, "shin_r")) {
		o.r = euler(-0.06f + 0.02f * s2);
	}
}

Transform3D to_godot(const om::Float4x4 &m) {
	float c[4][4];
	for (int i = 0; i < 4; ++i) {
		om::StorePtrU(m.cols[i], c[i]);
	}
	Basis b(Vector3(c[0][0], c[1][0], c[2][0]), Vector3(c[0][1], c[1][1], c[2][1]),
			Vector3(c[0][2], c[1][2], c[2][2]));
	return Transform3D(b, Vector3(c[3][0], c[3][1], c[3][2]));
}

} // namespace

OzzPilgrimAnimator::OzzPilgrimAnimator() {}
OzzPilgrimAnimator::~OzzPilgrimAnimator() {}

bool OzzPilgrimAnimator::build_default_rig() {
	oo::RawSkeleton raw;
	add_children(raw.roots, nullptr);
	if (!raw.Validate() || raw.num_joints() != kNumJoints) {
		UtilityFunctions::push_error("OzzPilgrimAnimator: invalid raw skeleton");
		return false;
	}
	oo::SkeletonBuilder sb;
	skeleton_ = sb(raw);
	if (!skeleton_) {
		UtilityFunctions::push_error("OzzPilgrimAnimator: SkeletonBuilder failed");
		return false;
	}
	bool ok = build_clip(*skeleton_, "walk", 1.0f, 16, walk_pose, animations_[ANIM_WALK]);
	ok = ok && build_clip(*skeleton_, "idle", 3.0f, 12, idle_pose, animations_[ANIM_IDLE]);
	ok = ok && build_clip(*skeleton_, "sing", 4.0f, 16, sing_pose, animations_[ANIM_SING]);
	if (!ok) {
		UtilityFunctions::push_error("OzzPilgrimAnimator: AnimationBuilder failed");
		skeleton_.reset();
		return false;
	}
	const int soa = skeleton_->num_soa_joints();
	for (int i = 0; i < ANIM_COUNT; ++i) {
		contexts_[i] = std::make_unique<oa::SamplingJob::Context>(skeleton_->num_joints());
		locals_[i].assign(soa, om::SoaTransform::identity());
	}
	blended_.assign(soa, om::SoaTransform::identity());
	models_.assign(skeleton_->num_joints(), om::Float4x4::identity());
	bone_map_dirty_ = true;
	return true;
}

void OzzPilgrimAnimator::setup_skeleton(Skeleton3D *p_skel) {
	ERR_FAIL_NULL(p_skel);
	if (!skeleton_ && !build_default_rig()) {
		return;
	}
	p_skel->clear_bones();
	auto names = skeleton_->joint_names();
	auto parents = skeleton_->joint_parents();
	for (int j = 0; j < skeleton_->num_joints(); ++j) {
		int idx = p_skel->add_bone(String(names[j]));
		if (parents[j] != oa::Skeleton::kNoParent) {
			p_skel->set_bone_parent(idx, parents[j]);
		}
		const JointDef *d = find_def(names[j]);
		Transform3D rest(Basis(), Vector3(d->x, d->y, d->z));
		p_skel->set_bone_rest(idx, rest);
		p_skel->set_bone_pose(idx, rest);
	}
	bone_map_dirty_ = true;
}

Skeleton3D *OzzPilgrimAnimator::_resolve_skeleton() {
	if (skeleton_path_.is_empty()) {
		return nullptr;
	}
	Node *n = get_node_or_null(skeleton_path_);
	return Object::cast_to<Skeleton3D>(n);
}

bool OzzPilgrimAnimator::advance(double p_delta) {
	if (!skeleton_) {
		return false;
	}
	const float dt = (float)p_delta;
	times_[ANIM_WALK] += dt * speed_;
	times_[ANIM_IDLE] += dt;
	times_[ANIM_SING] += dt;

	oa::BlendingJob::Layer layers[ANIM_COUNT];
	for (int i = 0; i < ANIM_COUNT; ++i) {
		const float dur = animations_[i]->duration();
		float t = std::fmod(times_[i], dur);
		if (t < 0.f) {
			t += dur;
		}
		times_[i] = t;
		layers[i].weight = std::max(0.f, weights_[i]);
		layers[i].transform = ozz::make_span(locals_[i]);
		if (layers[i].weight <= 0.f) {
			continue; // skip sampling unused clips
		}
		oa::SamplingJob job;
		job.animation = animations_[i].get();
		job.context = contexts_[i].get();
		job.ratio = t / dur;
		job.output = ozz::make_span(locals_[i]);
		if (!job.Run()) {
			return false;
		}
	}

	oa::BlendingJob blend;
	blend.threshold = 0.1f;
	blend.layers = ozz::span<const oa::BlendingJob::Layer>(layers, ANIM_COUNT);
	blend.rest_pose = skeleton_->joint_rest_poses();
	blend.output = ozz::make_span(blended_);
	if (!blend.Run()) {
		return false;
	}

	oa::LocalToModelJob ltm;
	ltm.skeleton = skeleton_.get();
	ltm.input = ozz::make_span(blended_);
	ltm.output = ozz::make_span(models_);
	if (!ltm.Run()) {
		return false;
	}

	Skeleton3D *skel = _resolve_skeleton();
	if (!skel) {
		return true;
	}
	const int n = skeleton_->num_joints();
	if (bone_map_dirty_ || mapped_skeleton_id_ != skel->get_instance_id()) {
		bone_map_.assign(n, -1);
		auto names = skeleton_->joint_names();
		for (int j = 0; j < n; ++j) {
			bone_map_[j] = skel->find_bone(String(names[j]));
		}
		mapped_skeleton_id_ = skel->get_instance_id();
		bone_map_dirty_ = false;
	}
	// Unpack SoA local transforms (4 joints per SoaTransform) into AoS.
	for (int soa = 0; soa < (int)blended_.size(); ++soa) {
		const om::SoaTransform &st = blended_[soa];
		float tx[4], ty[4], tz[4], qx[4], qy[4], qz[4], qw[4], sx[4], sy[4], sz[4];
		om::StorePtrU(st.translation.x, tx);
		om::StorePtrU(st.translation.y, ty);
		om::StorePtrU(st.translation.z, tz);
		om::StorePtrU(st.rotation.x, qx);
		om::StorePtrU(st.rotation.y, qy);
		om::StorePtrU(st.rotation.z, qz);
		om::StorePtrU(st.rotation.w, qw);
		om::StorePtrU(st.scale.x, sx);
		om::StorePtrU(st.scale.y, sy);
		om::StorePtrU(st.scale.z, sz);
		for (int k = 0; k < 4; ++k) {
			const int j = soa * 4 + k;
			if (j >= n) {
				break;
			}
			const int b = bone_map_[j];
			if (b < 0) {
				continue;
			}
			skel->set_bone_pose_position(b, Vector3(tx[k], ty[k], tz[k]));
			skel->set_bone_pose_rotation(b, Quaternion(qx[k], qy[k], qz[k], qw[k]).normalized());
			skel->set_bone_pose_scale(b, Vector3(sx[k], sy[k], sz[k]));
		}
	}
	return true;
}

PackedStringArray OzzPilgrimAnimator::get_joint_names() const {
	PackedStringArray out;
	if (skeleton_) {
		for (const char *nm : skeleton_->joint_names()) {
			out.push_back(String(nm));
		}
	}
	return out;
}

PackedInt32Array OzzPilgrimAnimator::get_joint_parents() const {
	PackedInt32Array out;
	if (skeleton_) {
		for (int16_t p : skeleton_->joint_parents()) {
			out.push_back(p);
		}
	}
	return out;
}

int OzzPilgrimAnimator::get_joint_count() const {
	return skeleton_ ? skeleton_->num_joints() : 0;
}

Transform3D OzzPilgrimAnimator::get_joint_model_transform(int p_joint) const {
	ERR_FAIL_INDEX_V(p_joint, (int)models_.size(), Transform3D());
	return to_godot(models_[p_joint]);
}

double OzzPilgrimAnimator::get_animation_duration(int p_anim) const {
	ERR_FAIL_INDEX_V(p_anim, (int)ANIM_COUNT, 0.0);
	return animations_[p_anim] ? animations_[p_anim]->duration() : 0.0;
}

void OzzPilgrimAnimator::reset_time() {
	for (float &t : times_) {
		t = 0.f;
	}
}

void OzzPilgrimAnimator::_bind_methods() {
	ClassDB::bind_method(D_METHOD("build_default_rig"), &OzzPilgrimAnimator::build_default_rig);
	ClassDB::bind_method(D_METHOD("is_rig_built"), &OzzPilgrimAnimator::is_rig_built);
	ClassDB::bind_method(D_METHOD("setup_skeleton", "skeleton"), &OzzPilgrimAnimator::setup_skeleton);
	ClassDB::bind_method(D_METHOD("advance", "delta"), &OzzPilgrimAnimator::advance);
	ClassDB::bind_method(D_METHOD("get_joint_names"), &OzzPilgrimAnimator::get_joint_names);
	ClassDB::bind_method(D_METHOD("get_joint_parents"), &OzzPilgrimAnimator::get_joint_parents);
	ClassDB::bind_method(D_METHOD("get_joint_count"), &OzzPilgrimAnimator::get_joint_count);
	ClassDB::bind_method(D_METHOD("get_joint_model_transform", "joint"), &OzzPilgrimAnimator::get_joint_model_transform);
	ClassDB::bind_method(D_METHOD("get_animation_duration", "anim"), &OzzPilgrimAnimator::get_animation_duration);
	ClassDB::bind_method(D_METHOD("reset_time"), &OzzPilgrimAnimator::reset_time);

	ClassDB::bind_method(D_METHOD("set_walk_weight", "w"), &OzzPilgrimAnimator::set_walk_weight);
	ClassDB::bind_method(D_METHOD("get_walk_weight"), &OzzPilgrimAnimator::get_walk_weight);
	ClassDB::bind_method(D_METHOD("set_idle_weight", "w"), &OzzPilgrimAnimator::set_idle_weight);
	ClassDB::bind_method(D_METHOD("get_idle_weight"), &OzzPilgrimAnimator::get_idle_weight);
	ClassDB::bind_method(D_METHOD("set_sing_weight", "w"), &OzzPilgrimAnimator::set_sing_weight);
	ClassDB::bind_method(D_METHOD("get_sing_weight"), &OzzPilgrimAnimator::get_sing_weight);
	ClassDB::bind_method(D_METHOD("set_speed", "speed"), &OzzPilgrimAnimator::set_speed);
	ClassDB::bind_method(D_METHOD("get_speed"), &OzzPilgrimAnimator::get_speed);
	ClassDB::bind_method(D_METHOD("set_skeleton_path", "path"), &OzzPilgrimAnimator::set_skeleton_path);
	ClassDB::bind_method(D_METHOD("get_skeleton_path"), &OzzPilgrimAnimator::get_skeleton_path);

	ADD_PROPERTY(PropertyInfo(Variant::FLOAT, "walk_weight", PROPERTY_HINT_RANGE, "0,1,0.01"), "set_walk_weight", "get_walk_weight");
	ADD_PROPERTY(PropertyInfo(Variant::FLOAT, "idle_weight", PROPERTY_HINT_RANGE, "0,1,0.01"), "set_idle_weight", "get_idle_weight");
	ADD_PROPERTY(PropertyInfo(Variant::FLOAT, "sing_weight", PROPERTY_HINT_RANGE, "0,1,0.01"), "set_sing_weight", "get_sing_weight");
	ADD_PROPERTY(PropertyInfo(Variant::FLOAT, "speed", PROPERTY_HINT_RANGE, "0,4,0.01"), "set_speed", "get_speed");
	ADD_PROPERTY(PropertyInfo(Variant::NODE_PATH, "skeleton_path", PROPERTY_HINT_NODE_PATH_VALID_TYPES, "Skeleton3D"), "set_skeleton_path", "get_skeleton_path");

	BIND_CONSTANT(ANIM_WALK);
	BIND_CONSTANT(ANIM_IDLE);
	BIND_CONSTANT(ANIM_SING);
}
