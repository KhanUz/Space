// Server-side sanitizer for HTML users write for their own wall
// (PLAN.md 6.6). The client's sanitize.ts is cosmetic — this is the check
// that protects other viewers. Same policy: fixed tags, restricted
// classes, CSS property allowlist, image sources only from /images/.

import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';

const TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'strong', 'em', 'ul', 'ol', 'li', 'img', 'div', 'a'];
const ATTRIBUTES = ['class', 'style', 'src', 'alt', 'href', 'title'];
const URLS = /^(?:mailto:|https?:|\/images\/)/i;
const MAILTO = /^mailto:/i;
const WEB = /^https?:/i;
const CLASS_NAME = /^(?:cw-[\w-]*|card__clock(?:-time|-date)?)$/i;

const SIDES = ['top', 'right', 'bottom', 'left'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];

const CSS_PROPERTIES = new Set([
  'color', 'background-color', 'opacity',
  'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch', 'line-height',
  'font-variant-caps', 'font-variant-ligatures', 'font-variant-numeric', 'font-variant-east-asian',
  'letter-spacing', 'text-align', 'white-space-collapse', 'text-wrap-mode',
  'text-decoration-line', 'text-decoration-style', 'text-decoration-color', 'text-decoration-thickness',
  ...SIDES.map((side) => `margin-${side}`),
  ...SIDES.map((side) => `padding-${side}`),
  ...SIDES.map((side) => `border-${side}-width`),
  ...SIDES.map((side) => `border-${side}-style`),
  ...SIDES.map((side) => `border-${side}-color`),
  ...CORNERS.map((corner) => `border-${corner}-radius`),
  'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'display', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis',
  'align-items', 'justify-content', 'row-gap', 'column-gap', 'overflow-x', 'overflow-y',
  // Style-block-only in the client's allowlist too: the server filters
  // what a card's CSS block may hold, never a style attribute.
  'background-image', 'box-shadow', 'text-shadow', 'transform', 'transform-origin', 'filter',
  'transition-property', 'transition-duration', 'transition-timing-function', 'transition-delay',
  'animation-name', 'animation-duration', 'animation-timing-function', 'animation-delay',
  'animation-iteration-count', 'animation-direction', 'animation-fill-mode', 'animation-play-state',
]);

const UNSAFE_CSS = /url\s*\(|expression\s*\(|javascript:|@import|\\/i;
const DEFAULT_CSS = /^(?:initial|inherit|unset|revert|revert-layer)$/i;

function writtenProperties(text: string): Set<string> {
  const names = new Set<string>();
  for (const declaration of text.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon > 0) names.add(declaration.slice(0, colon).trim().toLowerCase());
  }
  return names;
}

// One jsdom window for the process; DOMPurify binds to it.
const window = new JSDOM('').window;
const DOMPurify = createDOMPurify(window as never);

/** Reduce HTML written by a user to what the allowlist permits. */
export function sanitizeHtml(html: string): string {
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ATTRIBUTES,
    ALLOWED_URI_REGEXP: URLS,
  });

  // DOMPurify does not look inside style and class values; those get the
  // allowlist here.
  const doc = new JSDOM(clean).window.document;
  for (const el of doc.body.querySelectorAll('*')) {
    // Mail links stay as they are, so the reader's mail app opens. A web
    // link is kept but aimed at a new tab, so following it cannot take
    // the app's page away, and without a referrer or opener access:
    // target and rel are not in ATTRIBUTES, so DOMPurify has dropped
    // them and they are written back here.
    if (el.tagName === 'A') {
      const href = el.getAttribute('href') ?? '';
      if (!MAILTO.test(href) && !WEB.test(href)) el.removeAttribute('href');
      else if (WEB.test(href)) {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      }
    }
    // The widened URI check also let a web image source through:
    // images stay on the app's own route, so the attribute is taken
    // back out (the image then has no source and drops below).
    if (el.tagName === 'IMG' && !/^\/images\//i.test(el.getAttribute('src') ?? '')) el.removeAttribute('src');
    if (el.tagName === 'IMG' && !el.getAttribute('src')) el.remove();

    const classes = (el.getAttribute('class') ?? '')
      .split(/\s+/)
      .filter((name) => CLASS_NAME.test(name));
    if (classes.length > 0) el.setAttribute('class', classes.join(' '));
    else el.removeAttribute('class');

    const kept: string[] = [];
    const written = writtenProperties(el.getAttribute('style') ?? '');
    const inline = (el as unknown as { style: CSSStyleDeclaration }).style;
    for (let i = 0; i < inline.length; i++) {
      const property = inline[i];
      const value = inline.getPropertyValue(property);
      if (!CSS_PROPERTIES.has(property) || UNSAFE_CSS.test(value)) continue;
      if (DEFAULT_CSS.test(value) && !written.has(property)) continue;
      kept.push(`${property}: ${value}`);
    }
    if (kept.length > 0) el.setAttribute('style', kept.join('; '));
    else el.removeAttribute('style');
  }
  return doc.body.innerHTML;
}

