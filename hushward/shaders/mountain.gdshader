shader_type spatial;
// Mountain surface: triplanar rock with snow on flat high ground and moss/grass low down.
// Textures are optional (Material Maker outputs); without them everything is procedural.

uniform sampler2D rock_albedo : source_color, filter_linear_mipmap, repeat_enable, hint_default_white;
uniform sampler2D rock_normal : hint_normal, filter_linear_mipmap, repeat_enable;
uniform bool has_rock_textures = false;
uniform float tex_scale = 0.18;
uniform vec3 rock_color : source_color = vec3(0.30, 0.31, 0.34);
uniform vec3 rock_dark : source_color = vec3(0.14, 0.14, 0.17);
uniform vec3 snow_color : source_color = vec3(0.86, 0.90, 0.97);
uniform vec3 moss_color : source_color = vec3(0.17, 0.24, 0.16);
uniform float snow_rise = 0.10;   // matches WorldTerrain.RISE_PER_METER
uniform float snow_line = 34.0;   // height above the local ramp where snow starts
uniform float hush_level = -1000.0;
// Worn trails: a texture painted where pilgrims walk, mapped over a world-space window.
uniform sampler2D trail_map : filter_linear, hint_default_black;
uniform vec4 trail_rect = vec4(0.0, 0.0, 1.0, 1.0); // x, z origin, x, z size

varying vec3 wpos;
varying vec3 wnorm;

float hash(vec3 p) {
	p = fract(p * 0.3183099 + 0.1);
	p *= 17.0;
	return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float vnoise(vec3 x) {
	vec3 i = floor(x);
	vec3 f = fract(x);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(mix(hash(i + vec3(0, 0, 0)), hash(i + vec3(1, 0, 0)), f.x),
				   mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
			   mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
				   mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

float fbm(vec3 p) {
	float a = 0.5;
	float s = 0.0;
	for (int i = 0; i < 4; i++) {
		s += a * vnoise(p);
		p *= 2.03;
		a *= 0.5;
	}
	return s;
}

void vertex() {
	wpos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	wnorm = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
}

vec3 triplanar_tex(sampler2D tex, vec3 p, vec3 w) {
	return texture(tex, p.zy * tex_scale).rgb * w.x
		 + texture(tex, p.xz * tex_scale).rgb * w.y
		 + texture(tex, p.xy * tex_scale).rgb * w.z;
}

void fragment() {
	vec3 n = normalize(wnorm);
	vec3 w = pow(abs(n), vec3(4.0));
	w /= (w.x + w.y + w.z);

	// Strata: horizontal rock layers give mountains a readable scale.
	float strata = sin(wpos.y * 1.7 + fbm(wpos * 0.15) * 6.0) * 0.5 + 0.5;
	float grain = fbm(wpos * 1.3);
	vec3 rock = mix(rock_dark, rock_color, clamp(strata * 0.6 + grain * 0.7, 0.0, 1.0));
	if (has_rock_textures) {
		// Material Maker rock: use its luminance only, so it adds detail without warming the palette
		float detail = dot(triplanar_tex(rock_albedo, wpos, w), vec3(0.333));
		rock *= mix(0.55, 1.55, smoothstep(0.2, 0.55, detail));
	}

	float flatness = smoothstep(0.45, 0.97, n.y);
	float rel_h = wpos.y + wpos.z * snow_rise; // height above the local valley ramp
	float drift = fbm(wpos * 0.35 + vec3(0.0, 0.0, wpos.x * 0.05));
	float snow_amt = flatness * smoothstep(snow_line - 14.0, snow_line + 10.0, rel_h + fbm(wpos * 0.12) * 16.0);
	snow_amt *= smoothstep(0.25, 0.7, drift + flatness * 0.35);
	float moss_amt = flatness * (1.0 - smoothstep(4.0, 18.0, rel_h + fbm(wpos * 0.3) * 8.0));

	vec3 col = rock;
	col = mix(col, moss_color * (0.7 + grain * 0.6), moss_amt);
	col = mix(col, snow_color * (0.9 + grain * 0.15), snow_amt);

	// Worn trails left by pilgrims' feet
	vec2 tuv = (wpos.xz - trail_rect.xy) / trail_rect.zw;
	if (tuv.x > 0.0 && tuv.y > 0.0 && tuv.x < 1.0 && tuv.y < 1.0) {
		float t = texture(trail_map, tuv).r * flatness;
		col = mix(col, vec3(0.36, 0.30, 0.24), clamp(t, 0.0, 0.85));
	}

	// Ground swallowed by the Hush loses its colour
	float hushed = 1.0 - smoothstep(hush_level - 0.5, hush_level + 1.5, wpos.y);
	col = mix(col, vec3(dot(col, vec3(0.33))) * 0.35, hushed);

	ALBEDO = col;
	ROUGHNESS = mix(0.92, 0.55, snow_amt);
	SPECULAR = 0.35;
	if (has_rock_textures) {
		// detail normal from the rock texture's luminance slope (cheap)
		// (detail normals skipped: naive triplanar tangent normals look wrong on voxel meshes)
	}
}
