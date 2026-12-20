/**
 * The board, Settings and the attack preview use the same Blender renders.
 * All coordinates are relative to the center of the visible piece.
 */
import { PLAYER_COLORS_CSS, COLORBLIND_PLAYER_COLORS_CSS } from './constants.js';
import sheetURL from './board-dice.webp';

export { sheetURL };
// scripts/render-dice.py draws three views per palette, one column per seat.
export const SHEET_COLUMNS = PLAYER_COLORS_CSS.length;
export const SHEET_ROWS = 6;
const VIEWS = { stacks: 0, angled: 1, 'face-on': 2 };
export const STACK_BOX = { x: -25, y: -34, width: 52, height: 72 };

// Projected dimensions of the orthographic die, excluding transparent pixels.
// At 38° elevation each additional die exposes another 12 units of its sides.
const DIE = 20;
const RISE = 12;
const BACK_OFFSET = { x: 8, y: 4.5 };
const SINGLE = 36;

const SHADES = [
  { front: '#7044ce', ink: '#493181' },
  { front: '#cf4037', ink: '#913128' },
  { front: '#b45e06', ink: '#85500e' },
  { front: '#0d816d', ink: '#0c6056' },
  { front: '#2674b3', ink: '#194d79' },
  { front: '#c84092', ink: '#7a2861' },
  { front: '#598021', ink: '#3a5b19' },
  { front: '#a7613d', ink: '#573525' },
];

// Keep the Wong hues, lifting the dark lids so the pips remain visible.
const WONG_SHADES = [
  { front: '#065886', ink: '#05395d', top: '#409ccc' },
  { front: '#ae5d05', ink: '#7e4404' },
  { front: '#087257', ink: '#084734', top: '#2bbf94' },
  { front: '#91710a', ink: '#745b05' },
  { front: '#a44979', ink: '#662049' },
  { front: '#2078a4', ink: '#155172', top: '#7dcfff' },
  { front: '#ac4000', ink: '#682300', top: '#fa812f' },
  { front: '#424153', ink: '#151423', top: '#ced0dc' },
];

export function stackColors(owner, colorBlind) {
  // Online replays can have more seats than the palette. Match the land.
  const index = owner % PLAYER_COLORS_CSS.length;
  return colorBlind
    ? { top: COLORBLIND_PLAYER_COLORS_CSS[index], ...WONG_SHADES[index] }
    : { top: PLAYER_COLORS_CSS[index], ...SHADES[index] };
}

/** Desired width of one die in CSS pixels, before fitting nearby pieces. */
export function stackWidth(scaleX, scaleY = scaleX, stacked = false) {
  if (stacked) {
    const desired = Math.max(14.4, 6 + 18 * scaleX, 23 * scaleX);
    return Math.min(34, desired, 42 * scaleX, 32 * scaleY);
  }
  const desired = Math.max(20, 10 + 26 * scaleX, 35 * scaleX);
  return Math.min(44, desired, 60 * scaleX, 52 * scaleY);
}

/** The fifth die starts a second column behind and to the left of the first. */
function columns(count) {
  const front = Math.min(count, 4);
  const back = count - front;
  const y = ((front - 1) * RISE + (back === 4 ? BACK_OFFSET.y : 0)) / 2;
  if (!back) return [{ x: 0, y, count }];
  return [
    { x: -BACK_OFFSET.x, y: y - BACK_OFFSET.y, count: back },
    { x: BACK_OFFSET.x, y, count: front },
  ];
}

export function stackArt(count, owner, colorBlind, mode) {
  const stacked = mode === 'stacks';
  const angled = mode === 'angled';
  const unit = stacked ? DIE : SINGLE;
  const bases = columns(stacked ? count : 1);
  const { top, ink } = stackColors(owner, colorBlind);
  return {
    unit,
    width: unit + (bases.length === 2 ? 2 * BACK_OFFSET.x : 0),
    height: stacked ? 22.5 + bases.at(-1).y * 2 : 37,
    col: owner % SHEET_COLUMNS,
    row: mode === 'number' ? null : VIEWS[mode] + (colorBlind ? 3 : 0),
    // Include the transparent margin around each view in the square crop.
    size: stacked ? 24.35 : angled ? 46.8 : 56.25,
    shadows: bases.map(({ x, y }) => ({
      x: x + 0.107 * unit,
      y: y + 0.45 * unit,
      rx: 0.58 * unit,
      ry: 0.197 * unit,
    })),
    tiles:
      mode === 'number'
        ? []
        : bases.flatMap(({ x, y, count: n }) =>
            Array.from({ length: n }, (_, i) => ({ x, y: y - i * RISE }))
          ),
    badge: mode === 'number' ? { fill: ink, stroke: top } : null,
    // Match the slope of the front edge of the angled die. The face-on
    // view and the plain number badge are both centered and level.
    label: stacked
      ? null
      : {
          x: angled ? -5.15 : 0,
          y: angled ? 13.2 : 8.6,
          slope: angled ? 0.13 : 0,
          size: 25.3,
          fill: '#ffffff',
          stroke: ink,
        },
  };
}
