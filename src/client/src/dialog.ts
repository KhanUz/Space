// A dialog the page shows as a modal window that also closes on a click
// outside it.

/**
 * Show a dialog as a modal window: it holds the top layer, takes the
 * focus, and Esc closes it. A press and a release outside it close it
 * too (`closedby`). Where the browser has no closedby, the same gesture
 * is listened for by pointer position: the dialog element is also the
 * target of a click on its own padding, so the position decides, not the
 * target. `dismissed` is what that click does there.
 */
export function showModalDismissing(el: HTMLDialogElement, dismissed: () => void): void {
  el.setAttribute('closedby', 'any');
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    el.addEventListener('pointerdown', (e) => { pressedOutside = outside(e); });
    // Both the press and the release: a selection dragged out of the
    // window and let go on the backdrop does not close it.
    el.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e)) dismissed();
    });
  }
  el.showModal();
}
