shader_type spatial;
// T1-01 Walkability view: translucent green over the baked navmesh, with a world-space grid
// so it reads as an overlay rather than as painted ground. Vertex alpha fades the rim.
render_mode unshaded, blend_mix, cull_disabled, depth_draw_never, shadows_disabled, fog_disabled;

uniform vec4 tint : source_color = vec4(0.25, 1.0, 0.45, 1.0);
uniform float alpha = 0.32;
uniform float grid = 1.0;
uniform float pulse = 0.0;

varying vec3 wpos;

void vertex() {
	wpos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	vec2 g = abs(fract(wpos.xz / grid - 0.5) - 0.5) / fwidth(wpos.xz / grid);
	float line = 1.0 - clamp(min(g.x, g.y), 0.0, 1.0);
	float rim = COLOR.a;
	ALBEDO = mix(tint.rgb * 0.8, vec3(0.85, 1.0, 0.85), line * 0.6);
	ALPHA = (alpha * (0.45 + 0.55 * rim) + line * 0.35 * rim) * (0.9 + 0.1 * pulse);
}
