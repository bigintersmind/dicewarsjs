import { readFileSync } from 'node:fs';
import { MAX_DICE } from '../../src/engine/constants.js';
import { PLAYER_COLORS_CSS, COLORBLIND_PLAYER_COLORS_CSS } from '../../src/renderer/constants.js';
import {
  COUNTER_ART,
  SHEET_COLUMNS,
  SHEET_ROWS,
  STACK_BOX,
  counterSpot,
  stackArt,
  stackColors,
} from '../../src/renderer/stackArt.js';
import {
  BACK_COLUMNS,
  COUNTER,
  DIE_WIDTH,
  MIN_STACK_WIDTH,
  countWidth,
} from '../../src/renderer/stackLayout.js';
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
    'seat %i, color-blind %s keeps the pips clear and the ring distinct from the count',
    (owner, colorBlind) => {
      const { top, front, ink } = stackColors(owner, colorBlind);
      expect(contrast(top, COUNTER_ART.fill)).toBeGreaterThanOrEqual(3);
      // The battle roll draws ink pips on the top color.
      expect(contrast(top, ink)).toBeGreaterThanOrEqual(3);
      expect(relativeLuminance(top)).toBeGreaterThan(relativeLuminance(front));
      expect(relativeLuminance(front)).toBeGreaterThan(relativeLuminance(ink));
      if (!colorBlind) expect(top).toBe(PLAYER_COLORS_CSS[owner]);
    }
  );

  it('keeps the number itself at the highest contrast grade', () => {
    expect(contrast(COUNTER_ART.text, COUNTER_ART.fill)).toBeGreaterThanOrEqual(7);
  });

  it('uses a light top for the black seat on the Wong board', () => {
    const black = COLORBLIND_PLAYER_COLORS_CSS.indexOf('#000000');
    expect(contrast(stackColors(black, true).top, '#000000')).toBeGreaterThan(10);
  });
});

describe('stack artwork', () => {
  const counts = Array.from({ length: MAX_DICE }, (_, i) => i + 1);
  // Only piles above four dice have a rear column.
  const columns = BACK_COLUMNS.flatMap((_, index) =>
    (index ? counts.slice(4) : counts).map(count => [count, index])
  );
  it.each(columns)(
    'shows %i whole dice in columns of at most four with offset %i',
    (count, index) => {
      const { tiles, shadows, width, height, base } = stackArt(count, 0, false, index);
      expect(tiles.at(-Math.min(count, 4))).toEqual({ x: base.x, y: base.y });
      expect(tiles).toHaveLength(count);
      expect(new Set(tiles.map(({ x, y }) => `${x},${y}`)).size).toBe(count);
      expect(tiles.filter(t => t.x >= 0)).toHaveLength(Math.min(count, 4));
      expect(tiles.filter(t => t.x < 0)).toHaveLength(Math.max(count - 4, 0));
      expect(shadows).toHaveLength(count > 4 ? 2 : 1);
      expect(width / 2).toBeLessThanOrEqual(-STACK_BOX.x);
      expect(height / 2).toBeLessThanOrEqual(-STACK_BOX.y);
      for (const { x, y, rx, ry } of shadows) {
        expect(x + rx).toBeLessThanOrEqual(STACK_BOX.x + STACK_BOX.width);
        expect(y + ry).toBeLessThanOrEqual(STACK_BOX.y + STACK_BOX.height);
      }
    }
  );

  it('addresses one row per palette and one column per seat', () => {
    for (const owner of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      expect(stackArt(8, owner, false)).toMatchObject({ row: 0, col: owner % 8 });
      expect(stackArt(8, owner, true)).toMatchObject({ row: 1, col: owner % 8 });
    }
  });

  it.each(counts)('sets the count at the foot of the front die with %i dice', count => {
    const art = stackArt(count, 0, false);
    const spot = counterSpot(art);
    const radius = spot.scale * COUNTER_ART.radius;
    expect(spot.x).toBe(art.base.x);
    // The planner reserves the same circle in its own units.
    expect(radius / art.unit).toBeCloseTo(COUNTER.radius / DIE_WIDTH);
    expect((spot.y - art.base.y) / art.unit).toBeCloseTo(COUNTER.y / DIE_WIDTH);
    // It covers the lower edge of the die, leaving the top face in view.
    expect(spot.y - radius).toBeGreaterThan(art.base.y);
    expect(spot.y - radius).toBeLessThan(art.height / 2);
  });

  it('keeps the number readable on the smallest stack the planner allows', () => {
    const { scale } = counterSpot(stackArt(1, 0, false));
    const font = (COUNTER_ART.size * scale * MIN_STACK_WIDTH) / stackArt(1, 0, false).unit;
    expect(font).toBeGreaterThanOrEqual(12);
    // Lilita One digits are about 0.7em tall, so this centers them in the disc.
    expect(COUNTER_ART.baseline / COUNTER_ART.size).toBeCloseTo(0.35, 1);
  });

  it('matches the grid of square tiles in the rendered sheet', () => {
    // A lossy WebP with alpha stores its canvas size, less one, in the VP8X header.
    const file = readFileSync(new URL('../../src/renderer/board-dice.webp', import.meta.url));
    expect(file.toString('latin1', 12, 16)).toBe('VP8X');
    const width = file.readUIntLE(24, 3) + 1;
    const height = file.readUIntLE(27, 3) + 1;
    expect(width / SHEET_COLUMNS).toBe(height / SHEET_ROWS);
  });

  it('bounds the desired piece size for desktop, portrait, and very short windows', () => {
    expect(countWidth(2)).toBe(44);
    expect(countWidth(1)).toBe(36);
    expect(countWidth(0.35, 0.5)).toBe(20);
    expect(countWidth(0.5, 0.2)).toBeLessThan(19);
  });
});
