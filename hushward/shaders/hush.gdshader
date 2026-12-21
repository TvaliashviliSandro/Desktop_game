shader_type spatial;
render_mode blend_mix, depth_draw_never, cull_disabled, unshaded;
// The Hush: a slow, light-eating sea of fog. Its surface is dark and soft; it swallows the
// ground under it (depth fade) and breathes.

uniform vec3 deep_color : source_color = vec3(0.015, 0.018, 0.03);
uniform vec3 edge_color : source_color = vec3(0.16, 0.18, 0.26);
uniform float fade_depth = 6.0;
uniform sampler2D depth_tex : hint_depth_texture, filter_linear;

varying vec3 wpos;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
	vec2 i = floor(p); vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.1; a *= 0.5; } return s; }

void vertex() {
	wpos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	float t = TIME * 0.05;
	float n = fbm(wpos.xz * 0.04 + vec2(t, -t * 0.7)) * 0.6 + fbm(wpos.xz * 0.15 - vec2(t * 2.0, t)) * 0.4;
	float depth = texture(depth_tex, SCREEN_UV).r;
	vec4 world = INV_VIEW_MATRIX * INV_PROJECTION_MATRIX * vec4(SCREEN_UV * 2.0 - 1.0, depth, 1.0);
	world.xyz /= world.w;
	float under = clamp((wpos.y - world.y) / fade_depth, 0.0, 1.0);
	vec3 col = mix(edge_color, deep_color, smoothstep(0.0, 1.0, under * 0.8 + n * 0.5));
	// faint cold glints, like breath
	col += vec3(0.25, 0.3, 0.45) * pow(n, 6.0) * 0.6;
	ALBEDO = col;
	// fade out toward the edge of the sheet so it never shows a hard horizon line
	float edge = 1.0 - smoothstep(700.0, 1900.0, length(wpos.xz - (INV_VIEW_MATRIX[3].xz)));
	ALPHA = clamp(under * 1.4 + 0.15, 0.0, 0.97) * edge;
}
