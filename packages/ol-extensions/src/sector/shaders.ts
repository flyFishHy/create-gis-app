export const vertexShader = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_quad;
layout(location=1) in vec2 a_center;
layout(location=2) in float a_radius;
layout(location=3) in vec2 a_heading;
layout(location=4) in float a_halfAngle;
layout(location=5) in vec4 a_color;
layout(location=6) in vec2 a_centerLow;

uniform mat2 u_worldToPixel;
uniform vec4 u_anchor;
uniform vec2 u_viewport;
uniform float u_resolution;
uniform float u_strokeWidth;

out vec2 v_localPx;
out vec2 v_worldOffset;
flat out float v_radiusPx;
flat out float v_halfAngle;
flat out vec4 v_color;

void main() {
  float pad = (u_strokeWidth * 0.5 + 2.0) * u_resolution;
  float halfWidth = a_radius * sin(a_halfAngle);
  vec2 local = vec2(a_quad.x * (halfWidth + pad), mix(-pad, a_radius + pad, a_quad.y));
  vec2 right = vec2(a_heading.y, -a_heading.x);
  vec2 center = (a_center - u_anchor.xy) + a_centerLow;
  v_worldOffset = center + right * local.x + a_heading * local.y;
  vec2 pixel = u_anchor.zw + u_worldToPixel * v_worldOffset;
  gl_Position = vec4(2.0 * pixel.x / u_viewport.x - 1.0,
                     1.0 - 2.0 * pixel.y / u_viewport.y, 0.0, 1.0);
  v_localPx = local / u_resolution;
  v_radiusPx = a_radius / u_resolution;
  v_halfAngle = a_halfAngle;
  v_color = a_color;
}
`;

export const fragmentShader = `#version 300 es
precision highp float;
in vec2 v_localPx;
in vec2 v_worldOffset;
flat in float v_radiusPx;
flat in float v_halfAngle;
flat in vec4 v_color;

uniform float u_strokeWidth;
uniform vec4 u_strokeColor;
uniform float u_fillOpacity;
uniform bool u_hasClip;
uniform vec4 u_clip;
out vec4 outColor;

float distanceToSegment(vec2 p, vec2 endpoint) {
  float t = clamp(dot(p, endpoint) / max(dot(endpoint, endpoint), 1e-20), 0.0, 1.0);
  return length(p - endpoint * t);
}

float sectorDistance(vec2 p, float radius, float halfAngle) {
  float s = sin(halfAngle);
  float c = max(0.0, cos(halfAngle));
  vec2 left = radius * vec2(-s, c);
  vec2 right = radius * vec2(s, c);
  float radial = length(p);
  bool inAngle = p.y * s >= abs(p.x) * c;
  float arcDistance = inAngle ? abs(radial - radius) : min(length(p - left), length(p - right));
  float boundary = min(arcDistance, min(distanceToSegment(p, left), distanceToSegment(p, right)));
  return inAngle && radial <= radius ? -boundary : boundary;
}

void main() {
  float d = sectorDistance(v_localPx, v_radiusPx, v_halfAngle);
  float aa = max(0.5 * fwidth(d), 0.0001);
  if (u_hasClip && (any(lessThan(v_worldOffset, u_clip.xy)) ||
                    any(greaterThan(v_worldOffset, u_clip.zw)))) {
    discard;
  }

  float fillAlpha = u_fillOpacity * v_color.a * (1.0 - smoothstep(-aa, aa, d));
  float strokeAlpha = 0.0;
  if (u_strokeWidth > 0.0) {
    strokeAlpha = u_strokeColor.a * (1.0 - smoothstep(-aa, aa, abs(d) - u_strokeWidth * 0.5));
  }
  float fillUnderStroke = fillAlpha * (1.0 - strokeAlpha);
  outColor = vec4(u_strokeColor.rgb * strokeAlpha + v_color.rgb * fillUnderStroke,
                  strokeAlpha + fillUnderStroke);
}
`;
