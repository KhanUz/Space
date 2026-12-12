import { compilePlain } from './shaders';

// The WebGL side of the wall.
//
// The wall canvas has a WebGL 2 context and holds the card elements. That
// is what lets a shader run on a single card: Chrome uploads an element
// only to the canvas around it (texElementSubImage2D).
//
// A frame is put together in this order, each step over the last:
//   1. the under picture (tint, grid, the fill of the selection)
//   2. every visible card, each through its own shaders, or none
//   3. the over picture (outline of the selection, switch ring)
//   4. the fade to the colour of the page when the space switches
//   5. the shader of the wall, if there is one, over everything
//
// Colours are premultiplied everywhere on the way, so pictures join with
// one blend setting. pick() in shaders.ts reads a picture with its top
// row at uv.y = 0. How a texture stores that top row depends on what
// wrote it: at t = 0 for a copy of a 2D canvas and for the browser's
// picture of a card, at t = 1 for a picture WebGL drew into (the
// pictures between a card's shaders, and the scene). The `flip` argument
// of pass() says which (0 and 1).

export interface CardDraw {
  tex: WebGLTexture;
  /** Size of the card's texture, in pixels. */
  texW: number;
  texH: number;
  /** Top-left corner and size on screen, in pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  programs: WebGLProgram[];
}

export interface Frame {
  under: CanvasImageSource;
  over: CanvasImageSource;
  /** Whether the under and over pictures changed since the last frame; a frame that only animates a shader skips their upload. */
  underChanged: boolean;
  overChanged: boolean;
  fade: number;
  cards: CardDraw[];
  /** The shaders of the wall, newest last, or none. */
  wall: WebGLProgram[];
  /** Seconds, for shaders that animate. */
  time: number;
  /**
   * The pointer, the last click, and the seconds since it, all in the
   * screen uv of the wall canvas: (0, 0) at its top-left, (1, 1) at the
   * bottom-right. Shaders read them as pointer, click and clickAge; a
   * card's intermediate passes keep the wall uv (only the pass that
   * lands the card on the wall has a rect), so a card shader sees them
   * mapped into its own uv exactly once.
   */
  pointer: { x: number; y: number };
  click: { x: number; y: number };
  clickAge: number;
}

