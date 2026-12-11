import { sanitizeHtml } from './sanitize';

// Templates for cards: starters a card is made from, written in HTML,
// as any card of the user's own is (sanitize.ts limits it when it is
// saved).
//
// Some come with the app; the rest are the user's, entered and saved in
// the code panel (codepanel.ts) and kept in this browser. A card made
// from a template gets its own copy of the code, which it can then
// change alone: a template is a starting point, not a look the card
// keeps following.

export interface CardTemplate {
  id: string;
  /** The name, shown on the template's chip and given to a card made from it. */
  name: string;
  /** The HTML of the card. */
  code: string;
  /** CSS the card is dressed with, scoped to it when it is rendered. */
  css?: string;
  /** True for the ones that come with the app. They cannot be changed or removed; saving one makes a copy. */
  builtin?: boolean;
}

/* The corners of a rounded box, as the sanitizer lists them. */
const ROUND = 'border-top-left-radius: 8px; border-top-right-radius: 8px;'
  + ' border-bottom-right-radius: 8px; border-bottom-left-radius: 8px;';

/** The templates that come with the app, in the order they are listed. The clock's classes are the wall's hook: tickClock (wall.ts) fills them every minute. */
export const BUILTIN_TEMPLATES: CardTemplate[] = [
  {
    id: 'b-note', name: 'note', builtin: true,
    code:
      '<div style="height: 100%; padding: 8px 10px; background-color: #2b2616;'
      + ' border-left: 3px solid #d29922;">\n'
      + '  <h3 style="margin: 0; font-size: 13px; line-height: 1.3; color: #e6edf3;">Note</h3>\n'
      + '  <p style="margin: 4px 0 0 0; font-size: 12px; line-height: 1.45; color: #c9d1d9;">Write here</p>\n'
      + '</div>',
  },
  {
    id: 'b-news', name: 'news', builtin: true,
    code:
      '<div style="height: 100%; padding: 8px 10px; border-left: 3px solid #58a6ff;">\n'
      + '  <div style="display: flex; justify-content: space-between; font-size: 10px; color: #8b949e;">\n'
      + '    <strong style="color: #58a6ff;">Bingyan</strong><span>2h</span>\n'
      + '  </div>\n'
      + '  <h3 style="margin: 2px 0 0 0; font-size: 13px; line-height: 1.3; color: #e6edf3;">What happened</h3>\n'
      + '  <p style="margin: 4px 0 0 0; font-size: 11px; line-height: 1.45; color: #8b949e;">'
      + 'The story goes here.</p>\n'
      + '</div>',
  },
  {
    id: 'b-event', name: 'event', builtin: true,
    code:
      '<div style="height: 100%; display: flex; flex-direction: column; padding: 8px 10px;'
      + ' border-left: 3px solid #bc8cff;">\n'
      + '  <span style="font-size: 10px; color: #8b949e;">Fri 19:00</span>\n'
      + '  <h3 style="margin: 2px 0 0 0; font-size: 13px; line-height: 1.3; color: #e6edf3;">Event</h3>\n'
      + '  <div style="margin-top: auto; display: flex; align-items: center; gap: 4px;'
      + ' font-size: 10px; color: #8b949e;">Main hall</div>\n'
      + '</div>',
  },
  {
    id: 'b-number', name: 'number widget', builtin: true,
    code:
      '<div style="height: 100%; display: flex; flex-direction: column; justify-content: center;'
      + ' padding: 8px 10px; border-left: 3px solid #3fb950;">\n'
      + '  <span style="font-size: 10px; color: #8b949e;">Widget</span>\n'
      + '  <strong style="font-size: 26px; line-height: 1.1; color: #e6edf3;">0</strong>\n'
      + '  <ul style="margin: 4px 0 0 0; padding-left: 16px; font-size: 11px; line-height: 1.5; color: #8b949e;">\n'
      + '    <li>one</li>\n    <li>two</li>\n  </ul>\n'
      + '</div>',
  },
  {
    id: 'b-clock', name: 'clock', builtin: true,
    code:
      '<div style="height: 100%; display: flex; align-items: center; justify-content: center;'
      + ' border-left: 3px solid #3fb950;">\n'
      + '  <div class="card__clock" style="display: flex; flex-direction: column; align-items: center;'
      + ' line-height: 1.15;">\n'
      + '    <span class="card__clock-time" style="font-size: 30px; font-weight: 700;'
      + ' color: #e6edf3;">--:--</span>\n'
      + '    <span class="card__clock-date" style="font-size: 10px; color: #8b949e;"></span>\n'
      + '  </div>\n'
      + '</div>',
  },
  {
    id: 'b-big-number', name: 'big number', builtin: true,
    code:
      '<div style="height: 100%; display: flex; flex-direction: column; justify-content: center;'
      + ' padding-left: 16px; background-color: #0d1b2a;">\n'
      + '  <strong style="font-size: 36px; line-height: 1; color: #58a6ff;">42</strong>\n'
      + '  <span style="margin-top: 5px; font-size: 12px; color: #c9d1d9;">days to go</span>\n'
      + '</div>',
  },
  {
    id: 'b-quote', name: 'quote', builtin: true,
    code:
      '<div style="height: 100%; display: flex; flex-direction: column; justify-content: center; padding: 10px 14px;">\n'
      + '  <p style="margin: 0; font-size: 14px; line-height: 1.45; color: #e6edf3;">'
      + '<em>Write the quote here. It is the card.</em></p>\n'
      + '  <p style="margin: 6px 0 0 0; font-size: 11px; color: #8b949e;">who said it</p>\n'
      + '</div>',
  },
  {
    id: 'b-checklist', name: 'checklist', builtin: true,
    code:
      '<div style="height: 100%; padding: 8px 12px; background-color: #161b22;">\n'
      + '  <h3 style="margin: 0; font-size: 11px; letter-spacing: 0.06em; color: #58a6ff;">To do today</h3>\n'
      + '  <ul style="margin: 4px 0 0 0; padding-left: 16px; font-size: 12px; line-height: 1.5; color: #c9d1d9;">\n'
      + '    <li>One thing</li>\n'
      + '    <li>Another thing</li>\n'
      + '    <li>A third</li>\n'
      + '  </ul>\n'
      + '</div>',
  },
  {
    id: 'b-two-panels', name: 'two panels', builtin: true,
    code:
      '<div style="height: 100%; display: flex; column-gap: 6px; padding: 6px; background-color: #0d1117;">\n'
      + `  <div style="flex-grow: 1; padding: 8px; background-color: #161b22; ${ROUND}">\n`
      + '    <h3 style="margin: 0; font-size: 11px; color: #58a6ff;">Left</h3>\n'
      + '    <p style="margin: 4px 0 0 0; font-size: 12px; color: #c9d1d9;">What goes here</p>\n'
      + '  </div>\n'
      + `  <div style="flex-grow: 1; padding: 8px; background-color: #161b22; ${ROUND}">\n`
      + '    <h3 style="margin: 0; font-size: 11px; color: #3fb950;">Right</h3>\n'
      + '    <p style="margin: 4px 0 0 0; font-size: 12px; color: #c9d1d9;">And here</p>\n'
      + '  </div>\n'
      + '</div>',
  },
  {
    id: 'b-mail-me', name: 'mail me', builtin: true,
    code:
      '<div style="height: 100%; display: flex; align-items: center; justify-content: center;'
      + ' background-color: #238636;">\n'
      + '  <a style="color: #ffffff; font-size: 14px; font-weight: 600; text-decoration-line: none;"'
      + ' href="mailto:me@campus.edu">Write to me</a>\n'
      + '</div>',
  },
];

