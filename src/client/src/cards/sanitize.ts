import DOMPurify from 'dompurify';

// Allowlist for HTML that users write for their own wall (PLAN.md 6.6).
// Scripts, event handlers, iframes and forms are removed. So are external
// images, every link except mail links, and CSS that could load content or
// take the card out of its place.
//
// A <style> block is allowed for a card that carries a scope id: its CSS
// is filtered and every selector is rewritten to start with that id, so
// the rules can only ever match inside that one card (sanitizeStyle).
// Without a scope id, style blocks are dropped, as they always were.
//
// The server will apply the same rules when it stores cards — and it has
// no scope to offer, so what it stores never carries CSS of its own. Client
// side this is the only check, so both saving and rendering go through
// sanitizeHtml.

const TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'strong', 'em', 'ul', 'ol', 'li', 'img', 'div', 'a'];
const ATTRIBUTES = ['class', 'style', 'src', 'alt', 'href', 'title'];

/** Addresses that are kept: the app's own image route, mail links, and web links (an <a> to one is made a new-tab link below, so following it cannot take the app's page away). */
const URLS = /^(?:mailto:|https?:|\/images\/)/i;
const MAILTO = /^mailto:/i;
const WEB = /^https?:/i;

/** Users name their own classes with this prefix; the app's classes stay out of reach. Names may carry the same letters, digits, dashes and underscores the CSS side accepts (sanitizeStyle keeps `cw-[\w-]*` selectors), so the markup and its styles can agree. The clock classes are the exception: the wall fills a card that carries them (see tickClock in wall.ts). */
const CLASS_NAME = /^(?:cw-[\w-]*|card__clock(?:-time|-date)?)$/i;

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
  // The rest are for <style> blocks only (style attributes stay small):
  // shadows, gradients and filters for depth, and the motion pair that
  // needs @keyframes.
  'background-image', 'box-shadow', 'text-shadow', 'transform', 'transform-origin', 'filter',
  'transition-property', 'transition-duration', 'transition-timing-function', 'transition-delay',
  'animation-name', 'animation-duration', 'animation-timing-function', 'animation-delay',
  'animation-iteration-count', 'animation-direction', 'animation-fill-mode', 'animation-play-state',
]);

