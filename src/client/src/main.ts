import './cards.css';
import './hud.css';
import { Wall } from './wall';

const canvas = document.getElementById('wall') as HTMLCanvasElement;
const hud = document.getElementById('hud') as HTMLElement;

const wall = new Wall(canvas, hud);

// Dev server only, for test scripts that read the wall's state (the HUD
// shows the zoom to two decimals). Builds leave this out.
if (import.meta.env.DEV) Object.assign(window, { __todaywall: wall });
