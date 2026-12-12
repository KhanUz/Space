// A custom-HTML card is a bare sheet: the app adds no surface, ring,
// padding or frame of its own — the html alone decides the look. A
// template card keeps its surface. One check walks both.
//
//   PREVIEW_URL=http://localhost:4173/ node scripts/verify-html-card.mjs
//
// Needs Chrome (google-chrome-stable). Uses its own profile.
import { launch } from './cdp-lib.mjs';

const PAGE = process.env.PREVIEW_URL ?? 'http://localhost:5173/';
const { send, evaluate, onEvent, wait, frames, stop } = await launch({ width: 1400, height: 900 });
const logs = [];
onEvent((m) => {
  if (m.method === 'Runtime.exceptionThrown') logs.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
});
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`);
  if (!ok) failed++;
};

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: PAGE });
const ready = async () => {
  for (let i = 0; i < 80; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
};
await ready();
// A wall with one custom-HTML card (a plain blue sheet) beside one note.
await evaluate(`(() => {
  const b = document.querySelector('#welcome .welcome__start'); if (b) b.click();
  localStorage.setItem('todaywall.layout.private', JSON.stringify([
    { id: 'h', kind: 'note', label: 'html', cx: -4, cy: -2, wCells: 2, hCells: 1,
      html: '<div style="background-color: #16437e; width: 100%; height: 100%">bare</div>' },
    { id: 'n', kind: 'note', label: 'note', cx: -2, cy: -2, wCells: 1, hCells: 1,
      data: { title: 'Kept', body: 'template surface stays' } },
  ]));
  return true;
 })()`);
await send('Page.navigate', { url: PAGE });
await ready();
await wait(800);
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(900);
// The suites edit: the wall opens in view now, so bring the tools back.
await evaluate(`document.getElementById('dock-settings').click(); document.getElementById('settings-mode-edit').click(); true`);
await wait(300);
await frames(10);

const styles = await evaluate(`(() => {
  const pick = (el) => {
    const c = getComputedStyle(el);
    const inner = el.querySelector('.card__inner');
    return {
      bg: c.backgroundColor, shadow: c.boxShadow, radius: c.borderRadius,
      pad: inner ? getComputedStyle(inner).padding : null,
      borderLeft: c.borderLeftWidth + ' ' + c.borderLeftStyle,
    };
  };
  return {
    custom: pick(document.querySelector('.card--custom')),
    note: pick(document.querySelector('.card--note')),
  };
})()`);

check('the custom card has no surface, ring or frame of the app',
  styles.custom.bg === 'rgba(0, 0, 0, 0)' &&
  styles.custom.shadow === 'none' &&
  styles.custom.pad === '0px' &&
  !styles.custom.borderLeft.includes('dashed'),
  JSON.stringify(styles.custom));
check('the template card keeps its surface and padding',
  styles.note.bg !== 'rgba(0, 0, 0, 0)' && styles.note.pad === '9px 11px',
  JSON.stringify(styles.note));

// A <style> block in the card's HTML is kept, with every selector
// rewritten to the card's own id: it dresses the card and cannot reach
// past it. The probe card carries a rule for its own cw- class, one
// aimed at the page's body, and an animation.
await evaluate(`(() => {
  const cards = JSON.parse(localStorage.getItem('todaywall.layout.private') ?? '[]');
  const probe = cards.find((c) => c.id === 'h');
  probe.html = [
    '<style>',
    '  .cw-tag { color: #ffd166; font-weight: 700; }',
    '  .cw-tag:hover { color: #06d6a0; }',
    '  p { background-color: #123; }',
    '  body { background-color: #f00; }',
    '  #dock { display: none; }',
    '  * { color: #fff; }',
    '  @keyframes cw-blink { 0%, 100% { opacity: 0.3; } 50% { opacity: 1; } }',
    '  .cw-tag { animation: cw-blink 1.2s infinite; }',
    '</style>',
    '<div class="cw-tag" style="height: 100%; padding: 8px;">tagged</div>',
  ].join('\\n');
  localStorage.setItem('todaywall.layout.private', JSON.stringify(cards));
  return true;
})()`);
await send('Page.navigate', { url: PAGE });
await ready();
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(900);
// The suites edit: the wall opens in view now, so bring the tools back.
await evaluate(`document.getElementById('dock-settings').click(); document.getElementById('settings-mode-edit').click(); true`);
await wait(300);
await frames(10);

const scoped = await evaluate(`(() => {
  const card = document.querySelector('.card--custom');
  const tag = card?.querySelector('.cw-tag');
  const body = getComputedStyle(document.body);
  const dock = document.getElementById('dock');
  const innerP = card?.querySelector('.card__inner p, p');
  return {
    there: !!tag,
    color: tag ? getComputedStyle(tag).color : '',
    bodyBg: body.backgroundColor,
    dockShown: dock ? getComputedStyle(dock).display !== 'none' : true,
    styleText: card?.querySelector('style')?.textContent ?? '',
  };
})()`);
check('the card keeps a style block scoped to itself', scoped.there && scoped.color === 'rgb(255, 209, 102)',
  JSON.stringify(scoped));
check('a selector aimed outside the card is dropped',
  !/#dock|body\s*\{|\*/.test(scoped.styleText) && scoped.dockShown && scoped.bodyBg !== 'rgb(255, 0, 0)',
  JSON.stringify(scoped));
check('the card owns its own element selectors',
  /#cw-h p/.test(scoped.styleText) && scoped.styleText.includes('animation-name: cw-h--cw-blink'),
  scoped.styleText);

// Links: a custom HTML card may carry mail links and web links. A mail
// link stays as it is, a web link is kept but aimed at a new tab
// (noopener), and anything else loses its href and becomes plain text.
// The click itself is checked too: while the card is drawn, a click on
// the anchor must reach it and not be stopped.
await evaluate(`(() => {
  const cards = JSON.parse(localStorage.getItem('todaywall.layout.private') ?? '[]');
  const probe = cards.find((c) => c.id === 'h');
  probe.html = [
    '<div style="height: 100%; padding: 8px; font-size: 13px;">',
    '  <p><a href="mailto:me@campus.edu">mail me</a></p>',
    '  <p><a href="https://example.edu/catalog">a site</a></p>',
    '  <p><a href="javascript:alert(1)">sneaky</a></p>',
    '</div>',
  ].join('');
  localStorage.setItem('todaywall.layout.private', JSON.stringify(cards));
  return true;
})()`);
await send('Page.navigate', { url: PAGE });
await ready();
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(900);
// The suites edit: the wall opens in view now, so bring the tools back.
await evaluate(`document.getElementById('dock-settings').click(); document.getElementById('settings-mode-edit').click(); true`);
await wait(300);
await frames(10);

const links = await evaluate(`(() => {
  const card = document.querySelector('.card--custom');
  const anchors = [...(card?.querySelectorAll('a') ?? [])];
  const byText = (t) => anchors.find((a) => a.textContent.trim() === t);
  const out = {};
  for (const t of ['mail me', 'a site', 'sneaky']) {
    const a = byText(t);
    out[t] = a ? { href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel') } : null;
  }
  // Where the web link sits, and what a click there would land on.
  const site = byText('a site');
  if (site) {
    const r = site.getBoundingClientRect();
    out.point = { cx: (r.x + r.width / 2) | 0, cy: (r.y + r.height / 2) | 0 };
    out.drawn = site.closest('.card')?.classList.contains('is-drawn') ?? null;
  }
  return out;
})()`);
check('a mail link keeps its href', links['mail me']?.href === 'mailto:me@campus.edu', JSON.stringify(links['mail me']));
check('a web link keeps its href', links['a site']?.href === 'https://example.edu/catalog', JSON.stringify(links['a site']));
check('a web link is aimed at a safe new tab',
  links['a site']?.target === '_blank' && /noopener/.test(links['a site']?.rel ?? ''),
  JSON.stringify(links['a site']));
check('a javascript link becomes plain text', links.sneaky !== null && links.sneaky.href === null,
  JSON.stringify(links.sneaky));

if (links.point && links.drawn) {
  const hit = await evaluate(`(() => {
    const el = document.elementFromPoint(${links.point.cx}, ${links.point.cy});
    return el ? el.tagName + (el.closest('.card') ? ':incard' : '') : 'nothing';
  })()`);
  check('a click on the web link lands on the anchor', hit === 'A:incard', hit);
  await evaluate(`window.__clicked = [];
    window.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a');
      if (a) window.__clicked.push({ href: a.getAttribute('href'), prevented: e.defaultPrevented });
    }, true);
    true`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: links.point.cx, y: links.point.cy });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: links.point.cx, y: links.point.cy, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: links.point.cx, y: links.point.cy, button: 'left', clickCount: 1 });
  await wait(300);
  const clicked = await evaluate(`JSON.stringify(window.__clicked)`);
  check('the click reaches the web link and is not stopped',
    clicked === JSON.stringify([{ href: 'https://example.edu/catalog', prevented: false }]), clicked);
} else {
  check('the web link is on a drawn card', false, JSON.stringify(links));
}

console.log(failed ? `${failed} failed` : 'all passed');
console.log(logs.length ? logs.slice(0, 5).join('\n') : 'no page errors');
stop();
process.exit(failed ? 1 : 0);
