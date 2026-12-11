import DOMPurify from 'dompurify';

// Allowlist for HTML that users write for their own wall (PLAN.md 6.6).
// Scripts, event handlers, iframes and forms are removed. So are external
// images, every link except mail links, and CSS that could load content or
// take the card out of its place.
//
// The server will apply the same rules when it stores cards. Until it
// exists this is the only check, so both saving and rendering go through
// sanitizeHtml.

const TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'strong', 'em', 'ul', 'ol', 'li', 'img', 'div', 'a'];
const ATTRIBUTES = ['class', 'style', 'src', 'alt', 'href', 'title'];

/** Addresses that are kept: the app's own image route. Links are limited to mail links below. */
const URLS = /^(?:mailto:|\/images\/)/i;
const MAILTO = /^mailto:/i;

/** Users name their own classes with this prefix; the app's classes stay out of reach. The clock classes are the exception: the wall fills a card that carries them (see tickClock in wall.ts). */
const CLASS_NAME = /^(?:cw-[a-z0-9-]*|card__clock(?:-time|-date)?)$/i;

const SIDES = ['top', 'right', 'bottom', 'left'];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];

/**
 * CSS properties a user may set, named as the browser reports them. A
 * shorthand (`border`, `font`, `gap`, `overflow`, `white-space`, ...) is
 * reported as its parts, never by its own name, so the parts are listed
 * here. A part that is not listed stays at its default, which is where
 * a shorthand leaves it anyway.
 */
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

/** CSS values that load or run something are dropped. */
const UNSAFE_CSS = /url\s*\(|expression\s*\(|javascript:|@import|\\/i;

/**
 * Values that only reset a property. For every part of a shorthand that
 * the user left out, the browser writes `initial`: `background: url(...)`
 * leaves `background-color: initial`. Such a part says nothing the user
 * wrote, so it is left out. A part the user named is kept, because then
 * the reset is the user's choice, as in `color: inherit` on a link.
 */
const DEFAULT_CSS = /^(?:initial|inherit|unset|revert|revert-layer)$/i;

/** The property names as the user wrote them, read from the style text. */
function writtenProperties(text: string): Set<string> {
  const names = new Set<string>();
  for (const declaration of text.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon > 0) names.add(declaration.slice(0, colon).trim().toLowerCase());
  }
  return names;
}

/** Reduce HTML written by a user to what the allowlist permits. */
export function sanitizeHtml(html: string): string {
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ATTRIBUTES,
    ALLOWED_URI_REGEXP: URLS,
  });

  // DOMPurify does not look inside style and class values; those get the
  // allowlist here.
  const doc = new DOMParser().parseFromString(clean, 'text/html');
  for (const el of doc.body.querySelectorAll<HTMLElement>('*')) {
    // Only mail links stay links. Any other link could take the app's page away.
    if (el.tagName === 'A' && !MAILTO.test(el.getAttribute('href') ?? '')) el.removeAttribute('href');
    // An image whose address was not allowed would show as a broken image.
    if (el.tagName === 'IMG' && !el.getAttribute('src')) el.remove();

    const classes = (el.getAttribute('class') ?? '')
      .split(/\s+/)
      .filter((name) => CLASS_NAME.test(name));
    if (classes.length > 0) el.setAttribute('class', classes.join(' '));
    else el.removeAttribute('class');

    const kept: string[] = [];
    const written = writtenProperties(el.getAttribute('style') ?? '');
    const { style } = el;
    for (let i = 0; i < style.length; i++) {
      const property = style[i];
      const value = style.getPropertyValue(property);
      if (!CSS_PROPERTIES.has(property) || UNSAFE_CSS.test(value)) continue;
      if (DEFAULT_CSS.test(value) && !written.has(property)) continue;
      kept.push(`${property}: ${value}`);
    }
    if (kept.length > 0) el.setAttribute('style', kept.join('; '));
    else el.removeAttribute('style');
  }
  return doc.body.innerHTML;
}
