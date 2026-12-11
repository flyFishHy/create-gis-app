import type { GridBounds } from '@gis-kit/spatial-analysis';
import {
  EDGE_BOTTOM,
  EDGE_LEFT,
  EDGE_MASK,
  EDGE_RIGHT,
  EDGE_TOP,
  SAME_RULE_SHIFT,
} from './grid-palette-format.js';
import type { GridFrame } from './grid-frame.js';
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
out vec2 v_local;
out vec2 v_world;
flat out vec2 v_size;
flat out vec4 v_color;
flat out uint v_rule;
flat out uint v_edgeFlags;
void main() {
  vec2 hi = mix(a_boundsHi.xy, a_boundsHi.zw, a_corner);
  vec2 lo = mix(a_boundsLo.xy, a_boundsLo.zw, a_corner);
  v_world = (hi-u_anchorHi) + (lo-u_anchorLo);
  vec2 pixel = u_anchorPixel + u_linear * v_world;
  gl_Position = vec4(pixel.x/u_size.x*2.0-1.0, 1.0-pixel.y/u_size.y*2.0, 0.0, 1.0);
  v_size = ((a_boundsHi.zw-a_boundsHi.xy) + (a_boundsLo.zw-a_boundsLo.xy))*u_scale;
  v_local = a_corner;
  v_color = a_color;
  v_rule = a_rule;
  v_edgeFlags = a_edgeFlags;
}`;

const fragment = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_local;
in vec2 v_world;
flat in vec2 v_size;
flat in vec4 v_color;
flat in uint v_rule;
flat in uint v_edgeFlags;
uniform vec4 u_clip;
uniform bool u_clipping;
uniform uint u_filter;
uniform vec4 u_stroke;
uniform float u_width;
uniform float u_fillOpacity;
uniform bool u_highlight;
uniform float u_dpr;
out vec4 outColor;

float sideCoverage(float distance, float width, float soft, uint mask, uint side) {
  if ((mask & side) == 0u) {
    return 1.0-smoothstep(width-soft,width+soft,distance);
  }
  // The sample covers part of the centered stroke, but the quad owns this fragment.
  float halfWidth = 0.5*width;
  float span = 2.0*soft;
  float high = clamp((halfWidth+soft-distance)/span,0.0,1.0);
  float low = clamp((-halfWidth+soft-distance)/span,0.0,1.0);
  return max(0.0,high-low);
}

float gridCoverage(float width, float soft, uint mask) {
  vec2 low = v_local*v_size;
  vec2 high = (vec2(1.0)-v_local)*v_size;
  float horizontal = max(sideCoverage(low.x,width,soft,mask,${EDGE_LEFT}u),
                         sideCoverage(high.x,width,soft,mask,${EDGE_RIGHT}u));
  float vertical = max(sideCoverage(low.y,width,soft,mask,${EDGE_BOTTOM}u),
                       sideCoverage(high.y,width,soft,mask,${EDGE_TOP}u));
  return max(horizontal,vertical);
}

void main() {
  if (u_clipping && (any(lessThan(v_world,u_clip.xy)) || any(greaterThanEqual(v_world,u_clip.zw)))) {
    discard;
  }
  if (!u_highlight && u_filter!=0u && v_rule!=u_filter) {
    discard;
  }
  float fill = u_highlight ? 0.0 : v_color.a*u_fillOpacity;
  float width = u_highlight ? 2.0 : u_width;
  vec4 ink = u_highlight ? vec4(0.9843,0.7490,0.1412,1.0) : u_stroke;
  float suppress = u_highlight ? 0.0 : max(3.0,2.0*width+1.0);
  float stroke = 0.0;
  if (ink.a>0.0 && width>0.0 && min(v_size.x,v_size.y)>suppress) {
    float soft = 0.5/u_dpr;
    uint edges = u_filter==0u ? v_edgeFlags : v_edgeFlags >> ${SAME_RULE_SHIFT}u;
    uint mask = u_highlight ? 0u : edges & ${EDGE_MASK}u;
    stroke = ink.a*gridCoverage(width,soft,mask);
  }
  float uncovered = fill*(1.0-stroke);
  outColor = vec4(ink.rgb*stroke+v_color.rgb*uncovered, stroke+uncovered);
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
  'width',
  'fillOpacity',
  'highlight',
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
  frame: GridFrame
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
  gl.uniform1f(at('width'), style.base.strokeWidth);
  gl.uniform1f(at('fillOpacity'), style.base.fillOpacity);
  gl.uniform1ui(at('filter'), filter);
  gl.uniform1i(at('highlight'), 0);
}
