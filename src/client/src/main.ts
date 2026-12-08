import { Wall } from './wall';

const canvas = document.getElementById('wall') as HTMLCanvasElement;
const hud = document.getElementById('hud') as HTMLElement;

new Wall(canvas, hud);
