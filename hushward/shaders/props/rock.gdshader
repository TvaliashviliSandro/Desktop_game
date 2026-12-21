shader_type spatial;
// Stylised rock: triplanar Material Maker albedo (contrast-stretched) tinted cold grey,
// darker in surface dips, with soft moss and a frost dusting on upward faces.

uniform sampler2D albedo_tex : filter_linear_mipmap, repeat_enable; // sampled as raw sRGB values on purpose (contrast stretch below)
uniform vec3 tint : source_color = vec3(0.46, 0.48, 0.53);
uniform vec3 dark_tint : source_color = vec3(0.17, 0.18, 0.21);
uniform vec3 snow_color : source_color = vec3(0.80, 0.85, 0.94);
uniform vec3 moss_color : source_color = vec3(0.20, 0.26, 0.20);
uniform float tex_scale = 0.3;
uniform float snow_amount = 1.0;

varying vec3 w_pos;
varying vec3 w_nrm;

void vertex() {
	w_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	w_nrm = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
}

float tri(vec3 p, vec3 n, float s) {
	vec3 w = pow(abs(n), vec3(4.0));
	w /= (w.x + w.y + w.z);
	float x = dot(texture(albedo_tex, p.zy * s).rgb, vec3(0.333));
	float y = dot(texture(albedo_tex, p.xz * s).rgb, vec3(0.333));
	float z = dot(texture(albedo_tex, p.xy * s).rgb, vec3(0.333));
	return x * w.x + y * w.y + z * w.z;
}

void fragment() {
	// the source texture is low contrast: stretch it to -1..1
	float d = clamp((tri(w_pos, w_nrm, tex_scale) - 0.36) / 0.07, -1.0, 1.0);
	float d2 = clamp((tri(w_pos * 2.7 + 13.0, w_nrm, tex_scale) - 0.36) / 0.07, -1.0, 1.0);
	float detail = d * 0.65 + d2 * 0.35;
	float tone = COLOR.r;
	float cavity = COLOR.g;
	vec3 base = mix(dark_tint, tint, clamp(0.55 + detail * 0.28 + (tone - 0.5) * 0.5, 0.0, 1.0));
	base *= mix(0.55, 1.05, cavity);
	float up = w_nrm.y;
	float moss = smoothstep(0.2, 0.5, up) * (1.0 - smoothstep(0.55, 0.8, up)) * smoothstep(0.1, 0.6, -detail + 0.4) * 0.45;
	base = mix(base, moss_color * (0.8 + detail * 0.2), moss * snow_amount);
	float snow = smoothstep(0.55, 0.8, up + detail * 0.18 + (cavity - 0.5) * 0.2) * snow_amount;
	base = mix(base, snow_color, snow);
	ALBEDO = base;
	ROUGHNESS = mix(0.9, 0.55, snow);
	SPECULAR = 0.35;
	float rim = pow(1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0), 4.0);
	EMISSION = vec3(0.10, 0.14, 0.24) * rim * 0.2;
}
