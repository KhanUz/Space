import './cards/cards.css';
import './ui/hud.css';
import { Wall } from './wall';

/** The wall app, the whole page. */
export function main(): void {
  const canvas = document.getElementById('wall') as HTMLCanvasElement;
  const hud = document.getElementById('hud') as HTMLElement;

  const wall = new Wall(canvas, hud);

  // The hook that scripts read the wall's state from: verify-select on
  // the dev server, and verify-effects on a build opened with ?e2e.
  // A build serving users has neither, so the hook stays out of them.
  if (import.meta.env.DEV || window.location.search.includes('e2e')) {
    Object.assign(window, { __todaywall: wall });
  }
}
