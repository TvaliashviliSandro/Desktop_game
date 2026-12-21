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

// Rock relief height in world space: big chunky plates + fine grain (+ Material Maker texture).
float relief(vec3 p, vec3 w) {
	float h = fbm(p * 0.45) * 0.9 + fbm(p * 1.9) * 0.28 + fbm(p * 6.0) * 0.06;
	return h;
}

void fragment() {
	vec3 n0 = normalize(wnorm);
	vec3 w = pow(abs(n0), vec3(4.0));
	w /= (w.x + w.y + w.z);

	float flat0 = smoothstep(0.45, 0.97, n0.y);
	float rel_h = wpos.y + wpos.z * snow_rise; // height above the local valley ramp
	float drift = fbm(wpos * 0.35 + vec3(0.0, 0.0, wpos.x * 0.05));
	float snow_amt = flat0 * smoothstep(snow_line - 14.0, snow_line + 10.0, rel_h + fbm(wpos * 0.12) * 16.0);
	snow_amt *= smoothstep(0.25, 0.7, drift + flat0 * 0.35);

	// --- Bump: perturb the real lighting normal with the relief gradient (less under snow).
	float e = 0.08;
	float h0 = relief(wpos, w);
	vec3 grad = vec3(relief(wpos + vec3(e, 0, 0), w) - h0,
					 relief(wpos + vec3(0, e, 0), w) - h0,
					 relief(wpos + vec3(0, 0, e), w) - h0) / e;
	float detail_tex = 0.5;
	if (has_rock_textures) {
		detail_tex = dot(triplanar_tex(rock_albedo, wpos, w), vec3(0.333));
	}
	float bump = mix(0.55, 0.12, snow_amt);
	vec3 n = normalize(n0 - (grad - n0 * dot(grad, n0)) * bump);
	NORMAL = normalize((VIEW_MATRIX * vec4(n, 0.0)).xyz);

	// --- Colour
	// Strata: horizontal rock layers give mountains a readable scale.
	float strata = sin(wpos.y * 1.3 + fbm(wpos * 0.12) * 7.0) * 0.5 + 0.5;
	float grain = fbm(wpos * 1.3);
	vec3 rock = mix(rock_dark, rock_color, clamp(strata * 0.45 + h0 * 0.6 + grain * 0.25, 0.0, 1.0));
	rock *= mix(0.65, 1.35, smoothstep(0.2, 0.6, detail_tex));
	// cavities darker, exposed edges lighter (fake curvature from the relief)
	rock *= mix(0.75, 1.15, smoothstep(0.3, 0.75, h0));
	// a faint cold-blue sheen on steep faces, warm-grey on gentler ones
	rock = mix(rock * vec3(0.92, 0.95, 1.08), rock * vec3(1.05, 1.0, 0.95), flat0);

	float flatness = smoothstep(0.45, 0.97, n.y);
	float moss_amt = flatness * (1.0 - smoothstep(4.0, 18.0, rel_h + fbm(wpos * 0.3) * 8.0));
	moss_amt *= smoothstep(0.3, 0.6, fbm(wpos * 0.5 + 3.0));

	vec3 col = rock;
	col = mix(col, moss_color * (0.75 + grain * 0.5), moss_amt);
	col = mix(col, snow_color * (0.92 + grain * 0.1), snow_amt);

	// Worn trails left by pilgrims' feet
	vec2 tuv = (wpos.xz - trail_rect.xy) / trail_rect.zw;
	if (tuv.x > 0.0 && tuv.y > 0.0 && tuv.x < 1.0 && tuv.y < 1.0) {
		float t = texture(trail_map, tuv).r * flatness;
		col = mix(col, vec3(0.2, 0.15, 0.11), clamp(t, 0.0, 0.8));
	}

	// Ground swallowed by the Hush loses its colour
	float hushed = 1.0 - smoothstep(hush_level - 0.5, hush_level + 1.5, wpos.y);
	col = mix(col, vec3(dot(col, vec3(0.33))) * 0.35, hushed);

	ALBEDO = col;
	ROUGHNESS = mix(0.9, 0.45, snow_amt);
	SPECULAR = mix(0.3, 0.6, snow_amt);
	// snow glitter
	EMISSION = vec3(0.6, 0.7, 1.0) * snow_amt * pow(max(0.0, fbm(wpos * 9.0) - 0.62) * 2.6, 6.0) * 0.6;
}