/** Keyframes names a user may write; the scope rewrite prefixes them. */
const KEYFRAMES_NAME = /^cw-[a-z0-9-]+$/i;

/** Declaring one CSS declaration kept, or null when the allowlist drops it. */
type Block = { cssText: string; length: number; [index: number]: string; getPropertyValue(name: string): string };

function keepDeclaration(block: Block, name: string): string | null {
  const value = block.getPropertyValue(name);
  if (!CSS_PROPERTIES.has(name)) return null;
  if (UNSAFE_CSS.test(value)) return null;
  if (DEFAULT_CSS.test(value) && !writtenProperties(block.cssText).has(name)) return null;
  return `${name}: ${value}`;
}

function declarationsOf(block: Block): string[] {
  const kept: string[] = [];
  for (let i = 0; i < block.length; i++) {
    const line = keepDeclaration(block, block[i]);
    if (line) kept.push(line);
  }
  return kept;
}

/**
 * Reduce CSS written for a card's <style> block to what the allowlist
 * permits, kept in the written form a user typed: unprefixed selectors,
 * keyframes names as written. The client scopes it at render time —
 * its sanitizeStyle prefixes every selector with the card's scope id,
 * so a stored rule can never match outside that card, and a render
 * without a scope drops style blocks entirely. This server pass is the
 * filter that decides what may sit in storage at all: the parse is
 * jsdom's stylesheet from the same text — the parse the client does
 * with DOMParser — so escapes, comments and strings are read as a
 * browser reads them, never regex over raw text.
 *
 * Selectors may name only `cw-` classes, element names of the tag
 * allowlist and the `card__clock` hook class; the universal selector,
 * attribute selectors, strings, pseudo-functions and pseudo-elements
 * drop the rule they sit in. A keyframes name must be a `cw-` name,
 * and `@media` is kept only when it tests `screen`. Returns '' when
 * nothing is left.
 */
export function sanitizeStyle(css: string): string {
  const doc = new JSDOM(`<style>${css}</style>`).window.document;
  const sheet = doc.querySelector('style')?.sheet;
  if (!sheet) return '';
  const out: string[] = [];

  const keepSelector = (sel: string): boolean => {
    if (sel.includes('*') || sel.includes('[') || sel.includes('"') || sel.includes("'")) return false;
    if (/:not\(|:is\(|:where\(|:has\(|::/i.test(sel)) return false;
    const tags = new Set(TAGS);
    return [...sel.matchAll(/[A-Za-z_][\w-]*/g)].every(([word]) => {
      if (tags.has(word.toLowerCase())) return true;
      return CLASS_NAME.test(word);
    });
  };

  // The rule types jsdom reports; read by name, since the classes are
  // all `CSSStyleRule`-shaped but the module does not export them.
  const walk = (rules: readonly unknown[]) => {
    for (const rule of rules) {
      const style = rule as { selectorText?: string; style?: Block };
      const keyframes = rule as { name?: string; cssRules?: readonly unknown[] } & Record<string, unknown>;
      const media = rule as { conditionText?: string };
      if (style.style && style.selectorText !== undefined) {
        const parts = style.selectorText.split(',').filter(keepSelector);
        if (parts.length === 0) continue;
        const decls = declarationsOf(style.style);
        if (decls.length === 0) continue;
        out.push(`${parts.map((p) => p.trim()).join(', ')} { ${decls.join('; ')}; }`);
      } else if (typeof keyframes.name === 'string' && Array.isArray(keyframes.cssRules)) {
        if (!KEYFRAMES_NAME.test(keyframes.name)) continue;
        const frames: string[] = [];
        for (const frame of keyframes.cssRules) {
          const fr = frame as { keyText?: string; style: Block };
          if (!fr.style || fr.keyText === undefined) continue;
          const decls = declarationsOf(fr.style);
          if (decls.length > 0) frames.push(`${fr.keyText} { ${decls.join('; ')}; }`);
        }
        if (frames.length === 0) continue;
        out.push(`@keyframes ${keyframes.name} { ${frames.join(' ')} }`);
      } else if (media.conditionText !== undefined) {
        // A screen-only media test is kept, with its rules walked through.
        // Others (`print`, `speech`) are dropped with their contents.
        if (!/^\s*@media\s+screen\b/i.test(media.conditionText)) continue;
        const before = out.length;
        walk((rule as { cssRules: readonly unknown[] }).cssRules);
        if (out.length > before) {
          out.splice(before, 0, `@media screen {`);
          out.push(`}`);
        }
      }
    }
  };
  walk([...sheet.cssRules]);
  // animation-name values are kept as written: at render the client
  // rewrites them to the scoped keyframes name its own pass generates.
  return out.join('\n');
}
