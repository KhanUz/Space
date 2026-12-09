// Types for HTML-in-Canvas, the W3C draft API that draws HTML elements
// into a canvas. It is stable in Chrome 157+ and not in TypeScript's DOM
// library yet.

interface CanvasPaintEvent extends Event {
  /** Canvas children whose rendering changed since the previous paint. */
  readonly changedElements: readonly Element[];
}

interface HTMLCanvasElement {
  /** Called when a canvas with content="drawable" should repaint its children. */
  onpaint: ((event: CanvasPaintEvent) => void) | null;
  /** Ask for the paint event to be called soon. */
  requestPaint(): void;
  /**
   * Tell the browser where a child of the canvas was drawn, so that
   * clicks and screen readers find it there. Used when the canvas has a
   * WebGL context; with a 2D context drawElementImage() does it.
   */
  updateElementGeometry(
    element: Element,
    options: { canvasTransform: DOMMatrixInit; preserveHitTestOrder?: boolean },
  ): void;
  /** Take a child out of hit testing, for example when it is no longer drawn. */
  clearElementGeometry(element: Element): void;
}

interface CanvasRenderingContext2D {
  /**
   * Draw the current rendering of an element. The element must be a
   * drawable child of the canvas, and the call must happen inside the
   * canvas's paint event. Returns void in Chrome 157+.
   */
  drawElementImage(element: Element, dx: number, dy: number): void;
}

interface WebGL2RenderingContext {
  /**
   * Put the current rendering of an element into the bound texture, which
   * must have storage already. The element must be a drawable child of
   * the canvas that owns this context, and must have been painted once.
   */
  texElementSubImage2D(
    target: GLenum, level: GLint, xoffset: GLint, yoffset: GLint, element: Element,
  ): void;
}
