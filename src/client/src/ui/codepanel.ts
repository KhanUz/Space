import { wallCodebox } from './hud';
import type { LayoutCard } from '../grid/layouts';
import { touchesCard, type CellRect } from '../grid/selection';
import {
  CARD_SHADERS, WALL_SHADERS, SHADER_PLACEHOLDER, chip, shaderChips, templateChips, templateInBox,
} from './chips';
import {
  allTemplates, checkTemplate, loadTemplates, newTemplateId, saveTemplates,
  type CardTemplate,
} from '../cards/templates';
import { sanitizeHtml } from '../cards/sanitize';
import { showModalDismissing } from './dialog';

// The code panel: what `code` in the settings popover opens. It has
// three pages, chosen from the tabs under the title.
//
// The first page is for the shader of one card. The cards of my wall
// are chips: a click chooses the card, and the box under the shaders
// that come with the app holds that card's shader, to be changed and
// saved on it. The wall's own menu reaches a card's shader only from
// the edit window, so here every card can be picked in one place.
//
// The second page is for the shader of my wall, as the edit window's
// page is (editwindow.ts).
//
// The third page is for templates: code a card starts from, written in
// HTML (cards/templates.ts). Some come with the app; the user's own are
// entered here, with a preview of the card each makes, and saved in
// this browser. A card is made from a template in the edit window, or
// from this page.
//
// The panel owns its shape and nothing else: the wall saves the
// shaders and adds the card, after checking the code.

/** What the wall does with what was written in the panel. */
export interface CodePanelActions {
  /** The cards of my wall, as they are now. */
  cards(): LayoutCard[];
  /** The cells selected on my wall, or null when none is. */
  selection(): CellRect | null;
  /** The shader my wall has; empty when it has none. */
  wallShader(): string;
  /**
   * Give a card of my wall a shader; empty takes the card's shader
   * off. What comes back is the message that says why it was not
   * saved, and null once it is.
   */
  cardShader(cardId: string, code: string): string | null;
  /** Give my wall a shader, or take it off with null; as above. */
  setWallShader(code: string | null): string | null;
  /**
   * Add a card to my wall from a template. What comes back is the
   * message that says why it was not added, and null once it is.
   */
  addFromTemplate(template: { name: string; code: string; css?: string }): string | null;
}

export interface CodePanel {
  /** The dialog element; its `open` says whether the panel is showing. */
  readonly el: HTMLDialogElement;
  /** Show the panel, on the page it was left on, or on the page named. */
  show(page?: Page): void;
}

/** The three pages of the panel. */
type Page = 'card' | 'wall' | 'templates';

/** What the empty HTML box shows. */
const HTML_PLACEHOLDER = '<h3>Hello</h3><p>your HTML</p>';

const TITLE: Record<Page, string> = {
  card: "A card's shader",
  wall: 'My wall',
  templates: 'Templates',
};

/** What the page is about, under the title. */
const WHERE: Record<Page, string> = {
  card: 'one shader for a card on my wall, which changes how that card is drawn',
  wall: 'one shader over my wall, which changes how every card on it is drawn',
  templates: 'code a card starts from: written in HTML',
};

