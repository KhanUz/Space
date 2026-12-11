import { wallCodebox, type CodeBox } from './hud';
import type { LayoutCard } from '../grid/layouts';
import { showModalDismissing } from './dialog';
import { resizeRect, type CellRect } from '../grid/selection';
import {
  CARD_SHADERS, WALL_SHADERS, SHADER_PLACEHOLDER, shaderChips, templateChips, templateInBox,
} from './chips';
import { allTemplates } from '../cards/templates';

// The edit window: what the cell menu's "edit" opens. On empty cells it
// adds a card there. On a card, it edits that card where it is. It has
// two pages, chosen from the tabs under the title.
//
// The page for the card is what the window held at first. The templates
// for cards come first (cards/templates.ts): the ones that come with the
// app and the user's own, saved in the code panel. A click puts one's
// code in the HTML box, where it can be changed before it is saved with
// the rest. Under them come the shaders that come with the app for one
// card (SHADER_PRESETS in shaders.ts): a click puts one's code in the
// shaders box. Under them is a code area: HTML for what a card shows,
// and shaders for how it is drawn.
//
// The page for the whole wall holds the shaders that come with the app
// for the wall, and a box for one of the user's own. Such a shader
// changes how every card on the wall is drawn.
//
// The window owns its shape and nothing else. The templates are
// cards/templates.ts's, listed here as they are, so a template saved in
// the code panel appears here too. The wall adds or changes the card,
// gives the wall its shader, and checks the code before any of it
// reaches the wall.

/**
 * What the window works on: the cells a new card fills, or a card on
 * the wall, which keeps the cells it has.
 */
export interface EditTarget {
  /** The cells a new card fills; for a card being edited, the cells it covers. */
  rect: CellRect;
  /** The card being edited, or null to add a card to the rectangle. */
  card: LayoutCard | null;
}

/** What the wall does with what was chosen in the window. */
export interface EditWindowActions {
  /**
   * The code area was handed in, for the rectangle or for the card: the
   * HTML, its CSS, and the shaders. Nothing comes back once the card is
   * on the wall; otherwise the box a message is about and the message,
   * and the window stays open, saying it under the box.
   */
  code(target: EditTarget, html: string, css: string, shaders: string): EditWindowProblem | null;
  /**
   * A shader was written for the whole wall: the code replaces the one
   * the wall had, and null takes it off. What comes back is the
   * compiler's message when the shader does not compile, and the wall
   * keeps the shader it had; null once the wall has the new one.
   */
  wallShader(code: string | null): string | null;
}

/** Why the code did not become a card. */
export interface EditWindowProblem {
  box: 'html' | 'css' | 'shaders';
  message: string;
}

export interface EditWindow {
  /** The dialog element; its `open` says whether the window is showing. */
  readonly el: HTMLDialogElement;
  /**
   * Show the window for cells to fill, or for a card to edit.
   * `wallShader` is the shader the wall shown has, for its page.
   */
  show(target: EditTarget, wallShader: string): void;
}

/** The two pages of the window. */
type Page = 'card' | 'wall';

/**
 * The line under the title: what the window works on and, for a card,
 * what can be done to it. The card is behind the window while this is
 * read, so it is named as the wall names it: the name a card of the
 * default wall has (weather, next class), or HTML code for one of the
 * user's own, which is in the HTML box.
 */
function describes(target: EditTarget): string {
  const { rect, card } = target;
  const one = rect.w === 1 && rect.h === 1;
  if (!card) {
    return one
      ? `the new card fills the cell at (${rect.x}, ${rect.y})`
      : `the new card fills ${rect.w} × ${rect.h} cells at (${rect.x}, ${rect.y})`;
  }
  const own = card.html ? 'your HTML card' : '';
  const what = own || (card.label ? `the ${card.label} card` : 'a card');
  const cells = one ? '1 × 1 cell' : `${rect.w} × ${rect.h} cells`;
  const how = own
    ? 'Change the code below, or pick a template above to start again from one.'
    : 'Pick a template above to start the card from its code, or write code below to make it your own.';
  return `editing ${what}, ${cells} at (${rect.x}, ${rect.y}). ${how}`;
}

