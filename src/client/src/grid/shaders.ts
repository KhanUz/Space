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
  float wave = sin(uv.y * 14.0 - time * 2.0) * 0.03;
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
  float y = fract(uv.y * 30.0 - time * speed);
  float streak = step(0.82, hash(cell)) * (1.0 - y) * step(y, 0.35);
  c.rgb += streak * 0.35;
  return c;
}`;

/**
 * Shaders that come with the app, as starting points for the demo.
 * `card` marks the ones meant for one card and `wall` the ones for the
 * whole wall; both have the same shape, so either fits either box.
 */
export const SHADER_PRESETS: Array<{ name: string; where: 'card' | 'wall'; code: string }> = [
  { name: 'wave', where: 'card', code: CARD_SHADER_EXAMPLE },
  {
    name: 'rain on glass',
    where: 'card',
    code: `// drops that slide down the card and bend what is under them
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
vec4 effect(vec2 uv, vec4 color, float time) {
  vec2 grid = vec2(10.0, 16.0);
  vec2 cell = floor(uv * grid);
  float speed = 0.5 + hash(cell) * 0.8;
  // Each cell has a drop that falls and starts over.
  float y = fract(hash(cell + 3.0) - time * speed * 0.12);
  float x = (cell.x + 0.5 + (hash(cell + 9.0) - 0.5) * 0.6) / grid.x;
  vec2 gap = (uv - vec2(x, y)) * vec2(grid.x, grid.y);
  float drop = 1.0 - smoothstep(0.0, 0.28, length(gap));
  float has = step(0.6, hash(cell + 7.0));
  // Under a drop the picture is magnified a little.
  vec4 c = pick(uv - gap / vec2(grid.x, grid.y) * drop * has * 0.5);
  c.rgb += drop * has * 0.12;
  return c;
}`,
  },
  {
    name: 'snow',
    where: 'card',
    code: `// snowflakes drifting down, swaying as they fall
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = pick(uv);
  for (int i = 0; i < 3; i++) {
    float layer = float(i);
    vec2 g = vec2(8.0, 8.0) * (0.6 + layer * 0.5);
    vec2 p = uv * g + vec2(sin(time * 0.4 + layer) * 0.3, -time * (0.25 + layer * 0.2));
    vec2 cell = floor(p);
    vec2 centre = vec2(cell) + vec2(0.3 + hash(cell) * 0.4, 0.3 + hash(cell + 5.0) * 0.4);
    float d = distance(p, centre);
    float flake = (1.0 - smoothstep(0.0, 0.08 + layer * 0.03, d)) * step(0.4, hash(cell + 11.0));
    c = mix(c, vec4(0.95, 0.97, 1.0, 1.0), flake * (0.8 - layer * 0.2));
  }
  return c;
}`,
  },
  {
    name: 'old paper',
    where: 'card',
    code: `// the card turns into yellowed paper: dark parts become ink
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = pick(uv);
  float grain = hash(floor(uv * vec2(160.0, 100.0))) * 0.06;
  float stain = sin(uv.x * 9.0 + uv.y * 5.0) * sin(uv.y * 11.0 - uv.x * 3.0) * 0.5 + 0.5;
  // Dark parts of the card become ink, the rest paper.
  float ink = 1.0 - smoothstep(0.25, 0.6, c.r + c.g + c.b);
  vec3 rgb = mix(vec3(0.93, 0.86, 0.70) * (0.92 + stain * 0.08), vec3(0.2, 0.14, 0.08), ink);
  c.rgb = rgb + grain - 0.03;
  float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  c.rgb *= 0.75 + 0.25 * smoothstep(0.0, 0.05, edge);
  return c;
}`,
  },
  {
    name: 'night light',
    where: 'card',
    code: `// a soft lamp that follows a slow circle over the card
vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = pick(uv);
  vec2 lamp = vec2(0.5 + cos(time * 0.5) * 0.35, 0.5 + sin(time * 0.5) * 0.35);
  vec2 stretch = vec2(1.618, 1.0);
  float light = 1.0 - smoothstep(0.0, 0.7, distance(uv * stretch, lamp * stretch));
  c.rgb *= 0.35 + light * 0.9;
  c.rgb += vec3(0.9, 0.75, 0.5) * light * 0.10;
  return c;
}`,
  },
  {
    name: 'chromatic echo',
    where: 'card',
    code: `// red and blue ghost copies of the card, left and right
vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = color;
  vec4 a = pick(uv + vec2(0.06, 0.0));
  vec4 b = pick(uv - vec2(0.06, 0.0));
  c.r += a.r * 0.35 * a.a;
  c.b += b.b * 0.35 * b.a;
  return c;
}`,
  },
  {
    name: 'aquarium',
    where: 'card',
    code: `// the card wobbles like it is under water
vec4 effect(vec2 uv, vec4 color, float time) {
  vec2 wobble = vec2(
    sin(uv.y * 9.0 + time * 1.3) * 0.012,
    sin(uv.x * 7.0 - time * 1.1) * 0.010
  );
  vec4 c = pick(uv + wobble);
  float light = sin(uv.x * 6.0 - time * 0.8) * sin(uv.y * 5.0 + time * 0.6);
  c.rgb *= 0.88 + light * 0.08;
  c.rgb += vec3(0.05, 0.25, 0.30) * (0.5 + light * 0.5) * 0.10;
  return c;
}`,
  },
  {
    name: 'heat shimmer',
    where: 'card',
    code: `// rising warm air bends the card, strongest at the bottom
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
vec4 effect(vec2 uv, vec4 color, float time) {
  float rise = fract(uv.y + time * 0.22) * 6.2832;
  vec2 bend = vec2(
    sin(rise + uv.y * 20.0 + hash(vec2(floor(uv.y * 24.0), 1.0)) * 3.0) * 0.008,
    0.0
  );
  vec4 c = pick(uv + bend * (1.0 - uv.y));
  c.rgb *= 1.0 + (1.0 - uv.y) * (0.06 * sin(time * 2.0 + uv.x * 10.0));
  return c;
}`,
  },
  {
    name: 'spotlight',
    where: 'card',
    code: `// a stage light sweeps across the card and leaves the corners dark
vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = pick(uv);
  float sweep = 0.5 + sin(time * 0.7) * 0.42;
  float beam = 1.0 - smoothstep(0.0, 0.55, abs(uv.x - sweep));
  float fall = 1.0 - smoothstep(0.2, 1.15, distance(uv, vec2(0.5)));
  c.rgb *= 0.28 + beam * fall * 1.1;
  c.rgb += vec3(1.0, 0.95, 0.8) * beam * fall * 0.12;
  return c;
}`,
  },
  { name: 'rain', where: 'wall', code: WALL_SHADER_EXAMPLE },
  {
    name: 'aurora',
    where: 'wall',
    code: `// slow bands of light drifting across the whole wall
vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = pick(uv);
  float x = uv.x * 3.0 + sin(uv.y * 4.0 + time * 0.3) * 0.6 + time * 0.05;
  float band = sin(x * 3.0) * 0.5 + 0.5;
  float band2 = sin(x * 5.0 + 1.7) * 0.5 + 0.5;
  vec3 glow = mix(vec3(0.1, 0.6, 0.5), vec3(0.4, 0.2, 0.8), band2);
  float veil = (0.35 + band * 0.65) * (0.25 + band2 * 0.4);
  c.rgb += glow * veil * 0.10;
  return c;
}`,
  },
  {
    name: 'snowfall',
    where: 'wall',
    code: `// snow falling over the whole wall
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = pick(uv);
  vec2 grid = vec2(50.0, 30.0);
  vec2 p = uv * grid + vec2(sin(time * 0.4 + uv.y * 5.0) * 0.4, -time * 0.8);
  vec2 cell = floor(p);
  vec2 centre = vec2(cell) + vec2(0.25 + hash(cell) * 0.5, 0.25 + hash(cell + 5.0) * 0.5);
  float flake = (1.0 - smoothstep(0.0, 0.16, distance(p, centre))) * step(0.3, hash(cell + 11.0));
  c = mix(c, vec4(0.95, 0.97, 1.0, 1.0), flake * 0.9);
  return c;
}`,
  },
  {
    name: 'vignette',
    where: 'wall',
    code: `// the edges of the wall darken, the middle stays clear
vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = pick(uv);
  float d = distance(uv, vec2(0.5)) * 1.4142;
  c.rgb *= 1.0 - smoothstep(0.45, 1.0, d) * 0.6;
  return c;
}`,
  },
  {
    name: 'scanlines',
    where: 'wall',
    code: `// faint lines, and a bright band that wanders down the wall
vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = pick(uv);
  float line = sin(uv.y * 600.0) * 0.5 + 0.5;
  float band = 1.0 - smoothstep(0.0, 0.08, abs(fract(uv.y - time * 0.08) - 0.5));
  c.rgb *= 0.93 + line * 0.07;
  c.rgb += band * 0.05;
  return c;
}`,
  },
  {
    name: 'frosted glass',
    where: 'wall',
    code: `// the wall seen through frosted glass, with a clear circle that follows the pointer's side
vec4 effect(vec2 uv, vec4 color, float time) {
  float r = 0.35 + sin(time * 0.9) * 0.05;
  // The clear lens wanders in a slow loop over the wall.
  vec2 lens = vec2(
    0.5 + sin(time * 0.23) * 0.33,
    0.5 + sin(time * 0.31 + 1.7) * 0.33
  );
  vec4 near = vec4(0.0);
  near += pick(uv + vec2(0.010, 0.000));
  near += pick(uv - vec2(0.010, 0.000));
  near += pick(uv + vec2(0.000, 0.008));
  near += pick(uv - vec2(0.000, 0.008));
  vec4 blur = near * 0.25;
  float clear = 1.0 - smoothstep(r * 0.7, r, distance(uv, lens));
  vec4 c = mix(blur, color, clear);
  return c;
}`,
  },
  {
    name: 'dusk',
    where: 'wall',
    code: `// the wall sinks into dusk and warms back up with each slow breath
vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = pick(uv);
  float breath = sin(time * 0.25) * 0.5 + 0.5;
  vec3 night = vec3(0.16, 0.20, 0.38);
  vec3 warm = vec3(0.85, 0.55, 0.30);
  // The top of the wall cools first, like the sky after sunset.
  float depth = mix(1.0, 0.35, uv.y);
  vec3 tint = mix(night, warm, breath * 0.5);
  c.rgb = mix(c.rgb, c.rgb * tint * 2.0, 0.35 * depth);
  c.rgb *= 0.82 + breath * 0.18;
  return c;
}`,
  },
];

/** Split the text of a text box into shaders. Empty parts are dropped. */
export function splitShaders(code: string): string[] {
  return code
    .split(/^[-]{3}[ \t]*$/m)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/**
 * Whether a shader's source anywhere *uses* `time`. The `time` in the
 * function's own parameter list — `effect(vec2 uv, vec4 color, float
 * time)` — names the parameter without using it, and every shader the
 * app walks users through carries it, so the signature is cut out
 * before the test. Comments are cut out too: a shader that mentions
 * time only in prose is still. What is left tested is the body, so a
 * shader that reads time in any expression keeps the wall awake, and
 * one that does not cannot change after its first frame and lets the
 * frame loop sleep until something else changes.
 */
export function shaderAnimates(code: string): boolean {
  const body = code
    // comments out: // line comments and /* */ blocks
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    // the signature of the one function the user writes
    .replace(/vec4\s+effect\s*\([^)]*\)/g, 'vec4 effect');
  return /\btime\b/.test(body);
}

/**
 * The vertex shader of every pass: a quad. `aCorner` is (0, 0) at the
 * top-left of the picture and (1, 1) at the bottom-right, so vUv runs
 * downwards like the uv the user sees. uRect says which part of the
 * target the quad covers, in clip space: left, top, right, bottom.
 */
export const QUAD_VERTEX_SHADER = `
attribute vec2 aPos;
attribute vec2 aCorner;
uniform vec4 uRect;
varying vec2 vUv;
void main() {
  vUv = aCorner;
  gl_Position = vec4(mix(uRect.xy, uRect.zw, aCorner), 0.0, 1.0);
}`;

/**
 * What surrounds the user's function. pick() reads a picture with its top
 * row at uv.y = 0. uFlip says how the texture stores that row: at t = 0
 * when the texture was copied from a 2D canvas or written by the browser,
 * at t = 1 when WebGL drew it. uStraight says the picture's colours are
 * still straight (a straight copy of a 2D canvas): one multiply puts them
 * where every target expects them, premultiplied. Colours go to the user
 * straight (alpha not premultiplied) and come back premultiplied, as
 * every target expects.
 */
const WRAP_START = `
precision highp float;
uniform sampler2D source;
uniform float time;
uniform vec2 size;
uniform float uFade;
uniform float uFlip;
uniform float uStraight;
varying vec2 vUv;
vec4 pick(vec2 uv) {
  vec4 c = texture2D(source, vec2(uv.x, mix(uv.y, 1.0 - uv.y, uFlip)));
  c.rgb = mix(c.rgb, c.rgb * c.a, uStraight);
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
