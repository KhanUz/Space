import type { CodeBox } from './codebox';
import { SHADER_PRESETS } from '../grid/shaders';
import type { CardTemplate } from '../cards/templates';

// Chips: the small pills that stand for a shader, a template or a card,
// so that one click puts its code where it is worked on. They are in the
// edit window (editwindow.ts) and in the code panel (codepanel.ts),
// which is why they are built here, once.

export type ShaderPreset = (typeof SHADER_PRESETS)[number];

/** The shaders that come with the app for one card, and for the whole wall, in the order they are listed. */
export const CARD_SHADERS: ShaderPreset[] = SHADER_PRESETS.filter((p) => p.where === 'card');
export const WALL_SHADERS: ShaderPreset[] = SHADER_PRESETS.filter((p) => p.where === 'wall');

/**
 * What a shader does, in words: the comment its code opens with, which
 * every shader that comes with the app starts with.
 */
export function says(code: string): string {
  return /^\/\/\s*(.+)$/m.exec(code)?.[1].trim() ?? '';
}

/** What the empty shader box shows: the one function a shader is. Its lines are kept short enough for the box. */
export const SHADER_PLACEHOLDER = `// one GLSL function
vec4 effect(vec2 uv,
            vec4 color, float time) {
  return color;
}`;

/**
 * One chip: a pill that says its name, and what it does on hover and to
 * a screen reader. Its look is `.edit-shader` (hud.css), whatever it
 * stands for.
 */
export function chip(name: string, note = ''): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'edit-shader';
  el.dataset.name = name;
  el.textContent = name;
  if (note) el.title = note;
  return el;
}

/**
 * The shaders of a list as chips: a click puts one's code in the box
 * given, for the card or for the wall. The chip whose code is in the
 * box is marked, the way the card being edited is marked among the
 * built-in cards; code changed by hand is no longer that shader.
 * `after` runs once the code is in the box: the window asks again
 * whether there is something to save.
 */
export function shaderChips(
  list: readonly ShaderPreset[], box: CodeBox, host: HTMLElement, label: string, after?: () => void,
) {
  host.setAttribute('aria-label', label);
  /** The chip of each shader. */
  const chipOf = new Map<ShaderPreset, HTMLButtonElement>();
  const inBox = (): ShaderPreset | null => {
    const held = box.input.value.trim();
    return list.find((p) => p.code.trim() === held) ?? null;
  };
  const mark = () => {
    const held = inBox();
    for (const [p, item] of chipOf) {
      if (p === held) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    }
  };
  for (const p of list) {
    const item = chip(p.name);
    // The name is what the chip says; the line the shader opens with
    // says what it does, on hover and to a screen reader.
    const what = says(p.code);
    if (what) item.title = what;
    item.addEventListener('click', () => {
      // The code goes in the box, not on the card or the wall: save
      // puts it there, with whatever else the boxes hold.
      box.set(p.code);
      // The code as it is now has not been tried, so a message about
      // the code as it was does not apply to it.
      box.setStatus('');
      mark();
      after?.();
      // The box takes the keys from here: Ctrl/Cmd+Enter saves. The
      // caret goes to the start, so the box shows the code from its
      // first line, which says what the shader does. Focusing does
      // not scroll: the scroll after it brings the whole box into
      // view, which on a small screen is below the fold.
      const input = box.input;
      input.setSelectionRange(0, 0);
      input.focus({ preventScroll: true });
      input.scrollIntoView({ block: 'nearest' });
    });
    host.append(item);
    chipOf.set(p, item);
  }
  return { mark, inBox };
}

/**
 * The templates as chips, in one row. The row is filled by `list`, as
 * the templates are at that moment: the ones that come with the app,
 * then the user's. A click hands a template to `pick`. With `fresh`,
 * the row opens on a chip that starts a template from nothing.
 */
export function templateChips(
  host: HTMLElement,
  pick: (template: CardTemplate) => void,
  fresh?: () => void,
) {
  host.className = 'edit-templates';
  host.innerHTML = `
    <div class="edit-templates__row">
      <div class="edit-shaders" data-kind="html" role="group" aria-label="templates written in HTML"></div>
    </div>`;
  const row = host.querySelector<HTMLElement>('[data-kind="html"]')!;
  /** The chip of each template listed. */
  const chipOf = new Map<CardTemplate, HTMLButtonElement>();
  return {
    list(templates: readonly CardTemplate[]) {
      row.textContent = '';
      if (fresh) {
        const start = chip('+ new', 'write a template from nothing');
        start.dataset.id = '';
        start.addEventListener('click', () => fresh());
        row.append(start);
      }
      chipOf.clear();
      for (const t of templates) {
        const item = chip(t.name, t.builtin ? 'comes with the app' : 'yours: saved in the code panel');
        item.dataset.id = t.id;
        item.addEventListener('click', () => pick(t));
        row.append(item);
        chipOf.set(t, item);
      }
    },
    /** Mark the templates `is` names; the others are unmarked. */
    mark(is: (template: CardTemplate) => boolean) {
      for (const [t, item] of chipOf) {
        if (is(t)) item.setAttribute('aria-current', 'true');
        else item.removeAttribute('aria-current');
      }
    },
  };
}

/**
 * The template whose code is in a box of the code area, to mark its
 * chip, as a shader's chip is marked: the one picked last, while its
 * code is still there unchanged, or else the first whose code is. Code
 * changed by hand is no longer a template's.
 */
export function templateInBox(
  templates: readonly CardTemplate[], pickedId: string | null, html: string,
): CardTemplate | null {
  const holds = (t: CardTemplate) => t.code.trim() === html.trim();
  return templates.find((t) => t.id === pickedId && holds(t)) ?? templates.find(holds) ?? null;
}
