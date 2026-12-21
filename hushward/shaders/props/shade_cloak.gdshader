shader_type spatial;
render_mode cull_disabled, depth_draw_always;
// A shade's cloak: near-black cloth with a faint cold rim, frayed toward the hem.

uniform vec3 body_color : source_color = vec3(0.012, 0.012, 0.02);
uniform vec3 rim_color : source_color = vec3(0.35, 0.5, 0.85);
uniform float rim_power = 4.0;
uniform float rim_strength = 0.45;
uniform float fade = 1.0;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
	vec2 i = floor(p); vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

void fragment() {
	// UV.y: 0 at the hem, 1 at the hood tip
	float n = vnoise(vec2(UV.x * 28.0, UV.y * 6.0 - TIME * 0.6));
	// face opening in the front of the hood (UV.x = 0.5 faces forward)
	vec2 fh = (UV - vec2(0.5, 0.635)) / vec2(0.085, 0.085);
	if (dot(fh, fh) < 1.0) { discard; }
	float hem = smoothstep(0.0, 0.22, UV.y + (n - 0.5) * 0.25);
	ALBEDO = body_color;
	ROUGHNESS = 1.0;
	SPECULAR = 0.0;
	float rim = pow(1.0 - clamp(abs(dot(NORMAL, VIEW)), 0.0, 1.0), rim_power);
	EMISSION = rim_color * rim * rim_strength * (0.6 + 0.4 * n);
	ALPHA = clamp(hem * 0.97 * fade, 0.0, 1.0);
}