export function codePanel(actions: CodePanelActions): CodePanel {
  const el = document.createElement('dialog');
  el.id = 'code-panel';
  // The panel has the edit window's shape and wears its class; its own
  // is for what is its alone.
  el.className = 'edit-window code-panel';
  el.setAttribute('aria-labelledby', 'code-title');
  el.setAttribute('aria-describedby', 'code-where');
  el.innerHTML = `
    <div class="edit-window__scroll">
      <header class="edit-window__head">
        <div>
          <h1 class="edit-window__title" id="code-title"></h1>
          <p class="edit-window__where" id="code-where"></p>
        </div>
        <button type="button" class="edit-window__close" id="code-close" aria-label="close" title="close (Esc)">&times;</button>
      </header>
      <div class="edit-window__tabs" role="tablist" aria-label="what to write">
        <button type="button" class="edit-window__tab" role="tab" id="code-tab-card" aria-controls="code-page-card" data-page="card">card shader</button>
        <button type="button" class="edit-window__tab" role="tab" id="code-tab-wall" aria-controls="code-page-wall" data-page="wall">whole wall</button>
        <button type="button" class="edit-window__tab" role="tab" id="code-tab-templates" aria-controls="code-page-templates" data-page="templates">templates</button>
      </div>
      <div class="edit-page" id="code-page-card" role="tabpanel" aria-labelledby="code-tab-card" data-page="card">
        <section class="edit-window__part" aria-labelledby="code-cards-label">
          <div class="edit-window__labelrow">
            <h2 class="edit-window__label" id="code-cards-label">cards on my wall</h2>
            <span class="edit-window__note">pick the card the shader is for</span>
          </div>
          <div class="edit-shaders" id="code-cards" role="group" aria-label="cards on my wall"></div>
        </section>
        <section class="edit-window__part" aria-labelledby="code-card-presets-label">
          <div class="edit-window__labelrow">
            <h2 class="edit-window__label" id="code-card-presets-label">built-in shaders</h2>
            <span class="edit-window__note">click one to put its code in the box</span>
          </div>
          <div class="edit-shaders" id="code-card-presets" role="group"></div>
        </section>
        <section class="edit-window__part" aria-labelledby="code-card-own">
          <h2 class="edit-window__label" id="code-card-own">your own</h2>
          <div class="edit-code__field" id="code-card-box">
            <label class="edit-code__label" for="code-card-shader">shader for this card</label>
          </div>
        </section>
      </div>
      <div class="edit-page" id="code-page-wall" role="tabpanel" aria-labelledby="code-tab-wall" data-page="wall" hidden>
        <section class="edit-window__part" aria-labelledby="code-wall-presets-label">
          <div class="edit-window__labelrow">
            <h2 class="edit-window__label" id="code-wall-presets-label">built-in shaders</h2>
            <span class="edit-window__note">click one to put its code in the box</span>
          </div>
          <div class="edit-shaders" id="code-wall-presets" role="group"></div>
        </section>
        <section class="edit-window__part" aria-labelledby="code-wall-own">
          <h2 class="edit-window__label" id="code-wall-own">your own</h2>
          <div class="edit-code__field" id="code-wall-box">
            <label class="edit-code__label" for="code-wall-shader">shader for my wall</label>
          </div>
        </section>
      </div>
      <div class="edit-page" id="code-page-templates" role="tabpanel" aria-labelledby="code-tab-templates" data-page="templates" hidden>
        <section class="edit-window__part" aria-labelledby="code-templates-label">
          <div class="edit-window__labelrow">
            <h2 class="edit-window__label" id="code-templates-label">templates</h2>
            <span class="edit-window__note">click one to open it below; + new starts one from nothing</span>
          </div>
          <div id="code-template-list"></div>
        </section>
        <section class="edit-window__part" aria-labelledby="code-template-own">
          <h2 class="edit-window__label" id="code-template-own">the template</h2>
          <div class="code-panel__meta">
            <label class="code-panel__name" for="code-template-name">name
              <input type="text" id="code-template-name" maxlength="40" placeholder="what it is called" autocomplete="off">
            </label>
          </div>
          <div class="edit-code__field" id="code-template-box">
            <label class="edit-code__label" for="code-template-code">code</label>
          </div>
          <div class="edit-code__field">
            <span class="edit-code__label">preview</span>
            <div class="code-panel__stage"><div class="card card--custom code-panel__card" id="code-preview"></div></div>
          </div>
        </section>
      </div>
    </div>
    <footer class="edit-window__foot">
      <span class="edit-window__hint" id="code-hint"></span>
      <span class="edit-window__acts" id="code-card-acts">
        <button type="button" class="hud-primary edit-window__put" id="code-card-put">save on the card</button>
      </span>
      <span class="edit-window__acts" id="code-wall-acts" hidden>
        <button type="button" id="code-wall-clear">remove</button>
        <button type="button" class="hud-primary edit-window__put" id="code-wall-put">save on my wall</button>
      </span>
      <span class="edit-window__acts" id="code-templates-acts" hidden>
        <button type="button" id="code-template-delete">delete</button>
        <button type="button" id="code-template-add">add to my wall</button>
        <button type="button" class="hud-primary edit-window__put" id="code-template-save">save template</button>
      </span>
    </footer>`;
  const one = <T extends HTMLElement>(id: string) => el.querySelector(`#${id}`) as T;

  /** The page shown, kept from one opening to the next. */
  let page: Page = 'card';
  const hint = one<HTMLElement>('code-hint');

  // ---- the shader of one card ----

  /** The card the shader is for, by id; null when my wall has no card. */
  let chosen: string | null = null;
  const cardHost = one<HTMLElement>('code-cards');
  const cardAt = (id: string | null): LayoutCard | null =>
    actions.cards().find((c) => c.id === id) ?? null;

  const cardBox = wallCodebox(
    'code-card-shader', 'code-card-shader-status', 8, SHADER_PLACEHOLDER, 'shader for this card',
    'glsl',
  );
  one<HTMLElement>('code-card-box').append(cardBox.el);
  const cardShaders = shaderChips(
    CARD_SHADERS, cardBox, one<HTMLElement>('code-card-presets'), 'shaders that come with the app for a card',
    () => refresh(),
  );

  /**
   * The cards of my wall as chips, and the card the page works on: the
   * one the selection touches, else the one chosen before that is
   * still on the wall, else the first. The box then shows that card's
   * shader, which is what is on the card until the box is changed.
   */
  const listCards = () => {
    const cards = actions.cards();
    const selection = actions.selection();
    const picked = (selection ? cards.find((c) => touchesCard(selection, c)) : null)
      ?? cardAt(chosen) ?? cards[0] ?? null;
    chosen = picked?.id ?? null;
    cardHost.textContent = '';
    for (const c of cards) {
      const item = chip(c.label, `${c.label} at (${c.cx}, ${c.cy})`);
      // A card that has a shader is marked, so the shaded ones are told
      // from the others at a glance.
      if (c.shaders) item.dataset.shaded = '';
      item.dataset.id = c.id;
      item.addEventListener('click', () => {
        chosen = c.id;
        showCard();
      });
      cardHost.append(item);
    }
    showCard();
  };
  /** The box shows the chosen card's shader, and that card's chip is marked. */
  const showCard = () => {
    const card = cardAt(chosen);
    for (const item of cardHost.querySelectorAll<HTMLElement>('.edit-shader')) {
      if (item.dataset.id === chosen) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    }
    cardBox.set(card?.shaders ?? '');
    cardBox.setStatus('');
    cardShaders.mark();
    refresh();
  };
  /**
   * Save the shader on the card. The panel closes once the card has
   * it, so the card is there to be seen; what is refused leaves the
   * panel open, saying why under the box.
   */
  const saveCard = () => {
    const card = cardAt(chosen);
    if (!card) return;
    const problem = actions.cardShader(card.id, cardBox.input.value.trim());
    if (problem === null) {
      el.close();
      return;
    }
    cardBox.setStatus(problem, 'error');
    cardBox.input.focus();
    cardBox.status.scrollIntoView({ block: 'nearest' });
  };
  one<HTMLButtonElement>('code-card-put').addEventListener('click', saveCard);
  cardBox.onApply = saveCard;
  cardBox.onChange = () => {
    cardBox.setStatus('');
    cardShaders.mark();
    refresh();
  };

  // ---- the shader of the whole wall ----

  const wallBox = wallCodebox(
    'code-wall-shader', 'code-wall-shader-status', 8, SHADER_PLACEHOLDER, 'shader for my wall',
    'glsl',
  );
  one<HTMLElement>('code-wall-box').append(wallBox.el);
  const wallShaders = shaderChips(
    WALL_SHADERS, wallBox, one<HTMLElement>('code-wall-presets'), 'shaders that come with the app for the whole wall',
    () => refresh(),
  );
  /** The shader my wall had when the panel opened: `remove` is for a wall that has one. */
  let wallNow = '';
  const saveWall = (code: string | null) => {
    const problem = actions.setWallShader(code);
    if (problem === null) {
      el.close();
      return;
    }
    wallBox.setStatus(problem, 'error');
    wallBox.input.focus();
    wallBox.status.scrollIntoView({ block: 'nearest' });
  };
  one<HTMLButtonElement>('code-wall-put').addEventListener('click', () => saveWall(wallBox.input.value.trim()));
  one<HTMLButtonElement>('code-wall-clear').addEventListener('click', () => saveWall(null));
  wallBox.onApply = () => saveWall(wallBox.input.value.trim());
  wallBox.onChange = () => {
    wallBox.setStatus('');
    wallShaders.mark();
    refresh();
  };

  // ---- templates ----

  /**
   * The template in the editor. `id` is null for one not saved yet;
   * the id of one that comes with the app means saving makes a copy.
   */
  const draft = { id: null as string | null };
  const nameInput = one<HTMLInputElement>('code-template-name');
  const codeBox = wallCodebox(
    'code-template-code', 'code-template-code-status', 8, HTML_PLACEHOLDER, "the template's code",
    'html',
  );
  const cssBox = wallCodebox(
    'code-template-css', 'code-template-css-status', 5, '.cw-tag { color: #58a6ff; }', "the template's CSS",
    'css',
  );
  one<HTMLElement>('code-template-box').append(codeBox.el, cssBox.el);
  const preview = one<HTMLElement>('code-preview');

  /**
   * Draw the preview: the card a template of this code makes, two
   * cells wide. The HTML and the CSS are limited to what a card may
   * show (sanitize.ts); the preview carries a scope id of its own, so
   * the template's CSS dresses the preview and nothing else.
   */
  const drawPreview = (): boolean => {
    const css = cssBox.input.value.trim();
    const wrap = css ? `<style>${css}</style>` : '';
    preview.innerHTML = `<div class="card__inner" id="cw-template-preview">${sanitizeHtml(codeBox.input.value + wrap, 'cw-template-preview')}</div>`;
    return true;
  };

  /** The template whose code is in the box, if any. */
  const templateHeld = () => templateInBox(allTemplates(), draft.id, codeBox.input.value);
  /** Mark the template whose code is in the box, as a shader's chip is marked. */
  const markTemplates = () => {
    const held = templateHeld();
    templates.mark((t) => t === held);
  };
  /** Mark the kind in the editor, draw the preview and bring the row with the action up to date. */
  const syncEditor = () => {
    // The templates are the ones saved now.
    templates.list(allTemplates());
    markTemplates();
    if (page === 'templates') drawPreview();
    refresh();
  };
  /** The template in the editor is one the user saved: it can be deleted, and saved over. */
  const isMine = () => draft.id !== null && loadTemplates().some((t) => t.id === draft.id);

  /** The editor shows the draft as it is now. */
  const showEditor = () => {
    codeBox.setStatus('');
    syncEditor();
  };
  /** Open a template in the editor. */
  const openTemplate = (template: CardTemplate) => {
    draft.id = template.id;
    nameInput.value = template.name;
    codeBox.set(template.code);
    cssBox.set(template.css ?? '');
    showEditor();
  };
  /** Start a template from nothing, in place of what the editor holds. */
  const startBlank = () => {
    draft.id = null;
    nameInput.value = '';
    codeBox.set('');
    cssBox.set('');
    showEditor();
  };
  const templates = templateChips(one<HTMLElement>('code-template-list'), openTemplate, startBlank);

  /** Put a message about the template's code under its box, and bring the box into view. */
  const complain = (message: string) => {
    codeBox.setStatus(message, 'error');
    codeBox.input.focus();
    codeBox.status.scrollIntoView({ block: 'nearest' });
  };

  /**
   * Save the template: over the user's own one in the editor, or as a
   * new one, which is what saving one that comes with the app does.
   * Its code has to be something a card can show.
   */
  const saveTemplate = () => {
    const code = codeBox.input.value;
    const css = cssBox.input.value;
    const problem = checkTemplate(code);
    if (problem !== null) {
      complain(problem);
      return;
    }
    const name = nameInput.value.trim() || 'untitled';
    const saved: CardTemplate = {
      id: isMine() ? draft.id! : newTemplateId(), name, code,
      css: css.trim() || undefined,
    };
    const mine = loadTemplates();
    saveTemplates(mine.some((t) => t.id === saved.id)
      ? mine.map((t) => (t.id === saved.id ? saved : t))
      : [...mine, saved]);
    draft.id = saved.id;
    nameInput.value = name;
    syncEditor();
    hint.textContent = `saved "${name}": it is in the row above, and among the templates in the edit window`;
  };

  /**
   * Take the user's template in the editor out of the list. Its code
   * stays in the editor, so saving brings it back.
   */
  const deleteTemplate = () => {
    if (!isMine()) return;
    const name = nameInput.value.trim() || 'untitled';
    saveTemplates(loadTemplates().filter((t) => t.id !== draft.id));
    draft.id = null;
    syncEditor();
    hint.textContent = `"${name}" is deleted. Its code is still in the editor: save brings it back`;
  };

  /** Add a card to my wall from what the editor holds. The panel closes once the card is on the wall. */
  const addToWall = () => {
    const code = codeBox.input.value;
    const css = cssBox.input.value;
    const problem = checkTemplate(code);
    if (problem !== null) {
      complain(problem);
      return;
    }
    const why = actions.addFromTemplate({ name: nameInput.value.trim() || 'untitled', code, css: css.trim() || undefined });
    if (why === null) {
      el.close();
      return;
    }
    hint.textContent = why;
  };
  one<HTMLButtonElement>('code-template-save').addEventListener('click', saveTemplate);
  one<HTMLButtonElement>('code-template-delete').addEventListener('click', deleteTemplate);
  one<HTMLButtonElement>('code-template-add').addEventListener('click', addToWall);
  codeBox.onApply = saveTemplate;
  cssBox.onApply = saveTemplate;
  codeBox.onChange = () => {
    codeBox.setStatus('');
    // The list itself did not change; only which template the box holds.
    markTemplates();
    if (page === 'templates') drawPreview();
    refresh();
  };
  cssBox.onChange = () => {
    cssBox.setStatus('');
    if (page === 'templates') drawPreview();
    refresh();
  };
  nameInput.addEventListener('input', () => refresh());

  // ---- the row with the action ----

  /** Say beside the buttons what they will do, and switch off the ones that have nothing to do. */
  const refresh = () => {
    for (const p of ['card', 'wall', 'templates'] as const) {
      one<HTMLElement>(`code-${p}-acts`).hidden = p !== page;
    }
    if (page === 'card') {
      const card = cardAt(chosen);
      one<HTMLButtonElement>('code-card-put').disabled = card === null;
      // The line beside the button names the card, and when the box
      // holds a shader that comes with the app, as its chip is marked.
      const inBox = cardShaders.inBox();
      hint.textContent = card === null
        ? 'my wall has no card to give a shader to'
        : inBox
          ? `${inBox.name} is in the box: save puts it on ${card.label} at (${card.cx}, ${card.cy})`
          : `the shader goes on ${card.label} at (${card.cx}, ${card.cy}). An empty box takes the card's shader off`;
      return;
    }
    if (page === 'wall') {
      one<HTMLButtonElement>('code-wall-clear').disabled = wallNow.trim() === '';
      const inBox = wallShaders.inBox();
      hint.textContent = inBox
        ? `${inBox.name} is in the box: save puts it on my wall`
        : wallNow.trim() === ''
          ? 'my wall has no shader yet: click one above, or write one below'
          : 'Ctrl/Cmd+Enter in the box saves too';
      return;
    }
    one<HTMLButtonElement>('code-template-delete').disabled = !isMine();
    const held = templateHeld();
    hint.textContent = held?.builtin
      ? `${held.name} comes with the app: saving keeps a copy of it as yours`
      : "a card starts from a template's code and then changes on its own. Ctrl/Cmd+Enter in the box saves the template";
  };

  // ---- the pages ----

  const tabs = [...el.querySelectorAll<HTMLButtonElement>('.edit-window__tab')];
  const pages = [...el.querySelectorAll<HTMLElement>('.edit-page')];
  /** One page shown at a time, its tab lit and the others out of the tab order; the row with the action follows it. */
  const showPage = (to: Page) => {
    page = to;
    for (const tab of tabs) {
      const here = tab.dataset.page === to;
      tab.setAttribute('aria-selected', String(here));
      tab.tabIndex = here ? 0 : -1;
      // The keys start on the tab of the page shown.
      tab.autofocus = here;
    }
    for (const other of pages) other.hidden = other.dataset.page !== to;
    one<HTMLElement>('code-title').textContent = TITLE[to];
    one<HTMLElement>('code-where').textContent = WHERE[to];
    refresh();
  };
  for (const [i, tab] of tabs.entries()) {
    tab.addEventListener('click', () => showPage(tab.dataset.page as Page));
    // The arrows and their keys move between the tabs, as in the edit window.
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

  one<HTMLButtonElement>('code-close').addEventListener('click', () => el.close());
  // The panel is in the page only while it is open. The template in
  // the editor stays for the next time it opens.
  el.addEventListener('close', () => {
    el.remove();
  });
  showPage(page);

  return {
    el,
    show(to?: Page) {
      if (to) page = to;
      listCards();
      wallNow = actions.wallShader();
      wallBox.set(wallNow);
      wallBox.setStatus('');
      wallShaders.mark();
      syncEditor();
      showPage(page);
      if (el.open) return;
      document.body.append(el);
      showModalDismissing(el, () => el.close());
      // The preview has its size once the panel is on the page.
      if (page === 'templates') drawPreview();
    },
  };
}
