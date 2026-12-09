// The effect layer: one place to attach custom visuals to the wall.
//
// An effect is one of three kinds, and any number of them can be on at
// once:
//
//   shader  a GLSL fragment, run over the finished wall picture
//   html    a DOM element, laid over the canvas (HUD-like overlays)
//   canvas  a 2D draw callback, run into an under or over layer
//
// The wall composes them in this order, each step over the last:
//   1. canvas draws into the under layer  (back)
//   2. every card, each through its own shaders
//   3. canvas draws into the over layer   (front)
//   4. html sits over everything, in effect order
//   5. the wall shaders, newest last
//
// An effect that redraws every frame marks itself with `animate: true`
// (or its shader reads `time`), which keeps the wall's frame loop awake.
// A still effect is drawn when its input changes and costs nothing
// between.

export type EffectId = string;

import { shaderAnimates } from './shaders';

/** What a shader effect receives, as in shaders.ts. */
export interface ShaderEffect {
  kind: 'shader';
  id: EffectId;
  /** One or more GLSL functions, separated by a line of '---'. */
  code: string;
}

/** What a canvas effect receives. Under is drawn under every card. */
export interface CanvasEffect {
  kind: 'canvas';
  id: EffectId;
  /** which layer the callback draws into. */
  layer: 'under' | 'over';
  /**
   * Draw one frame. Called once when the wall shows, and again every
   * frame while `animate` is set. Drawing happens inside the wall's
   * paint event, so the context is current.
   */
  draw: (ctx: CanvasRenderingContext2D, frame: EffectFrame) => void;
  /** True when the effect should redraw every frame (clocks, particles). */
  animate?: boolean;
}

/** What an html effect receives: an element the wall places and shows. */
export interface HtmlEffect {
  kind: 'html';
  id: EffectId;
  /** The element to show. It is moved to the effect layer on attach. */
  el: HTMLElement;
  /** True when the wall should keep laying it out every frame. */
  animate?: boolean;
}

export type EffectSpec = ShaderEffect | CanvasEffect | HtmlEffect;

/** The picture of one frame an effect draws with. */
export interface EffectFrame {
  /** Viewport size, in CSS pixels (the canvas bitmap is 1:1 with them). */
  vw: number;
  vh: number;
  /** The camera of the wall, for drawing in world coordinates. */
  cam: {
    /** World point at the centre of the viewport. */
    x: number;
    y: number;
    /** Screen (CSS px) per world unit. */
    zoom: number;
    /** World -> screen (CSS px), to draw in wall coordinates. */
    worldToScreen(wx: number, wy: number): { x: number; y: number };
    /** Screen (CSS px) -> world, to read where a draw happened. */
    screenToWorld(sx: number, sy: number): { x: number; y: number };
  };
  /** Time the wall has been shown, in seconds. */
  time: number;
}

/** The layer of draws an effect contributes to. */
export interface EffectLayer {
  /** effects of the layer, in the order they were added. */
  effects: EffectSpec[];
}

/** One effect, as held by the manager: its spec and its element, if any. */
interface EffectEntry {
  spec: EffectSpec;
  el: HTMLElement | null;
}

/**
 * Keeps the effect list and answers the questions the wall renderer has
 * about it: what draws when, and whether the frame loop has to stay
 * awake. Adding an effect twice replaces the one before it, so a demo
 * can set an effect again with different code.
 */
export class EffectManager {
  private entries: EffectEntry[] = [];

  /** Every effect, attached order. */
  get all(): EffectSpec[] {
    return this.entries.map((e) => e.spec);
  }

  /** Effects of one kind, attached order. */
  ofKind<K extends EffectSpec['kind']>(kind: K): Array<Extract<EffectSpec, { kind: K }>> {
    return this.entries
      .map((e) => e.spec)
      .filter((s): s is Extract<EffectSpec, { kind: K }> => s.kind === kind);
  }

  /** Whether any effect asks for a frame every rAF. */
  get animates(): boolean {
    return this.entries.some(({ spec }) => {
      if (spec.kind === 'shader') return shaderAnimates(spec.code);
      return spec.animate === true;
    });
  }

  /** Put an effect on the wall. An effect already there with the same id is replaced. */
  set(spec: EffectSpec, host: HTMLElement): void {
    this.remove(spec.id);
    if (spec.kind === 'html') {
      // The element leaves the document tree it was in and joins the
      // effect layer, over the canvas.
      spec.el.remove();
      spec.el.classList.add('effect-html');
      host.appendChild(spec.el);
      this.entries.push({ spec, el: spec.el });
      return;
    }
    this.entries.push({ spec, el: null });
  }

  /** Take an effect off the wall. Nothing happens when it is not there. */
  remove(id: EffectId): void {
    const i = this.entries.findIndex((e) => e.spec.id === id);
    if (i === -1) return;
    const entry = this.entries[i];
    entry.el?.remove();
    this.entries.splice(i, 1);
  }

  /**
   * The three injections, from the console or a script. Dev builds only
   * expose the wall through window.__todaywall.
   *
   *   w.setShaderEffect('mine', 'vec4 effect(vec2 uv, vec4 color, float time) { vec4 c = pick(uv); c.rgb *= 0.5; return c; }')
   *   w.setCanvasEffect('ring', 'over', (ctx, f) => { ctx.strokeStyle = '#58a6ff'; ctx.strokeRect(4, 4, f.vw - 8, f.vh - 8); })
   *   w.setHtmlEffect('tag', Object.assign(document.createElement('div'), { textContent: 'hello' }))
   *   w.removeEffect('mine')
   */
}
