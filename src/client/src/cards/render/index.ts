import type { LayoutCard } from '../../grid/layouts';
import { sanitizeHtml } from '../sanitize';

// Card templates, one per card kind. A template returns the HTML that goes
// inside the card element and the CSS classes for that element.
//
// Every value from the card's data is inserted as escaped text, so data can
// never turn into markup. HTML written by the user is the exception: it goes
// through the allowlist in sanitize.ts when it is saved and again before it
// is rendered (see cardMarkup).

export type CardData = Record<string, string>;

export interface CardTemplate {
  html: string;
  /** Classes for the card element besides the base class. */
  className: string;
}

/** Themes a card can ask for with data.theme; see cards.css. */
const THEMES = ['sunny', 'rainy', 'night', 'snowy'];

/** Escape text for an HTML text node or attribute value. */
function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Escape text, then keep its line breaks. */
function lines(text: string): string {
  return esc(text).replace(/\n/g, '<br>');
}

function news(d: CardData): CardTemplate {
  return {
    className: 'card--news',
    html:
      `<div class="card__meta"><span class="card__source">${esc(d.source ?? 'Bingyan')}</span>` +
      (d.time ? `<time>${esc(d.time)}</time>` : '') +
      `</div>` +
      `<h3 class="card__title">${esc(d.title ?? '')}</h3>` +
      (d.body ? `<p class="card__body">${esc(d.body)}</p>` : ''),
  };
}

function event(d: CardData): CardTemplate {
  return {
    className: 'card--event',
    html:
      `<div class="card__meta">${d.time ? `<time>${esc(d.time)}</time>` : ''}</div>` +
      `<h3 class="card__title">${esc(d.title ?? '')}</h3>` +
      (d.body ? `<p class="card__body">${esc(d.body)}</p>` : '') +
      (d.place ? `<div class="card__place">${esc(d.place)}</div>` : ''),
  };
}

function comment(d: CardData): CardTemplate {
  return {
    className: 'card--comment',
    html:
      `<div class="card__meta"><span class="card__source">${esc(d.author ?? 'someone')}</span>` +
      (d.expires ? `<span class="card__expires">${esc(d.expires)}</span>` : '') +
      `</div>` +
      `<p class="card__body card__body--primary">${lines(d.body ?? '')}</p>`,
  };
}

function note(d: CardData): CardTemplate {
  return {
    className: 'card--note',
    html:
      (d.title ? `<h3 class="card__title">${esc(d.title)}</h3>` : '') +
      `<p class="card__body card__body--primary">${lines(d.body ?? '')}</p>`,
  };
}

function photo(d: CardData): CardTemplate {
  // Card images come from the app's own image route; anything else is not shown.
  const src = d.src && d.src.startsWith('/images/') ? esc(d.src) : '';
  return {
    className: 'card--photo',
    html:
      `<div class="card__image">${src ? `<img src="${src}" alt="">` : ''}</div>` +
      (d.caption ? `<div class="card__caption">${esc(d.caption)}</div>` : ''),
  };
}

