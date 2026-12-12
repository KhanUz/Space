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
const CLASS_NAME = /^cw-[a-z0-9-]*$/i;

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