export function editWindow(actions: EditWindowActions): EditWindow {
  const el = document.createElement('dialog');
  el.id = 'edit-window';
  el.className = 'edit-window';
  el.setAttribute('aria-labelledby', 'edit-title');
  // The line saying what the window works on is read with the title.
  el.setAttribute('aria-describedby', 'edit-where');
  el.innerHTML = `
    <div class="edit-window__scroll">
      <header class="edit-window__head">
        <div>
          <h1 class="edit-window__title" id="edit-title">Add a card</h1>
          <p class="edit-window__where" id="edit-where"></p>
        </div>
        <button type="button" class="edit-window__close" id="edit-close" aria-label="close" title="close (Esc)">&times;</button>
      </header>
      <div class="edit-window__tabs" role="tablist" aria-label="what to change">
        <button type="button" class="edit-window__tab" role="tab" id="edit-tab-card" aria-controls="edit-page-card" data-page="card" aria-selected="true">card</button>
        <button type="button" class="edit-window__tab" role="tab" id="edit-tab-wall" aria-controls="edit-page-wall" data-page="wall" aria-selected="false" tabindex="-1">whole wall</button>
      </div>
      <div class="edit-page" id="edit-page-card" role="tabpanel" aria-labelledby="edit-tab-card" data-page="card">
        <label class="edit-window__size" id="edit-size">size in cells
          <input type="number" id="edit-cols" min="1" title="cells wide"> ×
          <input type="number" id="edit-rows" min="1" title="cells tall">
        </label>
        <section class="edit-window__part" aria-labelledby="edit-templates">
          <div class="edit-window__labelrow">
            <h2 class="edit-window__label" id="edit-templates">templates</h2>
            <span class="edit-window__note">click one to start the card from its code</span>
          </div>
          <div id="edit-template-list"></div>
        </section>
        <section class="edit-window__part" aria-labelledby="edit-presets-label">
          <div class="edit-window__labelrow">
            <h2 class="edit-window__label" id="edit-presets-label">built-in shaders</h2>
            <span class="edit-window__note">click one to put its code in the shaders box</span>
          </div>
          <div class="edit-shaders" id="edit-presets" role="group"></div>
        </section>
        <section class="edit-window__part" aria-labelledby="edit-own">
          <h2 class="edit-window__label" id="edit-own">your own</h2>
          <div class="edit-code" id="edit-code"></div>
        </section>
      </div>
      <div class="edit-page" id="edit-page-wall" role="tabpanel" aria-labelledby="edit-tab-wall" data-page="wall" hidden>
        <section class="edit-window__part" aria-labelledby="edit-wall-presets-label">
          <div class="edit-window__labelrow">
            <h2 class="edit-window__label" id="edit-wall-presets-label">built-in shaders</h2>
            <span class="edit-window__note">click one to put its code in the box</span>
          </div>
          <div class="edit-shaders" id="edit-wall-presets" role="group"></div>
        </section>
        <section class="edit-window__part" aria-labelledby="edit-wall-own">
          <h2 class="edit-window__label" id="edit-wall-own">your own</h2>
          <div class="edit-code__field" id="edit-wall-box">
            <label class="edit-code__label" for="edit-wall-shader">shader for the whole wall</label>
          </div>
        </section>
      </div>
    </div>
    <footer class="edit-window__foot">
      <span class="edit-window__hint" id="edit-hint"></span>
      <span class="edit-window__acts" id="edit-card-acts">
        <button type="button" class="hud-primary edit-window__put" id="edit-put">add this card</button>
      </span>
      <span class="edit-window__acts" id="edit-wall-acts" hidden>
        <button type="button" id="edit-wall-clear">remove</button>
        <button type="button" class="hud-primary edit-window__put" id="edit-wall-put">save on the wall</button>
      </span>
    </footer>`;
  const one = <T extends HTMLElement>(id: string) => el.querySelector(`#${id}`) as T;

  // What the window is open for, kept from the opening to the choice:
  // the selection on the wall may change in between.
  let target: EditTarget = { rect: { x: 0, y: 0, w: 1, h: 1 }, card: null };
  /** The shader the wall had when the window opened: `remove` is for a wall that has one. */
  let wallNow = '';

  // ---- the size of a new card ----

  // A new card fills the cells the menu was opened on. Their number can
  // be typed instead: the rectangle keeps its top-left cell and takes
  // the size typed. A card being edited keeps its cells, so the row is
  // hidden for it.
  const cols = one<HTMLInputElement>('edit-cols');
  const rows = one<HTMLInputElement>('edit-rows');
  const typedSize = () => {
    if (target.card) return;
    target = { ...target, rect: resizeRect(target.rect, Number(cols.value), Number(rows.value)) };
    one<HTMLElement>('edit-where').textContent = describes(target);
  };
  cols.addEventListener('input', typedSize);
  rows.addEventListener('input', typedSize);

  // ---- the code area ----

  // Five lines each: as many as the shader example has, so it is shown whole.
  const htmlBox = wallCodebox(
    'edit-html', 'edit-html-status', 5, '<h3>Hello</h3><p>your HTML</p>', 'HTML for the card',
    'html',
  );
  const cssBox = wallCodebox(
    'edit-css', 'edit-css-status', 5, '.cw-greet { color: #58a6ff; }', 'CSS for the card',
    'css',
  );
  const shaderBox = wallCodebox(
    'edit-shaders', 'edit-shaders-status', 5, SHADER_PLACEHOLDER, 'shaders for the card',
    'glsl',
  );
  const code = one<HTMLDivElement>('edit-code');
  /** The boxes of the code area, each with the one word its field is named by.
   *  The CSS has the HTML beside it: the two together are what the card
   *  shows, and either may be written alone. */
  const boxes: [CodeBox, string][] = [[htmlBox, 'HTML'], [cssBox, 'CSS'], [shaderBox, 'shaders']];
  for (const [box, text] of boxes) {
    const field = document.createElement('div');
    field.className = 'edit-code__field';
    // The shaders take the whole width under the two boxes of what the
    // card shows: there is more of their code, in lines that run long.
    if (box === shaderBox) field.classList.add('edit-code__field--wide');
    const label = document.createElement('label');
    label.className = 'edit-code__label';
    label.htmlFor = box.input.id;
    label.textContent = text;
    field.append(label, box.el);
    code.append(field);
  }

  // ---- the whole wall ----

  // The box shows the shader the wall has, and nothing when it has
  // none: what is in it is what is on the wall, until it is changed.
  const wallBox = wallCodebox(
    'edit-wall-shader', 'edit-wall-shader-status', 8, SHADER_PLACEHOLDER, 'shader for the whole wall',
    'glsl',
  );
  one<HTMLElement>('edit-wall-box').append(wallBox.el);

  // ---- the shaders that come with the app, and the templates ----

  const cardShaders = shaderChips(
    CARD_SHADERS, shaderBox, one<HTMLDivElement>('edit-presets'), 'shaders that come with the app for a card',
    () => refresh(),
  );
  const wallShaders = shaderChips(
    WALL_SHADERS, wallBox, one<HTMLDivElement>('edit-wall-presets'), 'shaders that come with the app for the whole wall',
    () => refresh(),
  );

  /** The template picked last, while its code is still in the box it goes to. */
  let templatePicked: string | null = null;
  /** Mark the template whose code is in a box, as a shader's chip is marked. */
  const markTemplates = () => {
    const held = templateInBox(allTemplates(), templatePicked, htmlBox.input.value);
    templates.mark((t) => t === held);
  };
  const templates = templateChips(one<HTMLElement>('edit-template-list'), (t) => {
    // A template says what the card shows, all of it: its code goes in
    // the HTML box and its CSS in the CSS box. The shaders stay: they
    // only change how the card is drawn.
    templatePicked = t.id;
    htmlBox.set(t.code);
    cssBox.set(t.css ?? '');
    htmlBox.setStatus('');
    cssBox.setStatus('');
    markTemplates();
    refresh();
    // The box takes the keys, as the shaders box does when a shader is
    // picked (chips.ts).
    htmlBox.input.setSelectionRange(0, 0);
    htmlBox.input.focus({ preventScroll: true });
    htmlBox.input.scrollIntoView({ block: 'nearest' });
  });

  // ---- the row with the action ----

  const put = one<HTMLButtonElement>('edit-put');
  const clear = one<HTMLButtonElement>('edit-wall-clear');
  const hint = one<HTMLElement>('edit-hint');
  /**
   * Whether the button has a card to put on the wall. A card is what
   * its code says when it has some — HTML code, for a new card or for
   * one being edited that shows such code — so then there has to be
   * some. A card of a kind keeps its look without any, and takes the
   * shaders.
   */
  const refresh = () => {
    // On the page for the whole wall the line names the shader in the
    // box, as the chip marked above does, or says the wall has none.
    // Remove is for a wall that has a shader, so it is off without one.
    if (!one<HTMLElement>('edit-wall-acts').hidden) {
      clear.disabled = wallNow.trim() === '';
      const held = wallShaders.inBox();
      hint.textContent = held
        ? `${held.name} is in the box: save puts it on the wall`
        : wallNow.trim() === ''
          ? 'the wall has no shader yet: click one above, or write one below'
          : 'Ctrl/Cmd+Enter in the box saves too';
      return;
    }
    const editing = target.card !== null;
    const showsCode = htmlBox.input.value.trim() !== '';
    put.disabled = !showsCode && (!editing || !!target.card?.html);
    // The line beside the button says when the box holds a shader that
    // comes with the app, as the chip marked above does.
    const inBox = cardShaders.inBox();
    // A button that is off shows no tooltip, so the line beside it says
    // what the code area is waiting for.
    hint.textContent = put.disabled
      ? editing
        ? 'this card is what its code says: write some below, or pick a template above'
        : 'write HTML code below to add a card of your own, or pick a template above'
      : inBox
        ? `${inBox.name} is in the shaders box: ${editing ? 'save puts it on the card' : 'the new card gets it'}`
        : `Ctrl/Cmd+Enter in a box ${editing ? 'saves' : 'adds'} too`;};
  const handIn = () => {
    const problem = actions.code(
      target, htmlBox.input.value, cssBox.input.value, shaderBox.input.value.trim(),
    );
    if (!problem) {
      el.close();
      return;
    }
    // The message goes under the box it is about, which takes the focus,
    // and is brought into view: it may be below the window's fold.
    const box: CodeBox = problem.box === 'html' ? htmlBox
      : problem.box === 'css' ? cssBox : shaderBox;
    box.setStatus(problem.message, 'error');
    box.input.focus();
    box.status.scrollIntoView({ block: 'nearest' });
  };
  for (const box of [htmlBox, cssBox, shaderBox]) {
    // A message is about the code as it was, so writing clears it; and
    // the button asks again whether there is a card to put on the wall.
    // Writing in the shaders box may make them one that comes with the
    // app, or stop them being one; writing in the HTML box does the
    // same to a template.
    box.onChange = () => {
      box.setStatus('');
      if (box === shaderBox) cardShaders.mark();
      else markTemplates();
      refresh();
    };    box.onApply = handIn;
  }
  put.addEventListener('click', handIn);

  /**
   * Hand the wall its shader: the code in the box, or null to take the
   * one it has off. The window closes once the wall has it, so the wall
   * is there to be seen; a shader that does not compile leaves the
   * window open, saying so under the box.
   */
  const saveWall = (code: string | null) => {
    const error = actions.wallShader(code);
    if (error === null) {
      el.close();
      return;
    }
    wallBox.setStatus(`not applied, the shader does not compile:\n${error}`, 'error');
    wallBox.input.focus();
    wallBox.status.scrollIntoView({ block: 'nearest' });
  };
  one<HTMLButtonElement>('edit-wall-put').addEventListener('click', () => saveWall(wallBox.input.value.trim()));
  clear.addEventListener('click', () => saveWall(null));
  wallBox.onApply = () => saveWall(wallBox.input.value.trim());
  wallBox.onChange = () => {
    wallBox.setStatus('');
    wallShaders.mark();
    refresh();
  };

  // ---- the pages ----

  const tabs = [...el.querySelectorAll<HTMLButtonElement>('.edit-window__tab')];
  const pages = [...el.querySelectorAll<HTMLElement>('.edit-page')];
  /** One page shown at a time, its tab lit and the other out of the tab order; the row with the action follows it. */
  const showPage = (page: Page) => {
    for (const tab of tabs) {
      const here = tab.dataset.page === page;
      tab.setAttribute('aria-selected', String(here));
      tab.tabIndex = here ? 0 : -1;
    }
    for (const other of pages) other.hidden = other.dataset.page !== page;
    one<HTMLElement>('edit-title').textContent = page === 'wall' ? 'The whole wall'
      : target.card ? 'Edit a card' : 'Add a card';
    put.textContent = target.card ? 'save' : 'add this card';
    one<HTMLElement>('edit-where').textContent = page === 'wall'
      ? 'one shader over the whole wall, which changes how every card on it is drawn'
      : describes(target);
    one<HTMLElement>('edit-card-acts').hidden = page !== 'card';
    one<HTMLElement>('edit-wall-acts').hidden = page !== 'wall';
    refresh();
  };
  for (const [i, tab] of tabs.entries()) {
    tab.addEventListener('click', () => showPage(tab.dataset.page as Page));
    // The arrows and their keys move between the tabs, as in any row of
    // tabs, and the page shown follows the focus.
    tab.addEventListener('keydown', (e) => {
      const last = tabs.length - 1;
      const to = e.key === 'ArrowRight' ? Math.min(i + 1, last)
        : e.key === 'ArrowLeft' ? Math.max(i - 1, 0)
          : e.key === 'Home' ? 0
            : e.key === 'End' ? last : -1;
      if (to < 0) return;
      e.preventDefault();
      showPage(tabs[to].dataset.page as Page);
      tabs[to].focus();
    });
  }

  one<HTMLButtonElement>('edit-close').addEventListener('click', () => el.close());
  // The window is in the page only while it is open, so nothing that
  // looks for cards on the wall finds this one. What was written in
  // the boxes stays for the next time it opens on empty cells.
  el.addEventListener('close', () => el.remove());
  refresh();

  return {
    el,
    show(at: EditTarget, wallShader: string) {
      target = at;
      const { card } = at;
      // While a card is edited, the keys start on the button that saves.
      // While one is added, they start on the first template: Enter on it
      // only fills the box, nothing is changed.
      // A template's code goes in the HTML box; its CSS, when the
      // template carries any, goes in the CSS box beside it.
      put.autofocus = card !== null;
      // The boxes show the code of the card being edited. For a card to
      // come they keep what is in them, which may be a draft.
      if (card) {
        htmlBox.set(card.html ?? '');
        cssBox.set(card.css ?? '');
        shaderBox.set(card.shaders ?? '');
        // What the boxes hold is the card's, not a template picked before.
        templatePicked = null;
      }
      htmlBox.setStatus('');
      cssBox.setStatus('');
      shaderBox.setStatus('');
      cardShaders.mark();
      // The templates are the ones saved now; the chip of the one whose
      // code is in a box is marked.
      templates.list(allTemplates());
      markTemplates();
      // A new card starts from the cells the menu was opened on, not
      // from the size typed for the one before.
      cols.value = String(at.rect.w);
      rows.value = String(at.rect.h);
      one<HTMLElement>('edit-size').hidden = card !== null;
      // The box for the wall shows the shader the wall has.
      wallNow = wallShader;
      wallBox.set(wallShader);
      wallBox.setStatus('');
      wallShaders.mark();
      // The window opens on the card, whatever page it was closed on.
      showPage('card');
      if (el.open) return;
      document.body.append(el);
      showModalDismissing(el, () => el.close());
    },
  };
}
