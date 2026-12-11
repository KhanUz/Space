// The code box: a textarea with line numbers, a status line and a
// load-file button. It is the one way the wall takes code from the user:
// the HTML of a card, the shader of a card and the shader of the wall
// are all one of these.
//
// The box is plain DOM on purpose: an editor field, not a service. The
// textarea keeps the id the owner asks for, so scripts and the wall can
// always find it, and every change goes out as a normal input event.

export interface CodeBoxOptions {
  /** The id for the textarea, so tests and the owner can find it. */
  id: string;
  /** Visible lines before the box is grown; it can be resized taller. */
  rows?: number;
  /** The text shown in an empty box. */
  placeholder?: string;  /** The id for the status line under the box, when one is wanted. */
  statusId?: string;
  /** The file-picker filter: extensions and MIME types. */
  accept?: string;
  /** What the box is for; shown as its title and aria-label. */
  label?: string;
  /** The language in the box, so it can be prettified on ask: HTML,
   *  CSS, or the shader language. Left out, there is no format button. */
  kind?: 'html' | 'css' | 'glsl';
}

export interface CodeBox {
  /** The whole box: editor page, status line and file input. */
  el: HTMLElement;
  /** The textarea itself. */
  input: HTMLTextAreaElement;
  /** The status line under the box. */
  status: HTMLElement;
  /** Programmatic write: silent on purpose (no input event), so a
   *  listener that echoes through set() cannot loop with itself. */
  set(code: string): void;
  /** The line under the box: quiet words, or an error in red. */
  setStatus(text: string, kind?: 'quiet' | 'error'): void;
  /** Called for every input event the box produces. */
  onChange?: () => void;
  /** Called on Ctrl/Cmd+Enter, the box's gesture for "apply this". */
  onApply?: () => void;
}

import { formatCode } from './format';

export function codebox(options: CodeBoxOptions): CodeBox {
  const el = document.createElement('div');
  el.className = 'codebox';

  // The page: the gutter of line numbers laid over a textarea that is
  // told to leave room for it. Numbers and text share the same font and
  // line height, so the lines stay level while the text scrolls.
  const page = document.createElement('div');
  page.className = 'codebox__page';
  const gutter = document.createElement('div');
  gutter.className = 'codebox__gutter';
  gutter.setAttribute('aria-hidden', 'true');
  const input = document.createElement('textarea');
  input.className = 'codebox__input';
  input.id = options.id;
  input.rows = options.rows ?? 6;
  input.spellcheck = false;
  input.wrap = 'off'; // one logical line is one row, so numbers stay true
  if (options.placeholder) input.placeholder = options.placeholder;
  if (options.label) {
    input.title = options.label;
    input.setAttribute('aria-label', options.label);
  }
  page.append(gutter, input);

  // The foot: the file loader, the formatter when the box has a
  // language, and the status line.
  const foot = document.createElement('div');
  foot.className = 'codebox__foot';
  const load = document.createElement('button');
  load.type = 'button';
  load.className = 'codebox__load';
  load.textContent = 'load file…';
  load.title = 'put a file of code into the box';
  const status = document.createElement('span');
  status.className = 'codebox__status';
  if (options.statusId) status.id = options.statusId;
  foot.append(load, status);
  let format: HTMLButtonElement | null = null;
  if (options.kind) {
    format = document.createElement('button');
    format.type = 'button';
    format.className = 'codebox__load';
    format.textContent = 'format';
    format.title = 'prettify the code in this box';
    format.hidden = true; // shown once there is code to pretty
    foot.append(format);
  }
  const file = document.createElement('input');
  file.type = 'file';
  file.className = 'codebox__file';
  if (options.accept) file.accept = options.accept;

  el.append(page, foot, file);

  const box: CodeBox = {
    el, input, status,
    /** Programmatic writes stay silent: no input event, so listeners
     *  that echo through set() can never loop with itself. */
    set(code) {
      input.value = code;
      drawGutter();
      drawFormat();
    },
    setStatus(text, kind = 'quiet') {
      status.textContent = text;
      status.classList.toggle('is-error', kind === 'error' && text !== '');
    },
  };

  /** The line numbers, one per line of the text. */
  const drawGutter = () => {
    const n = input.value.length === 0 ? 1 : input.value.split('\n').length;
    const text = Array.from({ length: n }, (_, i) => String(i + 1)).join('\n');
    if (gutter.textContent !== text) gutter.textContent = text;
  };
  drawGutter();

  input.addEventListener('input', () => {
    drawGutter();
    drawFormat();
    box.onChange?.();
  });
  input.addEventListener('scroll', () => {
    gutter.scrollTop = input.scrollTop;
  });

  // Tab indents with two spaces; Ctrl/Cmd+Enter applies the code.
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      input.setRangeText('  ', input.selectionStart, input.selectionEnd, 'end');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      box.onApply?.();
    }
  });

  // A file read into the box goes out as an input event, exactly as a
  // hand-typed change would.
  load.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const picked = file.files?.[0];
    if (!picked) return;
    try {
      input.value = await picked.text();
      drawGutter();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      box.setStatus(`loaded ${picked.name}`);
    } catch {
      box.setStatus(`could not read ${picked.name}`, 'error');
    }
    file.value = '';
  });

  // The formatter: Prettier reads the code, reshapes it, nothing else.
  // One press at a time — the button waits while the last one works.
  let formatting = false;
  format?.addEventListener('click', async () => {
    if (formatting || !options.kind) return;
    formatting = true;
    format.disabled = true;
    const before = input.value;
    box.setStatus('formatting…');
    const after =
      options.kind === 'glsl' ? await formatShadersSafe(before) : await formatCode(options.kind, before);
    formatting = false;
    format.disabled = false;
    if (after === before) {
      box.setStatus(after === '' ? '' : 'already in form');
      return;
    }
    // The caret keeps its place in the text by what surrounds it.
    const pos = Math.min(input.selectionStart ?? before.length, before.length);
    const left = before.slice(0, pos);
    const anchor = Math.min(left.length, left.replace(/\s+$/, '').length);
    const sharedEnd = [...after].findIndex((_, i) => after.slice(0, i + 1) !== left.slice(0, i + 1));
    const caret = sharedEnd === -1 ? Math.min(anchor, after.length) : Math.min(anchor, sharedEnd);
    input.value = after;
    drawGutter();
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    box.setStatus('');
  });

  /** Shaders may hold several: the "---" split of the box is kept. */
  const formatShadersSafe = async (code: string): Promise<string> => {
    const parts = code.split(/^---[ \t]*$/m);
    if (parts.length === 1) return formatCode('glsl', code);
    const done = await Promise.all(parts.map((part) => formatCode('glsl', part)));
    return done.join('---\n');
  };

  /** The format button only asks when there is code to prettify. */
  const drawFormat = () => {
    if (format) format.hidden = input.value.trim() === '';
  };

  return box;
}
