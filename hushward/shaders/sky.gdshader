shader_type sky;
// Night sky: deep blue gradient, stars that twinkle, a moon with a soft halo, a faint drifting
// band of light (the "veil"), and a pale glow along the horizon. The moon sits where the
// DirectionalLight "sun" points, so shadows and sky agree.

uniform vec3 zenith : source_color = vec3(0.012, 0.02, 0.055);
uniform vec3 mid : source_color = vec3(0.05, 0.075, 0.15);
uniform vec3 horizon : source_color = vec3(0.2, 0.23, 0.33);
uniform vec3 ground : source_color = vec3(0.03, 0.035, 0.05);
uniform vec3 moon_color : source_color = vec3(0.92, 0.95, 1.0);
uniform vec3 veil_color : source_color = vec3(0.25, 0.45, 0.6);

float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
	vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
	return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
			   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.02; a *= 0.5; } return s; }

void sky() {
	vec3 d = EYEDIR;
	float h = d.y;
	vec3 col;
	if (h > 0.0) {
		col = mix(horizon, mid, smoothstep(0.0, 0.25, h));
		col = mix(col, zenith, smoothstep(0.25, 0.9, h));
	} else {
		col = mix(horizon * 0.6, ground, smoothstep(0.0, 0.2, -h));
	}
	if (AT_CUBEMAP_PASS) {
		COLOR = col;
	} else {
		// stars: a few bright, many faint; twinkle slowly; fade near the horizon
		vec3 sp = d * 420.0;
		float s = hash(floor(sp));
		float star = smoothstep(0.9965, 1.0, s) * (0.6 + 0.4 * sin(TIME * (1.0 + s * 4.0) + s * 60.0));
		float faint = smoothstep(0.985, 1.0, hash(floor(d * 900.0))) * 0.25;
		float star_fade = smoothstep(0.02, 0.25, h);
		col += vec3(0.85, 0.9, 1.0) * (star * 1.4 + faint) * star_fade;
		// the veil: a soft drifting band of cold light across the sky
		float band = exp(-pow((dot(d, normalize(vec3(0.35, 0.55, -0.75))) - 0.15) * 3.2, 2.0));
		float wisps = fbm(d * 3.0 + vec3(TIME * 0.004, 0.0, TIME * 0.002));
		col += veil_color * band * smoothstep(0.35, 0.85, wisps) * 0.22 * star_fade;
		// moon (from the first directional light) with halo
		if (LIGHT0_ENABLED) {
			vec3 m = -LIGHT0_DIRECTION;
			float a = dot(d, m);
			float disc = smoothstep(0.99955, 0.9997, a);
			float craters = 0.82 + 0.18 * fbm(d * 380.0);
			col = mix(col, moon_color * craters * 2.2, disc);
			col += moon_color * pow(max(a, 0.0), 900.0) * 0.6;
			col += moon_color * pow(max(a, 0.0), 40.0) * 0.12;
		}
		// pale glow at the horizon (distant snow catching the moon)
		col += horizon * 0.35 * exp(-abs(h) * 14.0);
		COLOR = col;
	}
}
