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
}

interface CanvasRenderingContext2D {
  /**
   * Draw the current rendering of an element. The element must be a
   * drawable child of the canvas, and the call must happen inside the
   * canvas's paint event. Returns void in Chrome 157+.
   */
  drawElementImage(element: Element, dx: number, dy: number): void;
}