function widgetFrame(d: CardData): CardTemplate {
  const items = (d.lines ?? '')
    .split('\n')
    .filter(Boolean)
    .map((line) => `<li>${esc(line)}</li>`)
    .join('');
  // A widget asks for a look with data.look; anything else is the plain
  // frame of a title, one value and a list.
  const look = d.look ?? '';
  if (look === 'countdown') {
    // data.value is days left; the ring fills as the date comes closer
    // (data.total is the days there were at the start).
    const left = Math.max(0, Number(d.value) || 0);
    const total = Math.max(1, Number(d.total) || 30);
    const share = Math.min(1, left / total);
    return {
      className: 'card--widget card--countdown',
      html:
        (d.title ? `<div class="card__meta">${esc(d.title)}</div>` : '') +
        `<div class="card__ring" style="--share:${share.toFixed(3)}"><span>${left}</span></div>` +
        `<div class="card__caption">${esc(d.unit ?? 'days left')}</div>`,
    };
  }
  if (look === 'progress') {
    // data.lines is one "label: done/of-total" a line.
    const bars = (d.lines ?? '')
      .split('\n')
      .map((line) => {
        const [label, rest] = line.split(':');
        const [done, total] = (rest ?? '').split('/');
        const a = Number(done) || 0;
        const b = Math.max(1, Number(total) || 1);
        return `<div class="card__bar"><span>${esc(label ?? '')}</span>` +
          `<i style="--share:${Math.min(1, a / b).toFixed(3)}"></i><b>${a} of ${b}</b></div>`;
      })
      .join('');
    return {
      className: 'card--widget card--progress',
      html: (d.title ? `<div class="card__meta">${esc(d.title)}</div>` : '') + bars,
    };
  }
  if (look === 'clock') {
    return {
      className: 'card--widget card--clock',
      html:
        `<div class="card__clock"><span class="card__clock-time"></span>` +
        `<span class="card__clock-date"></span></div>`,
    };
  }
  if (look === 'classes') {
    // data.lines is one "time|name|room" a line; data.now is the one in progress.
    const rows = (d.lines ?? '')
      .split('\n')
      .map((line) => {
        const [time, name, room] = line.split('|');
        const live = time === d.now;
        return `<div class="card__class${live ? ' is-live' : ''}"><time>${esc(time ?? '')}</time>` +
          `<span>${esc(name ?? '')}</span><em>${esc(room ?? '')}</em></div>`;
      })
      .join('');
    return {
      className: 'card--widget card--classes',
      html:
        (d.title ? `<div class="card__meta">${esc(d.title)}</div>` : '') +
        `<div class="card__classes">${rows}</div>`,
    };
  }
  return {
    className: 'card--widget',
    html:
      (d.title ? `<div class="card__meta">${esc(d.title)}</div>` : '') +
      (d.value ? `<div class="card__value">${esc(d.value)}</div>` : '') +
      (items ? `<ul class="card__list">${items}</ul>` : ''),
  };
}

const TEMPLATES: Record<LayoutCard['kind'], (d: CardData) => CardTemplate> = {
  news, event, comment, note, photo, widget: widgetFrame,
};

/**
 * The HTML inside a card element. A card of the user's own shows the
 * HTML they wrote. Any other card shows the template of its kind. When
 * the caller passes a scope id, `<style>` blocks the card carries are
 * kept, with their selectors rewritten to that id (sanitize.ts).
 */
export function cardMarkup(card: LayoutCard, scope?: string): string {
  if (card.html || card.css) {
    // The CSS rides beside the HTML as a style block, scoped to this
    // one card when a scope id is given.
    const body = card.html ?? '';
    const wrap = scope && card.css ? `\n<style>${card.css}</style>` : '';
    return scope ? sanitizeHtml(body + wrap, scope) : sanitizeHtml(body + wrap);
  }
  // A card without data, such as one saved before cards had content, is titled by its label.
  return TEMPLATES[card.kind]({ title: card.label, ...card.data }).html;
}

/** What a clock card shows at `now`: the time and the date. */
export function clockFace(now = new Date()): { time: string; date: string } {
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    date: now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
  };
}

/** The classes of a card element: the base class, its kind, and its theme if it asks for one.
 *  A card of the user's own, with HTML, is marked
 *  card--custom, which adds no look — it is only the hook cards.css uses
 *  to strip the app's surface and padding, so the code alone decides
 *  what the card looks like. */
export function cardClassName(card: LayoutCard): string {
  const theme = card.data?.theme;
  const own = Boolean(card.html);
  return [
    'card',
    own ? 'card--custom' : TEMPLATES[card.kind](card.data ?? {}).className,
    theme && THEMES.includes(theme) ? `theme--${theme}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
