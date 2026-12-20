import { MAX_DICE } from '../../src/engine/constants.js';
import { PLAYER_COLORS_CSS, COLORBLIND_PLAYER_COLORS_CSS } from '../../src/renderer/constants.js';
import {
  STACK_BOX,
  stackArt,
  stackColors,
  stackHeight,
  stackWidth,
} from '../../src/renderer/stackArt.js';
import { contrast, relativeLuminance } from '../helpers/contrast.js';

it.each([true, false])('cycles the palette in ten-seat replays (color-blind %s)', colorBlind => {
  for (const owner of [8, 9]) {
    expect(stackColors(owner, colorBlind)).toEqual(stackColors(owner - 8, colorBlind));
  }
});

describe('Tabletop dice palettes', () => {
  const seats = [false, true].flatMap(colorBlind =>
    PLAYER_COLORS_CSS.map((_, owner) => [owner, colorBlind])
  );

  it.each(seats)(
    'seat %i, color-blind %s keeps the pips and count clear against each face',
    (owner, colorBlind) => {
      const { top, front, ink } = stackColors(owner, colorBlind);
      const { label } = stackArt(4, owner, colorBlind);
      // The label has its own darker outline, including on the amber and yellow seats.
      expect(contrast(label.fill, label.stroke)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(label.fill, front)).toBeGreaterThanOrEqual(3);
      expect(contrast(top, ink)).toBeGreaterThanOrEqual(3);
      expect(relativeLuminance(top)).toBeGreaterThan(relativeLuminance(front));
      expect(relativeLuminance(front)).toBeGreaterThan(relativeLuminance(ink));
      if (!colorBlind) expect(top).toBe(PLAYER_COLORS_CSS[owner]);
      const badge = stackArt(4, owner, colorBlind, true);
      expect(contrast(badge.label.fill, badge.layers[0].paths[1].fill)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it('uses a light top for the black seat on the Wong board', () => {
    const black = COLORBLIND_PLAYER_COLORS_CSS.indexOf('#000000');
    expect(contrast(stackColors(black, true).top, '#000000')).toBeGreaterThan(10);
  });
});

describe('stack artwork', () => {
  const counts = Array.from({ length: MAX_DICE }, (_, i) => i + 1);
  it.each(counts)('%i dice and their shadow fit in the shared artwork bounds', count => {
    const { layers, label } = stackArt(count, 0, false);
    const [shadow, ...pieces] = layers;
    const top = pieces.pop();
    expect(pieces).toHaveLength(count);
    expect(top.y - 19).toBeGreaterThanOrEqual(STACK_BOX.y);
    expect(shadow.y + 22.5).toBeLessThanOrEqual(STACK_BOX.y + STACK_BOX.height);
    expect(label.y - top.y).toBeCloseTo(12);
    expect(stackHeight(count)).toBeCloseTo(36 + pieces[0].y - top.y);
    // Three pips on the top and two down the side of the numbered die.
    expect(top.paths.at(-2).d.match(/M/g)).toHaveLength(3);
    expect(top.paths.at(-1).d.match(/M/g)).toHaveLength(2);
  });

  it('bounds the desired piece size for desktop, portrait, and very short windows', () => {
    expect(stackWidth(2)).toBe(44);
    expect(stackWidth(1)).toBe(34);
    expect(stackWidth(0.35, 0.5)).toBe(19);
    expect(stackWidth(0.5, 0.2)).toBeLessThan(19);
  });
});
