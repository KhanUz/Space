// Shaders the user writes, for one card or for the whole wall.
//
// The user writes one GLSL function and nothing else:
//
//   vec4 effect(vec2 uv, vec4 color, float time)
//
//   uv     position in the picture: (0, 0) top-left, (1, 1) bottom-right
//   color  the colour of the picture at that point, alpha not premultiplied
//   time   seconds since the wall was shown, for animation
//
// Inside it, pick(uv) reads the picture at any point, which allows
// distortion, blur and echoes of what is elsewhere in the picture.
//
// Several shaders are put in a row by separating them with a line that
// holds only "---". Each takes the output of the one before it.
//
// A shader cannot touch the page: the browser compiles it for the GPU and
// it only reads and writes pixels.

/** An example for the empty text box. */
export const CARD_SHADER_EXAMPLE = `// bend the card and glow at its edge
vec4 effect(vec2 uv, vec4 color, float time) {
  float wave = sin(uv.y * 14.0 + time * 2.0) * 0.03;
  vec4 c = pick(vec2(uv.x + wave, uv.y));
  float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  c.rgb += vec3(0.2, 0.5, 1.0) * (1.0 - smoothstep(0.0, 0.08, edge));
  return c;
}`;

/** An example for the empty wall text box. */
export const WALL_SHADER_EXAMPLE = `// rain streaks running down the whole wall
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = pick(uv);
  vec2 cell = floor(uv * vec2(60.0, 30.0));
  float speed = 0.4 + hash(cell) * 0.6;
  float y = fract(uv.y * 30.0 + time * speed);
  float streak = step(0.82, hash(cell)) * (1.0 - y) * step(y, 0.35);
  c.rgb += streak * 0.35;
  return c;
}`;

/** Split the text of a text box into shaders. Empty parts are dropped. */
export function splitShaders(code: string): string[] {
  return code
    .split(/^[-]{3}[ \t]*$/m)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/**
 * The vertex shader of every pass: a quad. `aCorner` is (0, 0) at the
 * top-left of the picture and (1, 1) at the bottom-right, so vUv runs
 * downwards like the uv the user sees.
 */
export const QUAD_VERTEX_SHADER = `
attribute vec2 aPos;
attribute vec2 aCorner;
varying vec2 vUv;
void main() {
  vUv = aCorner;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

/**
 * What surrounds the user's function. pick() reads a picture with its top
 * row at uv.y = 0. uFlip says how the texture is stored: 1 for top row
 * first (the browser's picture of a card, a copy of a 2D canvas) and 0 for
 * bottom row first (a picture WebGL drew). Colours go to the user straight
 * (alpha not premultiplied) and come back premultiplied, as every target
 * of the wall expects.
 */
const WRAP_START = `
precision highp float;
uniform sampler2D source;
uniform float time;
uniform vec2 size;
uniform float uFade;
uniform float uFlip;
varying vec2 vUv;
vec4 pick(vec2 uv) {
  vec4 c = texture2D(source, vec2(uv.x, mix(uv.y, 1.0 - uv.y, uFlip)));
  return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0);
}
`;
const WRAP_END = `
void main() {
  vec4 c = effect(vUv, pick(vUv), time);
  c = mix(c, vec4(0.051, 0.067, 0.090, 1.0), uFade);
  gl_FragColor = vec4(c.rgb * c.a, c.a);
}`;

/** The pass that shows a picture unchanged. */
const PLAIN_SHADER = `${WRAP_START}
void main() {
  vec4 c = pick(vUv);
  c = mix(c, vec4(0.051, 0.067, 0.090, 1.0), uFade);
  gl_FragColor = vec4(c.rgb * c.a, c.a);
}`;

export type Compiled = { program: WebGLProgram } | { error: string };

function compile(gl: WebGL2RenderingContext, fragment: string): Compiled {
  const shader = (type: number, code: string) => {
    const sh = gl.createShader(type);
    if (!sh) throw new Error('WebGL ran out of shaders');
    gl.shaderSource(sh, code);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = String(gl.getShaderInfoLog(sh) ?? 'unknown error');
      gl.deleteShader(sh);
      throw new Error(log);
    }
    return sh;
  };
  const program = gl.createProgram();
  if (!program) throw new Error('WebGL ran out of programs');
  try {
    gl.attachShader(program, shader(gl.VERTEX_SHADER, QUAD_VERTEX_SHADER));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(String(gl.getProgramInfoLog(program) ?? 'the shader could not be linked'));
    }
  } catch (e) {
    gl.deleteProgram(program);
    return { error: e instanceof Error ? e.message : String(e) };
  }
  return { program };
}

/**
 * Compile a shader the user wrote. A shader with no `effect` function, or
 * one that does not compile, is refused with the message of the compiler.
 */
export function compileEffect(gl: WebGL2RenderingContext, code: string): Compiled {
  return compile(gl, `${WRAP_START}\n${code}\n${WRAP_END}`);
}

/** The pass that shows a picture unchanged; it is built once. */
export function compilePlain(gl: WebGL2RenderingContext): WebGLProgram {
  const result = compile(gl, PLAIN_SHADER);
  if ('error' in result) throw new Error(`the plain pass did not compile: ${result.error}`);
  return result.program;
}

// ---- The wall shader of each space, kept in localStorage ----

function shaderKey(space: string): string {
  return `todaywall.shader.${space}`;
}

/** The wall shader saved for a space, or null for none. */
export function loadWallShader(space: string): string | null {
  try {
    return localStorage.getItem(shaderKey(space));
  } catch {
    return null;
  }
}

export function saveWallShader(space: string, code: string | null): void {
  try {
    if (code === null) localStorage.removeItem(shaderKey(space));
    else localStorage.setItem(shaderKey(space), code);
  } catch {
    /* non-fatal */
  }
}
