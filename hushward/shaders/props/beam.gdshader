shader_type spatial;
render_mode unshaded, blend_add, cull_disabled, depth_draw_never, shadows_disabled;
// Soft vertical light shaft: fades at the base and the top and toward its silhouette edges.

uniform vec4 color : source_color = vec4(0.7, 0.8, 1.0, 1.0);
uniform float strength = 0.18;
uniform float height = 120.0;
varying float v;

void vertex() {
	// 0 at the top, 1 at the base (local Y of a centred CylinderMesh)
	v = 0.5 - VERTEX.y / height;
}

void fragment() {
	float along = smoothstep(1.0, 0.78, v) * pow(smoothstep(0.0, 0.7, v), 2.0);
	float facing = abs(dot(NORMAL, VIEW));
	float edge = pow(facing, 3.0);
	float shimmer = 0.85 + 0.15 * sin(TIME * 0.7 + v * 40.0);
	ALBEDO = color.rgb * strength * along * edge * shimmer * color.a * 4.5;
}
