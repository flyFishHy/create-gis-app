import type { GridBounds } from '@gis-kit/spatial-analysis';
import {
  EDGE_BOTTOM,
  EDGE_LEFT,
  EDGE_LB,
  EDGE_RB,
  EDGE_LT,
  EDGE_RT,
  EDGE_RIGHT,
  EDGE_TOP,
  SAME_RULE_SHIFT,
} from './grid-palette-format.js';
import type { GridFrame, gridStroke } from './grid-frame.js';
import type { NormalGridStyle } from './grid-style.js';
import { splitPosition } from './layout.js';
import { GridRenderError } from './types.js';

const vertex = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec2 a_corner;
layout(location=1) in vec4 a_boundsHi;
layout(location=2) in vec4 a_boundsLo;
layout(location=3) in vec4 a_color;
layout(location=4) in uint a_rule;
layout(location=5) in uint a_edgeFlags;
uniform vec2 u_anchorHi;
uniform vec2 u_anchorLo;
uniform vec2 u_anchorPixel;
uniform mat2 u_linear;
uniform vec2 u_size;
uniform vec2 u_scale;
uniform bool u_highlight;
uniform vec3 u_band;
flat out vec4 v_rect;
flat out vec4 v_color;
flat out uint v_rule;
flat out uint v_edgeFlags;
void main() {
  vec2 lo = (a_boundsHi.xy-u_anchorHi)+(a_boundsLo.xy-u_anchorLo);
  vec2 hi = (a_boundsHi.zw-u_anchorHi)+(a_boundsLo.zw-u_anchorLo);
  v_rect = vec4(lo,hi);
  vec2 pos = mix(lo,hi,a_corner);
  if (!u_highlight && u_band.z > 0.0) pos += (2.0*a_corner-1.0)*u_band.z/u_scale;
  vec2 pixel = u_anchorPixel + u_linear * pos;
  gl_Position = vec4(pixel.x/u_size.x*2.0-1.0, 1.0-pixel.y/u_size.y*2.0, 0.0, 1.0);
  v_color = a_color;
  v_rule = a_rule;
  v_edgeFlags = a_edgeFlags;
}`;

const fragment = `#version 300 es
precision highp float;
precision highp int;
flat in vec4 v_rect;
flat in vec4 v_color;
flat in uint v_rule;
flat in uint v_edgeFlags;
uniform vec4 u_clip;
uniform bool u_clipping;
uniform uint u_filter;
uniform vec4 u_stroke;
uniform vec3 u_band;
uniform mat2 u_inverse;
uniform vec2 u_anchorPixel;
uniform vec2 u_scale;
uniform vec2 u_size;
uniform vec2 u_backing;
uniform float u_fillOpacity;
uniform bool u_highlight;
uniform vec4 u_highlightColor;
uniform float u_highlightWidth;
uniform float u_dpr;
out vec4 outColor;

bool has(uint mask, uint bit) { return (mask & bit) != 0u; }

// Empty quadrants: X expansion wins ties. Both candidates compare the same two distances.
bool ownsSample(vec2 lo, vec2 hi) {
  uint mask = u_filter == 0u ? v_edgeFlags : v_edgeFlags >> ${SAME_RULE_SHIFT}u;
  bool left = lo.x < 0.0;
  bool bottom = lo.y < 0.0;
  bool x = left || hi.x <= 0.0;
  bool y = bottom || hi.y <= 0.0;
  if (x && has(mask, left ? ${EDGE_LEFT}u : ${EDGE_RIGHT}u)) return false;
  if (y && has(mask, bottom ? ${EDGE_BOTTOM}u : ${EDGE_TOP}u)) return false;
  uint south = left ? ${EDGE_LB}u : ${EDGE_RB}u;
  uint north = left ? ${EDGE_LT}u : ${EDGE_RT}u;
  if (x && y) return !has(mask, bottom ? south : north);
  if (x) {
    float dx = -min(lo.x,hi.x);
    return !(has(mask,south) && lo.y < dx) && !(has(mask,north) && hi.y < dx);
  }
  float dy = -min(lo.y,hi.y);
  return !(has(mask,bottom ? ${EDGE_LB}u : ${EDGE_LT}u) && lo.x <= dy)
      && !(has(mask,bottom ? ${EDGE_RB}u : ${EDGE_RT}u) && hi.x <= dy);
}

float band(float d) {
  float h = u_band.x;
  float s = u_band.y;
  return clamp((h+s-d)/(2.0*s),0.0,1.0) - clamp((-h+s-d)/(2.0*s),0.0,1.0);
}