/** CSS values that load or run something are dropped. */
const UNSAFE_CSS = /url\s*\(|expression\s*\(|javascript:|@import|\\/i;

/**
 * Properties and values that only make sense for a <style> block are
 * held out of style attributes: a card element's own inline style is the
 * app's to write, and an animated one would repaint every card. Gradients
 * (background-image), the motion pair and filters are style-block-only.
 */
const ATTRIBUTE_ONLY = new Set([
  'background-image', 'box-shadow', 'text-shadow', 'transform', 'transform-origin', 'filter',
  'transition-property', 'transition-duration', 'transition-timing-function', 'transition-delay',
  'animation-name', 'animation-duration', 'animation-timing-function', 'animation-delay',
  'animation-iteration-count', 'animation-direction', 'animation-fill-mode', 'animation-play-state',
]);

/**
 * A keyframes/a selector name a user may write. The scope rewrite
 * prefixes chosen names with the card's scope, so the written form may
 * not hold a character that could break out of it.
 */
const KEYFRAMES_NAME = /^cw-[a-z0-9-]+$/i;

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

/**
 * Reduce CSS written in a <style> block to what the allowlist permits,
 * with every rule scoped to one card: each selector is prefixed with
 * `#`+scope, and keyframes names with `scope+'--'`, so the rules can
 * never match outside the card (an id selector only matches below that
 * element). The parse is a `DOMParser` document's stylesheet from the
 * same text, so escapes, comments and strings are read as the browser
 * reads them — no regex over raw text.
 *
 * Selectors may name only `cw-` classes, element names, and the scope
 * id itself; anything else (`#dock`, `.card__title`, `body`, `*`) drops
 * the rule. Only style-block-only properties (ATTRIBUTE_ONLY) plus the
 * base ones are kept in declarations. Returns '' when nothing is left.
 */
export function sanitizeStyle(css: string, scope: string): string {
  // The scope rides into selectors as an id: it has to look like one,
  // and only ids the app itself mints (word characters, dashes) pass.
  // Anything odd from stored data means no styles, as before.
  if (!/^[A-Za-z][\w-]*$/.test(scope)) return '';
  const doc = new DOMParser().parseFromString(`<style>${css}</style>`, 'text/html');
  const sheet = doc.head.querySelector('style')?.sheet as CSSStyleSheet | null;
  if (!sheet) return '';
  const out: string[] = [];
  /**
   * A selector is kept when every word it names is one a card may name:
   * an element of the allowlist, a `cw-` class, a `card__clock` hook
   * class (the wall fills such a card; the same exception the class
   * attribute makes), or a pseudo-class over those. The universal
   * selector, attribute selectors and strings stay out, as do the
   * pseudo-functions (`:not(`, `:is(`, …) that could carry a selector
   * past this word check, and pseudo-elements. The scope id itself is
   * added by the prefixing, so naming it is refused.
   */
  const keepSelector = (sel: string): boolean => {
    if (sel.includes('*') || sel.includes('[') || sel.includes('"') || sel.includes("'")) return false;
    if (/:not\(|:is\(|:where\(|:has\(|::/i.test(sel)) return false;
    const tags = new Set(TAGS);
    return [...sel.matchAll(/[A-Za-z_][\w-]*/g)].every(([word]) => {
      if (word === scope) return false;
      if (tags.has(word.toLowerCase())) return true;
      return /^cw-[\w-]*$/i.test(word) || /^card__clock(?:-time|-date)?$/i.test(word);
    });
  };
  const keepDecl = (decl: CSSStyleDeclaration, name: string): string | null => {
    const value = decl.getPropertyValue(name);
    if (!CSS_PROPERTIES.has(name)) return null;
    if (UNSAFE_CSS.test(value)) return null;
    if (DEFAULT_CSS.test(value) && !writtenProperties(decl.cssText).has(name)) return null;
    return `${name}: ${value}`;
  };
  const renamed = new Map<string, string>();
  const walk = (rules: CSSRuleList) => {
    for (const rule of [...rules]) {
      if (rule instanceof CSSStyleRule) {
        const parts = (rule.selectorText ?? '').split(',').filter(keepSelector);
        if (parts.length === 0) continue;
        const decls: string[] = [];
        for (let i = 0; i < rule.style.length; i++) {
          const kept = keepDecl(rule.style, rule.style[i]);
          if (kept) decls.push(kept);
        }
        if (decls.length === 0) continue;
        out.push(`${parts.map((p) => `#${scope} ${p.trim()}`).join(', ')} { ${decls.join('; ')}; }`);
      } else if (rule instanceof CSSKeyframesRule) {
        if (!KEYFRAMES_NAME.test(rule.name)) continue;
        const frames: string[] = [];
        for (const frame of [...rule.cssRules]) {
          const fr = frame as CSSKeyframeRule;
          const decls: string[] = [];
          for (let i = 0; i < fr.style.length; i++) {
            const kept = keepDecl(fr.style, fr.style[i]);
            if (kept) decls.push(kept);
          }
          if (decls.length > 0) frames.push(`${fr.keyText} { ${decls.join('; ')}; }`);
        }
        if (frames.length === 0) continue;
        // The name is ours now; animation-name values referencing it are rewritten after the walk.
        renamed.set(rule.name, `${scope}--${rule.name}`);
        out.push(`@keyframes ${scope}--${rule.name} { ${frames.join(' ')} }`);
      } else if (rule instanceof CSSMediaRule) {
        // A screen-only media test is kept, with its rules walked through.
        // Others (`print`, `speech`) are dropped with their contents.
        if (!/^\s*@media\s+screen\b/i.test(rule.conditionText ?? '')) continue;
        const before = out.length;
        walk(rule.cssRules);
        if (out.length > before) {
          out.splice(before, 0, `@media screen {`);
          out.push(`}`);
        }
      }
    }
  };
  walk(sheet.cssRules);
  let text = out.join('\n');
  // Any animation-name that survived but names a renamed keyframes
  // follows the rename; other names did not survive, so they are left
  // (the animation falls back to none).
  for (const [from, to] of renamed) {
    text = text.replaceAll(`animation-name: ${from}`, `animation-name: ${to}`);
  }
  return text;
}

/**
 * Reduce HTML written by a user to what the allowlist permits. Style
 * blocks pass through sanitizeStyle when a scope is given: the block's
 * CSS is filtered and prefixed so it can only match inside the card.
 */
export function sanitizeHtml(html: string, scope?: string): string {
  // Style blocks are pulled out before DOMPurify, which would drop them.
  const styles: string[] = [];
  const holder = document.createElement('div');
  holder.innerHTML = html;
  for (const tag of [...holder.querySelectorAll('style')]) {
    styles.push(tag.textContent ?? '');
    tag.remove();
  }
  const body = holder.innerHTML;

  const clean = DOMPurify.sanitize(body, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ATTRIBUTES,
    ALLOWED_URI_REGEXP: URLS,
  });

  // DOMPurify does not look inside style and class values; those get the
  // allowlist here.
  const doc = new DOMParser().parseFromString(clean, 'text/html');
  for (const el of doc.body.querySelectorAll<HTMLElement>('*')) {
    // Mail links stay as they are, so the reader's mail app opens. A web
    // link is kept but aimed at a new tab, so following it cannot take
    // the app's page away, and without a referrer or opener access:
    // target and rel are not in ATTRIBUTES, so DOMPurify has dropped
    // them and they are written back here. Images stay on the app's own
    // route: the widened URI check also let a web source through here,
    // and that attribute is taken back out (the image then has no
    // source and drops below).
    if (el.tagName === 'A') {
      const href = el.getAttribute('href') ?? '';
      if (!MAILTO.test(href) && !WEB.test(href)) el.removeAttribute('href');
      else if (WEB.test(href)) {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      }
    }
    if (el.tagName === 'IMG' && !/^\/images\//i.test(el.getAttribute('src') ?? '')) el.removeAttribute('src');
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
      if (!CSS_PROPERTIES.has(property) || ATTRIBUTE_ONLY.has(property) || UNSAFE_CSS.test(value)) continue;
      if (DEFAULT_CSS.test(value) && !written.has(property)) continue;
      kept.push(`${property}: ${value}`);
    }
    if (kept.length > 0) el.setAttribute('style', kept.join('; '));
    else el.removeAttribute('style');
  }
  // The style blocks, scoped, ride at the top of the card's markup.
  const css = scope ? styles.map((s) => sanitizeStyle(s, scope)).filter(Boolean).join('\n') : '';
  const styled = css ? `<style>${css}</style>` : '';
  return styled + doc.body.innerHTML;
}
