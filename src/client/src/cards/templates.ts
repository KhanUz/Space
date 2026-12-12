import { sanitizeHtml } from './sanitize';

// Templates for cards: starters a card is made from, written as any card
// of the user's own is — HTML with the CSS beside it (both limited by
// sanitize.ts when a card is made from them).
//
// Some come with the app; the rest are the user's, entered and saved in
// the code panel (codepanel.ts) and kept in this browser. A card made
// from a template gets its own copy of both, which it can then change
// alone: a template is a starting point, not a look the card keeps
// following.

export interface CardTemplate {
  id: string;
  /** The name, shown on the template's chip and given to a card made from it. */
  name: string;
  /** The HTML of the card. */
  code: string;
  /** CSS beside the HTML: it is poured in as a style block, scoped to the one card, when a card is made. */
  css?: string;
  /** True for the ones that come with the app. They cannot be changed or removed; saving one makes a copy. */
  builtin?: boolean;
}

/** The templates that come with the app, in the order they are listed. The clock's classes are the wall's hook: tickClock (wall.ts) fills them every minute. */
export const BUILTIN_TEMPLATES: CardTemplate[] = [
  {
    id: 'b-note', name: 'note', builtin: true,
    code:
      '<div class="cw-note">'
      + '  <h3>Note</h3>'
      + '  <p>Write here</p>'
      + '</div>',
    css:
      '.cw-note { height: 100%; padding: 8px 10px; background-color: #2b2616; border-left-width: 3px; border-left-style: solid; border-left-color: #d29922; }'
      + '.cw-note h3 { margin-top: 0px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; font-size: 13px; line-height: 1.3; color: #e6edf3; }'
      + '.cw-note p { margin-top: 4px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; font-size: 12px; line-height: 1.45; color: #c9d1d9; }',
  },
  {
    id: 'b-news', name: 'news', builtin: true,
    code:
      '<div class="cw-news">'
      + '  <div class="cw-news__row"><strong>Bingyan</strong><span>2h</span></div>'
      + '  <h3>What happened</h3>'
      + '  <p>The story goes here.</p>'
      + '</div>',
    css:
      '.cw-news { height: 100%; padding: 8px 10px; border-left-width: 3px; border-left-style: solid; border-left-color: #58a6ff; }'
      + '.cw-news__row { display: flex; justify-content: space-between; font-size: 10px; color: #8b949e; }'
      + '.cw-news__row strong { color: #58a6ff; }'
      + '.cw-news h3 { margin-top: 2px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; font-size: 13px; line-height: 1.3; color: #e6edf3; }'
      + '.cw-news p { margin-top: 4px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; font-size: 11px; line-height: 1.45; color: #8b949e; }',
  },
  {
    id: 'b-event', name: 'event', builtin: true,
    code:
      '<div class="cw-event">'
      + '  <span>Fri 19:00</span>'
      + '  <h3>Event</h3>'
      + '  <div class="cw-event__place">Main hall</div>'
      + '</div>',
    css:
      '.cw-event { height: 100%; display: flex; flex-direction: column; padding: 8px 10px; border-left-width: 3px; border-left-style: solid; border-left-color: #bc8cff; }'
      + '.cw-event > span { font-size: 10px; color: #8b949e; }'
      + '.cw-event h3 { margin-top: 2px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; font-size: 13px; line-height: 1.3; color: #e6edf3; }'
      + '.cw-event__place { margin-top: auto; display: flex; align-items: center; column-gap: 4px; font-size: 10px; color: #8b949e; }',
  },
  {
    id: 'b-number', name: 'number widget', builtin: true,
    code:
      '<div class="cw-num">'
      + '  <span>Widget</span>'
      + '  <strong>0</strong>'
      + '  <ul><li>one</li><li>two</li></ul>'
      + '</div>',
    css:
      '.cw-num { height: 100%; display: flex; flex-direction: column; justify-content: center; padding: 8px 10px; border-left-width: 3px; border-left-style: solid; border-left-color: #3fb950; }'
      + '.cw-num > span { font-size: 10px; color: #8b949e; }'
      + '.cw-num strong { font-size: 26px; line-height: 1.1; color: #e6edf3; }'
      + '.cw-num ul { margin-top: 4px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; padding-left: 16px; font-size: 11px; line-height: 1.5; color: #8b949e; }',
  },
  {
    id: 'b-clock', name: 'clock', builtin: true,
    code:
      '<div class="cw-clockwrap">'
      + '  <div class="card__clock">'
      + '    <span class="card__clock-time">--:--</span>'
      + '    <span class="card__clock-date"></span>'
      + '  </div>'
      + '</div>',
    css:
      '.cw-clockwrap { height: 100%; display: flex; align-items: center; justify-content: center; border-left-width: 3px; border-left-style: solid; border-left-color: #3fb950; }'
      + '.card__clock { display: flex; flex-direction: column; align-items: center; line-height: 1.15; }'
      + '.card__clock-time { font-size: 30px; font-weight: 700; color: #e6edf3; }'
      + '.card__clock-date { font-size: 10px; color: #8b949e; }',
  },
  {
    id: 'b-big-number', name: 'big number', builtin: true,
    code:
      '<div class="cw-big">'
      + '  <strong>42</strong>'
      + '  <span>days to go</span>'
      + '</div>',
    css:
      '.cw-big { height: 100%; display: flex; flex-direction: column; justify-content: center; padding-left: 16px; background-color: #0d1b2a; }'
      + '.cw-big strong { font-size: 36px; line-height: 1; color: #58a6ff; }'
      + '.cw-big span { margin-top: 5px; font-size: 12px; color: #c9d1d9; }',
  },
  {
    id: 'b-quote', name: 'quote', builtin: true,
    code:
      '<div class="cw-quote">'
      + '  <p><em>Write the quote here. It is the card.</em></p>'
      + '  <p class="cw-quote__by">who said it</p>'
      + '</div>',
    css:
      '.cw-quote { height: 100%; display: flex; flex-direction: column; justify-content: center; padding: 10px 14px; }'
      + '.cw-quote > p { margin-top: 0px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; font-size: 14px; line-height: 1.45; color: #e6edf3; }'
      + '.cw-quote__by { margin-top: 6px !important; font-size: 11px; color: #8b949e; }',
  },
  {
    id: 'b-checklist', name: 'checklist', builtin: true,
    code:
      '<div class="cw-todo">'
      + '  <h3>To do today</h3>'
      + '  <ul>'
      + '    <li>One thing</li>'
      + '    <li>Another thing</li>'
      + '    <li>A third</li>'
      + '  </ul>'
      + '</div>',
    css:
      '.cw-todo { height: 100%; padding: 8px 12px; background-color: #161b22; }'
      + '.cw-todo h3 { margin-top: 0px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; font-size: 11px; letter-spacing: 0.06em; color: #58a6ff; }'
      + '.cw-todo ul { margin-top: 4px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; padding-left: 16px; font-size: 12px; line-height: 1.5; color: #c9d1d9; }',
  },
  {
    id: 'b-two-panels', name: 'two panels', builtin: true,
    code:
      '<div class="cw-split">'
      + '  <div class="cw-split__p">'
      + '    <h3>Left</h3>'
      + '    <p>What goes here</p>'
      + '  </div>'
      + '  <div class="cw-split__p cw-split__p--r">'
      + '    <h3>Right</h3>'
      + '    <p>And here</p>'
      + '  </div>'
      + '</div>',
    css:
      '.cw-split { height: 100%; display: flex; column-gap: 6px; padding: 6px; background-color: #0d1117; }'
      + '.cw-split__p { flex-grow: 1; padding: 8px; background-color: #161b22; }'
      + '.cw-split__p h3 { margin-top: 0px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; font-size: 11px; color: #58a6ff; }'
      + '.cw-split__p p { margin-top: 4px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; font-size: 12px; color: #c9d1d9; }'
      + '.cw-split__p--r h3 { color: #3fb950; }',
  },
  {
    id: 'b-mail-me', name: 'mail me', builtin: true,
    code:
      '<div class="cw-mail">'
      + '  <a href="mailto:me@campus.edu">Write to me</a>'
      + '</div>',
    css:
      '.cw-mail { height: 100%; display: flex; align-items: center; justify-content: center; background-color: #238636; }'
      + '.cw-mail a { color: #ffffff; font-size: 14px; font-weight: 600; text-decoration-line: none; }',
  },
  {
    id: 'b-link', name: 'link card', builtin: true,
    code:
      '<a class="cw-golink" href="https://www.bingyan.net">'
      + '  <span class="cw-golink__t">Bingyan</span>'
      + '  <span class="cw-golink__u">www.bingyan.net ↗</span>'
      + '</a>',
    css:
      '.cw-golink { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; row-gap: 3px; background-color: #1f6feb; text-decoration-line: none; }'
      + '.cw-golink__t { font-size: 15px; font-weight: 700; color: #ffffff; }'
      + '.cw-golink__u { font-size: 10px; color: #d0d7de; }',
  },
  {
    id: 'b-sticky', name: 'sticky note', builtin: true,
    code:
      '<div class="cw-sticky">'
      + '  <p>Pin this here.</p>'
      + '</div>',
    css:
      '.cw-sticky { height: 100%; display: flex; align-items: center; padding: 10px 12px; background-color: #f7c948; transform: rotate(-1.5deg); box-shadow: 3px 4px 8px rgba(0, 0, 0, 0.45); }'
      + '.cw-sticky p { margin-top: 0px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; font-size: 13px; line-height: 1.4; color: #402c00; }',
  },
  {
    id: 'b-countdown', name: 'countdown', builtin: true,
    code:
      '<div class="cw-count">'
      + '  <span>Exam in</span>'
      + '  <strong>12</strong>'
      + '  <span class="cw-count__unit">days</span>'
      + '</div>',
    css:
      '.cw-count { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; background-color: #131620; }'
      + '.cw-count > span { font-size: 10px; color: #8b949e; }'
      + '.cw-count strong { margin-top: 2px; font-size: 34px; line-height: 1; color: #f85149; }'
      + '.cw-count__unit { margin-top: 2px; color: #c9d1d9; }',
  },
  {
    id: 'b-progress', name: 'progress bar', builtin: true,
    code:
      '<div class="cw-bar">'
      + '  <div class="cw-bar__row"><span>Reading</span><strong>64%</strong></div>'
      + '  <div class="cw-bar__track"><div class="cw-bar__fill"></div></div>'
      + '</div>',
    css:
      '.cw-bar { height: 100%; display: flex; flex-direction: column; justify-content: center; row-gap: 6px; padding: 8px 12px; }'
      + '.cw-bar__row { display: flex; justify-content: space-between; font-size: 11px; color: #c9d1d9; }'
      + '.cw-bar__row strong { color: #3fb950; }'
      + '.cw-bar__track { height: 8px; background-color: #21262d; overflow-x: hidden; overflow-y: hidden; }'
      + '.cw-bar__fill { width: 64%; height: 100%; background-color: #3fb950; }',
  },
  {
    id: 'b-class', name: 'next class', builtin: true,
    code:
      '<div class="cw-next">'
      + '  <span>Next class</span>'
      + '  <strong>Calculus II</strong>'
      + '  <div class="cw-next__where">14:00 · Room 302</div>'
      + '</div>',
    css:
      '.cw-next { height: 100%; display: flex; flex-direction: column; justify-content: center; padding: 8px 12px; background-color: #1a1423; }'
      + '.cw-next > span { font-size: 10px; color: #8b949e; }'
      + '.cw-next strong { margin-top: 2px; font-size: 15px; line-height: 1.2; color: #d2a8ff; }'
      + '.cw-next__where { margin-top: 4px; font-size: 11px; color: #c9d1d9; }',
  },
  {
    id: 'b-friend', name: 'friend online', builtin: true,
    code:
      '<div class="cw-friend">'
      + '  <div class="cw-friend__dot"></div>'
      + '  <span>Ming is online</span>'
      + '</div>',
    css:
      '.cw-friend { height: 100%; display: flex; align-items: center; column-gap: 8px; padding: 8px 12px; background-color: #0d1117; }'
      + '.cw-friend__dot { width: 10px; height: 10px; background-color: #3fb950; box-shadow: 0px 0px 6px #3fb950; }'
      + '.cw-friend span { font-size: 12px; color: #c9d1d9; }',
  },
  {
    id: 'b-poll', name: 'poll strip', builtin: true,
    code:
      '<div class="cw-poll">'
      + '  <h3>Pizza tonight?</h3>'
      + '  <div class="cw-poll__opt"><span>Yes</span><div class="cw-poll__bar cw-poll__bar--a"></div><strong>7</strong></div>'
      + '  <div class="cw-poll__opt"><span>No</span><div class="cw-poll__bar cw-poll__bar--b"></div><strong>2</strong></div>'
      + '</div>',
    css:
      '.cw-poll { height: 100%; display: flex; flex-direction: column; justify-content: center; row-gap: 5px; padding: 8px 12px; }'
      + '.cw-poll h3 { margin-top: 0px; margin-right: 0px; margin-bottom: 0px; margin-left: 0px; font-size: 12px; color: #e6edf3; }'
      + '.cw-poll__opt { display: flex; align-items: center; column-gap: 6px; font-size: 11px; color: #8b949e; }'
      + '.cw-poll__bar--a { width: 78%; height: 6px; background-color: #58a6ff; }'
      + '.cw-poll__bar--b { width: 22%; height: 6px; background-color: #484f58; }'
      + '.cw-poll__opt strong { color: #e6edf3; }',
  },
];

