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

console.log(failed ? `${failed} failed` : 'all passed');
console.log(logs.length ? logs.slice(0, 5).join('\n') : 'no page errors');
stop();
process.exit(failed ? 1 : 0);