/** A picture a pass can draw into. */
interface Target {
  fb: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

export class WallGL {
  readonly gl: WebGL2RenderingContext;
  private plain: WebGLProgram;
  /** The under and over pictures, as textures of the size of the canvas. */
  private under!: Target;
  private over!: Target;
  /** The finished wall, before the shader of the wall. */
  private scene: Target | null = null;
  /** Pictures between the shaders of a card. Two, used in turn. */
  private scratch: Target[] = [];
  /** Size each texture was last given, so a texture is not given storage again at every upload. */
  private texSize = new WeakMap<WebGLTexture, string>();
  /** Where the uniforms of a program are, found once per program. */
  private uniforms = new WeakMap<WebGLProgram, Record<string, WebGLUniformLocation | null>>();
  /** The attribute places of a program, found once per program. */
  private attribs = new WeakMap<WebGLProgram, { aPos: number; aCorner: number }>();
  /** One vertex array per program, made once: the quad, the two attributes. */
  private vaos = new WeakMap<WebGLProgram, WebGLVertexArrayObject>();
  /** One quad for every pass; uRect places it (see pass). */
  private quad: WebGLBuffer;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext;
    if (!gl) throw new Error('WebGL 2 is unavailable, so the wall cannot be drawn');
    this.gl = gl;
    this.plain = compilePlain(gl);
    // The quad covers the whole target; pass() moves it with uRect.
    this.quad = gl.createBuffer() as WebGLBuffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, 1, 1, 1, 0]), gl.STATIC_DRAW);
    this.under = this.makeTarget(1, 1);
    this.over = this.makeTarget(1, 1);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  /** An empty texture for a card. Its content is put in by upload(). */
  createTexture(): WebGLTexture {
    const { gl } = this;
    const tex = gl.createTexture() as WebGLTexture;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  /**
   * Put the current rendering of an element into a texture. The element
   * must be a drawable child of the canvas and must have been painted
   * once; until then Chrome has no picture of it and throws.
   */
  upload(tex: WebGLTexture, el: Element, w: number, h: number): void {
    // The browser's picture is at least as large as the element, in whole
    // pixels, and does not fit a texture that is smaller.
    w = Math.ceil(w);
    h = Math.ceil(h);
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (this.texSize.get(tex) !== `${w}x${h}`) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.texSize.set(tex, `${w}x${h}`);
    }
    gl.texElementSubImage2D(gl.TEXTURE_2D, 0, 0, 0, el);
  }

  /** Make a texture the size of a card again, for when the card grew. */
  release(tex: WebGLTexture): void {
    this.gl.deleteTexture(tex);
  }

  /** Drop a shader program, for when a card or wall shader was replaced. */
  releaseProgram(program: WebGLProgram): void {
    this.gl.deleteProgram(program);
    this.uniforms.delete(program);
    const vao = this.vaos.get(program);
    if (vao) {
      this.gl.deleteVertexArray(vao);
      this.vaos.delete(program);
    }
  }

  /** Draw one frame (see the top of the file). */
  render(frame: Frame): void {
    const { gl, canvas } = this;
    const vw = canvas.width;
    const vh = canvas.height;

    // Everything goes into a picture first when the wall has a shader.
    const base: Target | null = frame.wall.length > 0 ? this.ensureScene(vw, vh) : null;
    this.useTarget(base, vw, vh);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (frame.underChanged) this.putPicture(this.under, frame.under, vw, vh);
    this.pass(this.plain, this.under.tex, vw, vh, 0, null, frame, 0, 1);

    // Cards, each through its shaders.
    for (const card of frame.cards) {
      let from = { tex: card.tex, w: card.texW, h: card.texH };
      let flip = 0; // the browser's picture of the card
      const last = card.programs.length - 1;
      for (let i = 0; i < last; i++) {
        // Every shader but the last draws into a picture of the card's
        // own size, which the next shader reads.
        const to = this.scratchAt(i, card.texW, card.texH);
        this.useTarget(to, card.texW, card.texH);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        this.pass(card.programs[i], from.tex, from.w, from.h, flip, null, frame);
        from = to;
        flip = 1; // a picture WebGL drew
      }
      this.useTarget(base, vw, vh);
      const rect = [card.x, card.y, card.w, card.h];
      this.pass(
        last >= 0 ? card.programs[last] : this.plain,
        from.tex, from.w, from.h, flip, rect, frame,
      );
    }

    if (frame.overChanged) this.putPicture(this.over, frame.over, vw, vh);
    this.pass(this.plain, this.over.tex, vw, vh, 0, null, frame, frame.fade, 1);
    if (frame.wall.length > 0 && base) {
      this.useTarget(null, vw, vh);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      for (const program of frame.wall) {
        this.pass(program, base.tex, vw, vh, 1, null, frame);
        // The next shader reads what this one wrote, so the finished
        // picture is copied back into the scene picture first.
        if (program !== frame.wall[frame.wall.length - 1]) {
          this.copyInto(base, vw, vh);
        }
      }
    }
  }

  /** Copy what the screen pass just drew back into a picture, for the next pass. */
  private copyInto(target: Target, w: number, h: number): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, target.tex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
  }

  // ---- helpers ----

  /**
   * Copy a 2D canvas into a texture of the same size. The copy is asked
   * for with colours premultiplied. Re-allocating texture storage on
   * every frame is costly, so storage is only allocated again when the
   * layer grows, and the copy itself is straight: the premultiply from
   * the straight colours of a 2D canvas happens in the pass that draws
   * the picture (see pass, uStraight).
   */
  private putPicture(target: Target, source: CanvasImageSource, w: number, h: number): void {
    const { gl } = this;
    if (target.w !== w || target.h !== h) {
      this.drop(target);
      Object.assign(target, this.makeTarget(w, h));
    }
    gl.bindTexture(gl.TEXTURE_2D, target.tex);
    const firstUpload = this.texSize.get(target.tex) !== `${w}x${h}`;
    if (firstUpload) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.texSize.set(target.tex, `${w}x${h}`);
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
  }

  /** The picture the wall is drawn into before its own shader runs. */
  private ensureScene(w: number, h: number): Target {
    if (!this.scene || this.scene.w !== w || this.scene.h !== h) {
      if (this.scene) this.drop(this.scene);
      this.scene = this.makeTarget(w, h);
    }
    return this.scene;
  }

  /** The i-th picture between a card's shaders. Consecutive shaders use different ones. */
  private scratchAt(i: number, w: number, h: number): Target {
    while (this.scratch.length <= i % 2) this.scratch.push(this.makeTarget(1, 1));
    const target = this.scratch[i % 2];
    if (target.w !== w || target.h !== h) {
      this.drop(target);
      this.scratch[i % 2] = this.makeTarget(w, h);
    }
    return this.scratch[i % 2];
  }

  private makeTarget(w: number, h: number): Target {
    const { gl } = this;
    const tex = gl.createTexture() as WebGLTexture;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer() as WebGLFramebuffer;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex, w, h };
  }

  private drop(target: Target): void {
    this.gl.deleteFramebuffer(target.fb);
    this.gl.deleteTexture(target.tex);
    if (this.texSize.has(target.tex)) this.texSize.delete(target.tex);
  }

  /** Draw the next pass into a picture, or to the screen for null. */
  private useTarget(target: Target | null, w: number, h: number): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
    gl.viewport(0, 0, w, h);
  }

  /**
   * Draw a texture through a program. With `rect` the texture covers that
   * part of the target (in its pixels, y downwards); without it covers
   * the whole target.
   */
  private pass(
    program: WebGLProgram,
    tex: WebGLTexture,
    texW: number,
    texH: number,
    flip: number,
    rect: number[] | null,
    frame: Frame,
    fade = 0,
    straight = 0,
  ): void {
    const { gl, canvas } = this;
    // The quad is in clip space (-1..1). uRect says which part of the
    // target it covers: left, top, right, bottom, with y downwards.
    const r = rect ?? [0, 0, canvas.width, canvas.height];
    const clip = [
      (r[0] / canvas.width) * 2 - 1,
      1 - (r[1] / canvas.height) * 2,
      ((r[0] + r[2]) / canvas.width) * 2 - 1,
      1 - ((r[1] + r[3]) / canvas.height) * 2,
    ];

    let u = this.uniforms.get(program);
    if (!u) {
      const at = (name: string) => gl.getUniformLocation(program, name);
      u = { source: at('source'), time: at('time'), size: at('size'), pointer: at('pointer'), click: at('click'), clickAge: at('clickAge'), uFade: at('uFade'), uFlip: at('uFlip'), uStraight: at('uStraight'), uRect: at('uRect') };
      this.uniforms.set(program, u);
    }

    gl.useProgram(program);
    // The quad and its two attributes come with the program's vertex
    // array, made once; a pass only switches arrays, it does not
    // re-point them.
    gl.bindVertexArray(this.vaoOf(program));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(u.source, 0);
    gl.uniform1f(u.time, frame.time);
    gl.uniform2f(u.size, texW, texH);
    // The pointer and the click live in the wall's uv (0..1 fractions),
    // and are mapped into the uv of the picture this pass draws when
    // that picture is placed on the wall (rect is set: the pass that
    // lands a card, or a card's own single shader), so a card shader
    // reads them in its own card coordinates exactly once.
    let pointer = frame.pointer;
    let click = frame.click;
    if (rect) {
      const span = Math.max(r[2], 1);
      const tall = Math.max(r[3], 1);
      const toLocal = (p: { x: number; y: number }) => ({
        x: (p.x * canvas.width - r[0]) / span,
        y: (p.y * canvas.height - r[1]) / tall,
      });
      pointer = toLocal(pointer);
      click = toLocal(click);
    }
    gl.uniform2f(u.pointer, pointer.x, pointer.y);
    gl.uniform2f(u.click, click.x, click.y);
    gl.uniform1f(u.clickAge, frame.clickAge);
    gl.uniform1f(u.uFade, fade);
    gl.uniform1f(u.uFlip, flip);
    gl.uniform1f(u.uStraight, straight);
    // Map the full quad onto the rectangle.
    gl.uniform4f(u.uRect, clip[0], clip[1], clip[2], clip[3]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  /** The vertex array of a program: the quad with its two attributes, pointed once. */
  private vaoOf(program: WebGLProgram): WebGLVertexArrayObject {
    let vao = this.vaos.get(program);
    if (vao) return vao;
    const { gl } = this;
    const at = this.attribs.get(program) ?? (() => {
      const found = { aPos: gl.getAttribLocation(program, 'aPos'), aCorner: gl.getAttribLocation(program, 'aCorner') };
      this.attribs.set(program, found);
      return found;
    })();
    vao = gl.createVertexArray() as WebGLVertexArrayObject;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(at.aPos);
    gl.vertexAttribPointer(at.aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(at.aCorner);
    gl.vertexAttribPointer(at.aCorner, 2, gl.FLOAT, false, 16, 8);
    gl.bindVertexArray(null);
    this.vaos.set(program, vao);
    return vao;
  }
}