/** localStorage key: the templates the user saved. */
const STORE_KEY = 'todaywall.templates';

/**
 * The user's templates as they are now, in memory. Null until the list
 * is first read: a saved profile (an account signing in) replaces the
 * list wholesale, so memory is the truth once someone has.
 */
let mine: CardTemplate[] | null = null;

/** Read and vet the list saved in this browser. */
function readLocal(): CardTemplate[] {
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

export function loadTemplates(): CardTemplate[] {
  if (mine === null) mine = readLocal();
  return mine;
}

export function saveTemplates(templates: CardTemplate[]): void {
  mine = templates;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(templates));
  } catch {
    /* private mode or quota: the templates last for this visit */
  }
  savedHook?.(templates);
}

/** Swap the whole user list: what a saved account adopts on sign-in.
 * The browser's copy is refreshed too, but nothing is pushed: the list
 * came from the account's shelf in the database. */
export function setTemplates(templates: CardTemplate[]): void {
  mine = templates;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(templates));
  } catch {
    /* non-fatal */
  }
}

/** The user's list as it is right now, for capturing a profile. */
export function currentTemplates(): CardTemplate[] {
  return loadTemplates();
}

/** Called by the wall after every save, so the list reaches the account's shelf in the database. */
let savedHook: ((templates: CardTemplate[]) => void) | null = null;

export function onTemplatesSaved(fn: (templates: CardTemplate[]) => void): void {
  savedHook = fn;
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
