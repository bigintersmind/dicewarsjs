/**
 * One set of shapes for the board sprites and the forecast's small SVGs.
 * The origin is the centre of a stack, including the dice under the top one.
 */
import { PLAYER_COLORS_CSS, COLORBLIND_PLAYER_COLORS_CSS } from './constants.js';

// Enough space above and below the origin for an eight-high stack and its shadow.
export const STACK_BOX = { x: -24, y: -34, width: 52, height: 72 };
export const STACK_FACE_WIDTH = 39;
const LETTER = '#ffffff';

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

/** Ease toward 19px at phone sizes. Still fit the land on very small boards. */
export function stackWidth(scaleX, scaleY = scaleX) {
  const desired = Math.max(19, 9 + 25 * scaleX, 34 * scaleX);
  return Math.min(44, desired, 60 * scaleX, 52 * scaleY);
}

function stackDepth(count) {
  // Above four dice, gain half as much height per extra die so tall stacks
  // stay inside their own lands. All the layers remain visible.
  return (count - 1) * 5 - Math.max(0, count - 4) * 2.5;
}

export function stackHeight(count, numberOnly = false) {
  return numberOnly ? 37 : 36 + stackDepth(count);
}

function oval(x, y, rx, ry) {
  return `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0Z`;
}

const SHADOW = { d: oval(4, 15, 23, 7.5), fill: '#170c35', opacity: 0.35 };
const TOP_PIPS = [-6, 2, 10].map((x, i) => oval(x, -12 - i, 2.6, 1.6)).join('');
const SIDE_PIPS = oval(16, -4.2, 1.45, 2.2) + oval(16, 5, 1.45, 2.2);

/** Paths are SVG path data, also understood directly by Canvas Path2D. */
export function stackArt(count, owner, colorBlind, numberOnly = false) {
  const { top, front, ink } = stackColors(owner, colorBlind);
  if (numberOnly) {
    return {
      layers: [
        { y: 0, paths: [SHADOW, { d: oval(0, 0, 17, 17), fill: ink, stroke: top, width: 3 }] },
      ],
      label: { x: 0, y: 9, size: 26, fill: LETTER, stroke: ink },
    };
  }

  const body = [
    {
      d: 'M-17-10Q-17-13-12-15L-6-18H15Q20-18 20-14V6Q20 9 17 11L11 15Q9 16 6 16H-13Q-17 16-17 12Z',
      fill: ink,
      stroke: ink,
    },
    {
      d: 'M-17-5Q-17-10-12-10H6.5Q11.5-10 11.5-5V11Q11.5 16 6.5 16H-12Q-17 16-17 11Z',
      fill: front,
      stroke: ink,
    },
    { d: 'M-14 12Q-14 13-10 13H6', stroke: top, width: 1.5, opacity: 0.46 },
  ];
  const lid = [
    {
      d: 'M-16-9Q-17-11-13-13L-7-17Q-6-18-2-18H15Q20-18 19-14L12-9Q11-8 7-8H-12Q-15-8-16-9Z',
      fill: top,
      stroke: ink,
    },
    { d: 'M-14-6H7Q9-6 9-3', stroke: LETTER, opacity: 0.46 },
    { d: TOP_PIPS, fill: ink },
    { d: SIDE_PIPS, fill: top },
  ];
  const height = stackDepth(count);
  const pitch = height / Math.max(1, count - 1);
  const layers = [{ y: height * 0.52, paths: [SHADOW] }];
  for (let i = 0; i < count; i++) {
    layers.push({ y: height * 0.48 - i * pitch, paths: body });
  }
  const y = -height * 0.52;
  layers.push({ y, paths: lid });
  return { layers, label: { x: -2.5, y: y + 12, size: 23, fill: LETTER, stroke: ink } };
}