/** localStorage key: the templates the user saved. */
const STORE_KEY = 'todaywall.templates';

/** The templates the user saved on this browser. Saved canvas templates are dropped: canvas code is planned, not built. */
export function loadTemplates(): CardTemplate[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]') as CardTemplate[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (t) => typeof t?.id === 'string' && typeof t.name === 'string' && typeof t.code === 'string'
        && (t as { kind?: string }).kind !== 'canvas',
    ).map(({ builtin: _builtin, ...t }) => {
      const withoutKind = t as CardTemplate & { kind?: string };
      delete withoutKind.kind;
      return withoutKind;
    });
  } catch {
    return [];
  }
}

export function saveTemplates(templates: CardTemplate[]): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(templates));
  } catch {
    /* private mode or quota: the templates last for this visit */
  }
}

/** Every template: the ones that come with the app, then the user's. */
export function allTemplates(): CardTemplate[] {
  return [...BUILTIN_TEMPLATES, ...loadTemplates()];
}

export function newTemplateId(): string {
  return `t-${Date.now().toString(36)}`;
}

/**
 * Whether a template can be saved: its HTML has to leave something
 * after it is limited to the allowlist. What comes back is the message
 * that says why it cannot, or null.
 */
export function checkTemplate(code: string): string | null {
  if (code.trim() === '') return 'write the template first: it is empty';
  if (sanitizeHtml(code).trim() === '') {
    return 'none of that HTML can be shown: headings, paragraphs, lists, divs, spans and images can';
  }
  return null;
}