void main() {
  if (!u_highlight && u_filter!=0u && v_rule!=u_filter) discard;
  float fill = v_color.a*u_fillOpacity;
  if (!u_clipping && !u_highlight && u_band.z == 0.0) {
    outColor = vec4(v_color.rgb*fill,fill);
    return;
  }
  vec2 css = vec2(gl_FragCoord.x,u_backing.y-gl_FragCoord.y)*(u_size/u_backing);
  vec2 p = u_inverse*(css-u_anchorPixel);
  if (u_clipping && (any(lessThan(p,u_clip.xy)) || any(greaterThanEqual(p,u_clip.zw)))) discard;
  if (!u_highlight && u_band.z == 0.0) {
    outColor = vec4(v_color.rgb*fill,fill);
    return;
  }
  vec2 lo = (p-v_rect.xy)*u_scale;
  vec2 hi = (v_rect.zw-p)*u_scale;
  vec2 nearest = min(lo,hi);
  float d = min(nearest.x,nearest.y);
  if (u_highlight) {
    float soft = 0.5/u_dpr;
    float alpha = u_highlightColor.a*(1.0-smoothstep(u_highlightWidth-soft,u_highlightWidth+soft,d));
    outColor = vec4(u_highlightColor.rgb*alpha,alpha);
    return;
  }
  bool inside = all(greaterThanEqual(lo,vec2(0))) && all(greaterThan(hi,vec2(0)));
  if (!inside) {
    if (-d >= u_band.z || !ownsSample(lo,hi)) discard;
    fill = 0.0;
  }
  float stroke = u_stroke.a*band(abs(d));
  float uncovered = fill*(1.0-stroke);
  outColor = vec4(u_stroke.rgb*stroke+v_color.rgb*uncovered, stroke+uncovered);
}`;

const names = [
  'anchorHi',
  'anchorLo',
  'anchorPixel',
  'linear',
  'size',
  'scale',
  'clip',
  'clipping',
  'filter',
  'stroke',
  'band',
  'inverse',
  'backing',
  'fillOpacity',
  'highlight',
  'highlightColor',
  'highlightWidth',
  'dpr',
];

export interface GridProgram {
  readonly program: WebGLProgram;
  readonly uniforms: ReadonlyMap<string, WebGLUniformLocation>;
}

function webglError(message: string): never {
  throw new GridRenderError('GRID_WEBGL', message);
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    webglError('Could not create grid shader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    webglError('Grid shader compilation failed: ' + (message ?? 'unknown error'));
  }
  return shader;
}

export function createGridProgram(gl: WebGL2RenderingContext): GridProgram {
  const program = gl.createProgram();
  if (!program) {
    webglError('Could not create grid program');
  }
  const shaders: WebGLShader[] = [];
  try {
    shaders.push(compile(gl, gl.VERTEX_SHADER, vertex));
    shaders.push(compile(gl, gl.FRAGMENT_SHADER, fragment));
    for (const shader of shaders) {
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      webglError('Grid program link failed: ' + (gl.getProgramInfoLog(program) ?? 'unknown error'));
    }
    const uniforms = new Map<string, WebGLUniformLocation>();
    for (const name of names) {
      const location = gl.getUniformLocation(program, 'u_' + name);
      if (location === null) {
        webglError('Grid uniform unavailable: ' + name);
      }
      uniforms.set(name, location);
    }
    return { program, uniforms };
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    for (const shader of shaders) {
      gl.deleteShader(shader);
    }
  }
}

function relative(bounds: GridBounds, [xx, yy]: GridFrame['center']): Float32Array<ArrayBuffer> {
  return Float32Array.of(bounds[0] - xx, bounds[1] - yy, bounds[2] - xx, bounds[3] - yy);
}

export function bindGridFrame(
  gl: WebGL2RenderingContext,
  linked: GridProgram,
  frame: GridFrame,
  stroke: ReturnType<typeof gridStroke>
): void {
  const { program, uniforms } = linked;
  const at = (name: string) => uniforms.get(name) ?? null;
  const [xhi, xlo] = splitPosition(frame.center[0]);
  const [yhi, ylo] = splitPosition(frame.center[1]);
  gl.useProgram(program);
  gl.uniform2f(at('anchorHi'), xhi, yhi);
  gl.uniform2f(at('anchorLo'), xlo, ylo);
  gl.uniform2f(at('anchorPixel'), ...frame.anchorPixel);
  gl.uniform2f(at('size'), ...frame.size);
  gl.uniform2f(at('scale'), ...frame.cssUnits);
  gl.uniformMatrix2fv(at('linear'), false, Float32Array.from(frame.linear));
  gl.uniform3f(at('band'), stroke.half, stroke.soft, stroke.radius);
  gl.uniformMatrix2fv(at('inverse'), false, Float32Array.from(frame.inverse));
  gl.uniform2f(at('backing'), gl.drawingBufferWidth, gl.drawingBufferHeight);
  gl.uniform1f(at('dpr'), frame.pixelRatio);
  gl.uniform1i(at('clipping'), Number(!!frame.clip));
  if (frame.clip) {
    gl.uniform4fv(at('clip'), relative(frame.clip, frame.center));
  }
}

export function bindGridStyle(
  gl: WebGL2RenderingContext,
  { uniforms }: GridProgram,
  style: NormalGridStyle,
  filter: number
): void {
  const at = (name: string) => uniforms.get(name) ?? null;
  const [rr, gg, bb, alpha] = style.stroke;
  gl.uniform4f(
    at('stroke'),
    rr / 255,
    gg / 255,
    bb / 255,
    (alpha / 255) * style.base.strokeOpacity
  );

  gl.uniform1f(at('fillOpacity'), style.base.fillOpacity);
  gl.uniform1ui(at('filter'), filter);
  gl.uniform1i(at('highlight'), 0);
}
