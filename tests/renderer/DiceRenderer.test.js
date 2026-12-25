// @vitest-environment jsdom
import { stubCanvas } from './fixtures.js';
import { Container } from 'pixi.js';
import { DiceRenderer } from '../../src/renderer/DiceRenderer.js';
import {
  COUNTER_ART,
  STACK_BOX,
  counterSpot,
  stackArt,
  stackColors,
} from '../../src/renderer/stackArt.js';
import { MIN_STACK_WIDTH, countWidth } from '../../src/renderer/stackLayout.js';
import { MAX_DICE } from '../../src/engine/constants.js';
import { PLAYER_COLORS } from '../../src/renderer/constants.js';

const state = {
  areas: [
    null,
    { owner: 0, dice: 3, size: 7 },
    { owner: 0, dice: 3, size: 10 },
    { owner: 2, dice: 8, size: 9 },
  ],
};
function land(x, y, half = 45) {
  const center = { x, y };
  const left = x - half;
  const right = x + half;
  const top = y - half;
  const bottom = y + half;
  return {
    center,
    stackCenter: center,
    size: 8,
    outline: [left, top, right, top, right, bottom, left, bottom],
  };
}
const geometry = [null, land(60, 76), land(200, 76), land(60, 210)];
const bounds = { left: 0, top: 0, width: 260, height: 286 };
const desktop = { width: 760, height: 460 };

let renderer;
let ctx;
let fonts;
let sheet;

beforeEach(() => {
  fonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  ctx = stubCanvas();
  sheet = { complete: true, naturalWidth: 1024 };
  vi.stubGlobal(
    'Image',
    vi.fn(() => sheet)
  );
});

afterEach(() => {
  if (!renderer.container.destroyed) renderer.destroy();
  if (fonts) Object.defineProperty(document, 'fonts', fonts);
  else delete document.fonts;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The dice and count sprites, in territory order. */
const stacks = () => renderer._pieces.filter(Boolean).map(piece => piece.stack);
const counters = () => renderer._pieces.filter(Boolean).map(piece => piece.counter);

function mount(mode = 'dice') {
  renderer = new DiceRenderer(new Container());
  renderer.setDiceDisplayMode(mode);
  renderer.setScale(1, 1, desktop, bounds);
  renderer.drawAll(state, geometry);
}

describe('DiceRenderer', () => {
  it('shows every stack with its own count, drawn above all of the dice', () => {
    mount();
    expect(ctx.drawImage).toHaveBeenCalledTimes(3 + 8);
    expect(ctx.fillText.mock.calls.map(call => call[0])).toEqual(['3', '8']);
    const [dice, counts] = renderer.container.children;
    expect(dice.children).toEqual(stacks());
    expect(counts.children).toEqual(counters());
    expect(counts.children).toHaveLength(3);
    // Every position below is measured from the sprite's anchor.
    for (const { anchor } of counters()) expect(anchor).toMatchObject({ x: 0.5, y: 0.5 });
    for (const { anchor } of stacks()) {
      expect(anchor.x).toBeCloseTo(-STACK_BOX.x / STACK_BOX.width);
      expect(anchor.y).toBeCloseTo(-STACK_BOX.y / STACK_BOX.height);
    }
  });

  it.each([false, true])(
    'paints the number over a dark disc and a seat-colored ring (color-blind %s)',
    colorBlind => {
      const painted = [];
      let radius;
      ctx.arc = vi.fn((x, y, r) => (radius = r));
      ctx.fill = vi.fn(() => painted.push([radius, ctx.fillStyle]));
      ctx.fillText = vi.fn(text => painted.push([text, ctx.fillStyle, ctx.textAlign]));
      renderer = new DiceRenderer(new Container());
      renderer.setColorBlindMode(colorBlind);
      renderer.setDiceDisplayMode('number');
      renderer.setScale(1, 1, desktop, bounds);
      renderer.drawAll({ areas: [null, { owner: 2, dice: 5, size: 7 }] }, geometry);
      const { radius: outer, ring, fill, text } = COUNTER_ART;
      expect(painted.slice(-3)).toEqual([
        [outer, stackColors(2, colorBlind).top],
        [outer - ring, fill],
        ['5', text, 'center'],
      ]);
    }
  );

  it('paints each unique owner/count once and leaves unchanged sprites alone', () => {
    mount();
    const [first, second, third] = stacks();
    const [one, two, three] = counters();
    expect(first.texture).toBe(second.texture);
    expect(one.texture).toBe(two.texture);
    expect(first.texture).not.toBe(third.texture);
    expect(one.texture).not.toBe(three.texture);

    const move = vi.spyOn(first.position, 'set');
    const untouched = vi.spyOn(second.position, 'set');
    renderer.drawAll(state, geometry);
    expect(move).not.toHaveBeenCalled();
    const next = structuredClone(state);
    next.areas[1].dice = 1;
    renderer.drawAll(next, geometry);
    expect(stacks()).toEqual([first, second, third]);
    expect(first.texture).not.toBe(second.texture);
    expect(one.texture).not.toBe(two.texture);
    expect(ctx.fillText).toHaveBeenCalledTimes(3);
    expect(ctx.fillText).toHaveBeenLastCalledWith('1', 0, expect.any(Number));

    next.areas[1].owner = 2;
    next.areas[1].dice = 8;
    renderer.drawAll(next, geometry);
    expect(first.texture).toBe(third.texture);
    expect(one.texture).toBe(three.texture);
    expect(ctx.fillText).toHaveBeenCalledTimes(3);
    expect(move).toHaveBeenCalledTimes(2);
    expect(untouched).not.toHaveBeenCalled();
  });

  // 4 dice beat 3: the captured land keeps 3 dice under its new owner.
  it.each(['dice', 'number'])(
    'repaints a capture in %s view when the count stays the same',
    mode => {
      mount(mode);
      const sprites = mode === 'dice' ? [stacks(), counters()] : [counters()];
      const captured = structuredClone(state);
      captured.areas[1].owner = 1;
      renderer.drawAll(captured, geometry);
      for (const [first, second] of sprites) expect(first.texture).not.toBe(second.texture);
      captured.areas[2].owner = 1;
      renderer.drawAll(captured, geometry);
      for (const [first, second] of sprites) expect(first.texture).toBe(second.texture);
    }
  );

  it('waits for matching geometry before publishing anchors on a map and style change', () => {
    const layout = vi.fn();
    renderer = new DiceRenderer(new Container(), layout);
    renderer.setScale(1, 1, desktop, bounds);
    renderer.drawAll(state, geometry);
    renderer.setScale(1, 1, desktop, { ...bounds });
    renderer.setDiceDisplayMode('number');
    expect(layout).toHaveBeenCalledOnce();
    renderer.drawAll(state, [null, land(70, 76), ...geometry.slice(2)]);
    expect(layout.mock.calls.at(-1)[2][1].base.x).toBe(70);
  });

  it('reports a box around both the dice and the count for the attack arrows', () => {
    const layout = vi.fn();
    renderer = new DiceRenderer(new Container(), layout);
    renderer.setScale(0.8, 1.1, desktop, bounds);
    renderer.drawAll(state, geometry);
    const [, , sizes] = layout.mock.calls.at(-1);
    for (const id of [1, 3]) {
      const { stack, counter } = renderer._pieces[id];
      const { center, width, height } = sizes[id];
      const art = stackArt(state.areas[id].dice, 0, false);
      const top = center.y * 1.1 - height / 2;
      const bottom = center.y * 1.1 + height / 2;
      expect(top).toBeCloseTo(stack.y * 1.1 - (art.height / 2) * stack.scale.y * 1.1);
      const radius = COUNTER_ART.radius * counter.scale.y * 1.1;
      expect(bottom).toBeCloseTo(counter.y * 1.1 + radius);
      expect(center.x * 0.8 + width / 2).toBeGreaterThanOrEqual(counter.x * 0.8 + radius - 0.001);
    }
  });

  it('reports the whole disc of a lone count for the attack arrows', () => {
    const layout = vi.fn();
    renderer = new DiceRenderer(new Container(), layout);
    renderer.setDiceDisplayMode('number');
    renderer.setScale(0.8, 1.1, desktop, bounds);
    renderer.drawAll(state, geometry);
    const [, , sizes] = layout.mock.calls.at(-1);
    counters().forEach((counter, i) => {
      const { center, width, height } = sizes[i + 1];
      expect(center).toEqual({ x: counter.x, y: counter.y });
      expect(width).toBeCloseTo(2 * COUNTER_ART.radius * counter.scale.x * 0.8);
      expect(height).toBeCloseTo(width);
    });
  });

  it('releases stale sprites on smaller maps and skips unowned, empty and water areas', () => {
    mount();
    const sprites = [...stacks(), ...counters()];
    const partial = structuredClone(state);
    partial.areas[1].size = 0;
    partial.areas[2].owner = -1;
    partial.areas.pop();
    renderer.drawAll(partial, geometry);
    expect(renderer.container.children.flatMap(layer => layer.children)).toHaveLength(0);
    expect(sprites.every(sprite => sprite.destroyed)).toBe(true);
    partial.areas[1].size = 10;
    partial.areas[1].dice = 0;
    renderer.drawAll(partial, geometry);
    expect(renderer.container.children.flatMap(layer => layer.children)).toHaveLength(0);
  });

  it('dims only pieces outside the group and preserves it across repaints', () => {
    mount();
    const alphas = () => [stacks(), counters()].map(layer => layer.map(sprite => sprite.alpha));
    renderer.setGroup([1, 3]);
    const dimmed = [
      [1, 0.46, 1],
      [1, 0.46, 1],
    ];
    expect(alphas()).toEqual(dimmed);
    renderer.drawAll({ ...state, areas: [null] }, geometry);
    renderer.drawAll(state, geometry);
    expect(alphas()).toEqual(dimmed);
    // Stacks that return with the bigger view join the dimmed group too.
    renderer.setDiceDisplayMode('number');
    renderer.setDiceDisplayMode('dice');
    expect(alphas()).toEqual(dimmed);
    renderer.setGroup(null);
    expect(alphas()).toEqual([
      [1, 1, 1],
      [1, 1, 1],
    ]);
  });

  it('keeps a lone count centered and round at non-uniform zoom, without repainting', () => {
    mount('number');
    const [first] = counters();
    renderer.setScale(0.38, 0.52);
    const width = countWidth(0.38, 0.52);
    expect(first.scale.x * 0.38 * 2 * COUNTER_ART.radius).toBeCloseTo(width);
    expect(first.scale.y * 0.52 * 2 * COUNTER_ART.radius).toBeCloseTo(width);
    expect(first.position.x).toBe(geometry[1].center.x);
    expect(first.position.y).toBe(geometry[1].center.y);
    renderer.setScale(0);
    expect(first.scale.x * 0.38 * 2 * COUNTER_ART.radius).toBeCloseTo(width);
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });

  it('keeps all front dice and counts planted through captures and reinforcements', () => {
    mount();
    const sprites = stacks();
    const plan = renderer._plan;
    const game = structuredClone(state);
    const width = sprites[0].scale.x;
    const spots = counters().map(({ x, y }) => ({ x, y }));
    for (let count = 1; count <= MAX_DICE; count++) {
      game.areas[1].dice = count;
      game.areas[1].owner = count % 2;
      renderer.drawAll(game, geometry);
      expect(renderer._plan).toBe(plan);
      for (const [i, sprite] of sprites.entries()) {
        const id = i + 1;
        const area = game.areas[id];
        const art = stackArt(area.dice, area.owner, false, plan.bases[id].index);
        expect(sprite.scale.x).toBe(width);
        expect(sprite.scale.y).toBe(width);
        const bottom = art.tiles.at(-Math.min(4, game.areas[id].dice));
        expect(sprite.x + bottom.x * width).toBeCloseTo(plan.bases[id].x);
        expect(sprite.y + bottom.y * width).toBeCloseTo(plan.bases[id].y);
        expect(counters()[i].x).toBeCloseTo(spots[i].x);
        expect(counters()[i].y).toBeCloseTo(spots[i].y);
      }
    }

    renderer.setColorBlindMode(true);
    renderer.drawAll(state, geometry);
    expect(renderer._plan).toBe(plan);
    renderer.drawAll(state, [null, land(70, 76), ...geometry.slice(2)]);
    expect(renderer._plan).not.toBe(plan);
    expect(renderer._plan.bases[1].x).toBeGreaterThan(plan.bases[1].x);
  });

  it('hits the painted silhouette after scaling, excluding shadows and padding', () => {
    mount();
    const [first, second, tall] = stacks();
    renderer.setScale(0.38, 0.52);
    // These lands are too small for stacks at this zoom.
    expect(renderer._pieces[1].stack).toBeNull();
    renderer.setScale(0.8, 1.1);
    const [a, b, c] = stacks();
    expect([first, second, tall].every(sprite => sprite.destroyed)).toBe(true);
    const hit = (sprite, x, y) =>
      renderer.hitTest(sprite.x + sprite.scale.x * x, sprite.y + sprite.scale.y * y);
    ctx.getImageData = vi.fn((left, top, width, height) => {
      const data = new Uint8ClampedArray(width * height * 4);
      const mark = (x, y, alpha) => {
        const px = Math.floor(((x - STACK_BOX.x) * width) / STACK_BOX.width);
        const py = Math.floor(((y - STACK_BOX.y) * height) / STACK_BOX.height);
        data[(py * width + px) * 4 + 3] = alpha;
      };
      mark(0, 0, 255);
      mark(0, -25.8, 255);
      mark(20.2, 30.2, 89);
      return { data };
    });

    expect(renderer.hitTest(-100, -100)).toBe(0);
    expect(ctx.getImageData).not.toHaveBeenCalled();
    expect(hit(a, 0, 0)).toBe(1);
    expect(hit(b, 0, 0)).toBe(2);
    expect(ctx.getImageData).toHaveBeenCalledOnce();
    expect(hit(c, 0, -25.8)).toBe(3);
    expect(hit(c, 20.2, 30.2)).toBe(0);
    expect(hit(c, -22, 0)).toBe(0);
    expect(ctx.getImageData).toHaveBeenCalledTimes(2);
  });

  it.each(['dice', 'number'])('hits the round count itself in %s view', mode => {
    mount(mode);
    renderer.setScale(0.8, 1.1);
    ctx.getImageData = vi.fn((x, y, w, h) => ({ data: new Uint8Array(w * h * 4) }));
    const r = COUNTER_ART.radius;
    counters().forEach((counter, i) => {
      const hit = (x, y) =>
        renderer.hitTest(counter.x + counter.scale.x * x, counter.y + counter.scale.y * y);
      expect(hit(0, 0)).toBe(i + 1);
      expect(hit(r - 0.5, 0)).toBe(i + 1);
      expect(hit(0, 0.5 - r)).toBe(i + 1);
      expect(hit(r * 0.8, r * 0.8)).toBe(0);
    });
  });

  it('repaints only on a palette change and frees both textures and sources', () => {
    mount();
    const [stack] = stacks();
    const [counter] = counters();
    const originals = [stack.texture, counter.texture];
    const sources = originals.map(texture => texture.source);
    renderer.setDiceDisplayMode('number');
    renderer.drawAll(state, geometry);
    expect(counter.texture).toBe(originals[1]);
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
    renderer.setColorBlindMode(true);
    renderer.drawAll(state, geometry);
    expect([...originals, ...sources].every(resource => resource.destroyed)).toBe(true);
    expect(ctx.fillText).toHaveBeenCalledTimes(4);
    const last = counter.texture;
    renderer.destroy();
    expect(counter.destroyed).toBe(true);
    expect(last.destroyed).toBe(true);
  });

  it('bounds the cache across repeated matches with every possible stack', () => {
    const all = PLAYER_COLORS.flatMap((color, owner) =>
      Array.from({ length: MAX_DICE }, (_, i) => ({ owner, dice: i + 1, size: 8 }))
    );
    mount();
    for (let pass = 0; pass < 2; pass++) {
      for (const area of all) renderer.drawAll({ areas: [null, area] }, geometry);
    }
    renderer.drawAll({ areas: [null, { ...all[0], owner: 8 }, { ...all[0], owner: 9 }] }, geometry);
    expect(ctx.fillText).toHaveBeenCalledTimes(PLAYER_COLORS.length * MAX_DICE);
    // 1 + 2 + … + 8 dice for each seat.
    expect(ctx.drawImage).toHaveBeenCalledTimes(PLAYER_COLORS.length * 36);
  });
});

describe('responsive board pieces', () => {
  const phone = { width: 366, height: 510 };
  const landscape = { width: 590, height: 228 };

  it('drops the dice on small screens, keeping the same counts at a larger size', () => {
    mount();
    const [dice] = stacks();
    const [counter] = counters();
    const { texture } = counter;
    const size = counter.scale.x;
    for (const viewport of [phone, landscape]) {
      renderer.setScale(1, 1, viewport);
      expect(stacks()).toEqual([null, null, null]);
      expect(dice.destroyed).toBe(true);
      expect(counter.texture).toBe(texture);
      expect(counter.scale.x).toBeGreaterThan(size);
      expect(counter.x).toBe(geometry[1].center.x);
      renderer.setScale(1, 1, desktop);
      expect(stacks().every(Boolean)).toBe(true);
      expect(counter.scale.x).toBe(size);
    }
    expect(ctx.drawImage).toHaveBeenCalledTimes(11);
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });

  it.each([
    [560, 340, true],
    [559, 340, false],
    [560, 339, false],
  ])('shows dice in a %i × %i map slot: %s', (width, height, dice) => {
    mount();
    renderer.setScale(1, 1, { width, height });
    expect(stacks().every(Boolean)).toBe(dice);
  });

  it('never requests the dice artwork for a phone or the number view', () => {
    renderer = new DiceRenderer(new Container());
    renderer.setScale(1, 1, phone, bounds);
    renderer.drawAll(state, geometry);
    renderer.setDiceDisplayMode('number');
    renderer.setScale(1, 1, desktop);
    expect(Image).not.toHaveBeenCalled();
    renderer.setDiceDisplayMode('dice');
    expect(Image).toHaveBeenCalledOnce();
  });

  it('keeps the number view through resize and returns to dice on demand', () => {
    mount('number');
    const [first] = counters();
    const { texture } = first;
    renderer.setScale(0.4, 0.55, phone);
    renderer.setScale(1, 1, desktop);
    expect(first.texture).toBe(texture);
    expect(ctx.drawImage).not.toHaveBeenCalled();
    renderer.setDiceDisplayMode('dice');
    expect(ctx.drawImage).toHaveBeenCalledTimes(11);
    expect(counters()[0]).toBe(first);
  });

  it('uses counts on the whole board when a narrow land makes stacks too small', () => {
    mount();
    const narrow = [null, land(60, 76, 12), ...geometry.slice(2)];
    renderer.drawAll(state, narrow);
    expect(stacks()).toEqual([null, null, null]);
    expect(new Set(counters().map(s => s.scale.x)).size).toBe(1);
    renderer.setScale(3, 3, desktop);
    expect(renderer._plan.width).toBeGreaterThanOrEqual(MIN_STACK_WIDTH);
    expect(stacks().every(Boolean)).toBe(true);
  });

  it('keeps all piles in proportion on stretched maps and reuses their textures', () => {
    mount();
    const sprites = stacks();
    const previous = sprites.map(sprite => sprite.texture);
    const plan = renderer._plan;
    renderer.setScale(0.74, 0.96, desktop);
    expect(renderer._plan).not.toBe(plan);
    const { width } = renderer._plan;
    for (const [i, sprite] of sprites.entries()) {
      expect(sprite.texture).toBe(previous[i]);
      const art = stackArt(state.areas[i + 1].dice, 0, false);
      expect(sprite.scale.x * art.unit * 0.74).toBeCloseTo(width);
      expect(sprite.scale.y * art.unit * 0.96).toBeCloseTo(width);
      const spot = counterSpot(art);
      expect(counters()[i].scale.x * art.unit * 0.74).toBeCloseTo(width * spot.scale);
      expect(counters()[i].scale.y * art.unit * 0.96).toBeCloseTo(width * spot.scale);
    }
  });

  it('keeps distinct hit masks for partial rear columns', () => {
    const game = structuredClone(state);
    game.areas[1].dice = 5;
    game.areas[2].dice = 7;
    mount();
    const [first, second] = stacks();
    renderer.drawAll(game, geometry);
    ctx.getImageData = vi.fn((_x, _y, w, h) => ({ data: new Uint8Array(w * h * 4).fill(255) }));
    expect(renderer.hitTest(first.x, first.y)).toBe(1);
    expect(renderer.hitTest(second.x, second.y)).toBe(2);
    expect(ctx.getImageData).toHaveBeenCalledTimes(2);
  });

  it('paints each arrangement of the rear column separately', () => {
    mount();
    const game = structuredClone(state);
    for (const id of [1, 2]) game.areas[id].dice = 8;
    renderer._plan.bases[2].index = 3;
    renderer.drawAll(game, geometry);
    const [first, second] = stacks();
    expect(first.texture).not.toBe(second.texture);
    const rear = art => art.tiles[0];
    expect(rear(stackArt(8, 0, false, 3))).not.toEqual(rear(stackArt(8, 0, false, 0)));
  });

  it('shows counts while loading and paints only the latest position and palette on arrival', () => {
    sheet.complete = false;
    mount();
    expect(ctx.drawImage).not.toHaveBeenCalled();
    expect(stacks()).toEqual([null, null, null]);
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
    renderer.setColorBlindMode(true);
    const next = structuredClone(state);
    next.areas[1].dice = 6;
    next.areas[1].owner = 1;
    renderer.drawAll(next, geometry);
    sheet.complete = true;
    sheet.onload();
    expect(ctx.drawImage).toHaveBeenCalledTimes(6 + 3 + 8);
    expect(ctx.drawImage.mock.calls[0].slice(0, 5)).toEqual([sheet, 128, 128, 128, 128]);
    expect(stacks().every(Boolean)).toBe(true);
  });

  it('keeps plain counts when the artwork fails and disconnects callbacks on teardown', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    sheet.naturalWidth = 0;
    mount();
    sheet.onerror();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Using numbers'));
    expect(ctx.drawImage).not.toHaveBeenCalled();
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
    renderer.destroy();
    expect(sheet.onload).toBeNull();
    expect(sheet.onerror).toBeNull();
  });
});

describe('dice artwork retries', () => {
  let sheets;
  let now;
  let warn;

  beforeEach(() => {
    sheets = [];
    now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'Image',
      vi.fn(() => {
        const image = { complete: false, naturalWidth: 0 };
        sheets.push(image);
        return image;
      })
    );
  });

  function fail(image) {
    image.complete = true;
    image.onerror();
  }

  it('retries a failed sheet on a later draw and leaves number mode once it arrives', () => {
    mount();
    expect(sheets).toHaveLength(1);
    const [first] = sheets;
    fail(first);
    expect(first.onload).toBeNull();
    expect(first.onerror).toBeNull();
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('Will retry'));

    // Draws during the pause keep the numbers without a new request.
    renderer.drawAll(state, geometry);
    expect(sheets).toHaveLength(1);

    now += 2000;
    renderer.drawAll(state, geometry);
    expect(sheets).toHaveLength(2);
    // An in-flight retry is not duplicated by further draws.
    renderer.drawAll(state, geometry);
    expect(sheets).toHaveLength(2);
    expect(ctx.drawImage).not.toHaveBeenCalled();

    const [, second] = sheets;
    expect(stacks()).toEqual([null, null, null]);
    second.complete = true;
    second.naturalWidth = 1024;
    second.onload();
    expect(stacks().every(Boolean)).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalled();
    expect(ctx.drawImage.mock.calls[0][0]).toBe(second);
  });

  it('retries after a style change away from numbers', () => {
    mount('number');
    expect(sheets).toHaveLength(0);
    renderer.setDiceDisplayMode('dice');
    renderer.drawAll(state, geometry);
    fail(sheets[0]);
    now += 2000;
    renderer.setDiceDisplayMode('number');
    renderer.setDiceDisplayMode('dice');
    renderer.drawAll(state, geometry);
    expect(sheets).toHaveLength(2);
  });

  it('stops requesting after the capped number of failures', () => {
    mount();
    for (let attempt = 1; attempt <= 3; attempt++) {
      expect(sheets).toHaveLength(attempt);
      fail(sheets.at(-1));
      now += 60_000;
      renderer.drawAll(state, geometry);
    }
    expect(sheets).toHaveLength(3);
    expect(warn).toHaveBeenLastCalledWith(expect.not.stringContaining('Will retry'));
    renderer.setDiceDisplayMode('number');
    renderer.setDiceDisplayMode('dice');
    now += 60_000;
    renderer.drawAll(state, geometry);
    expect(sheets).toHaveLength(3);
    expect(ctx.drawImage).not.toHaveBeenCalled();
    expect(ctx.fillText).toHaveBeenCalled();
  });

  it('makes one request per draw even when the error fires synchronously', () => {
    vi.stubGlobal(
      'Image',
      vi.fn(() => {
        const image = { complete: false, naturalWidth: 0 };
        Object.defineProperty(image, 'src', {
          set() {
            this.complete = true;
            this.onerror();
          },
        });
        sheets.push(image);
        return image;
      })
    );
    mount();
    expect(sheets).toHaveLength(1);
    renderer.drawAll(state, geometry);
    renderer.setScale(0.8, 0.8, desktop, bounds);
    expect(sheets).toHaveLength(1);
    expect(ctx.fillText).toHaveBeenCalled();
  });
});

describe('dice numeral font loading', () => {
  it('upgrades fallback text in place after the font arrives', async () => {
    document.fonts = { load: () => Promise.resolve([{}]) };
    mount();
    const [first] = counters();
    const before = first.texture;
    const update = vi.spyOn(before.source, 'update');
    expect(ctx.font).toContain('bold');
    await Promise.resolve();
    expect(ctx.font).toContain('Lilita One');
    expect(first.texture).toBe(before);
    expect(update).toHaveBeenCalledOnce();
    expect(ctx.fillText).toHaveBeenCalledTimes(4);
  });

  it('does not touch destroyed resources if the font loads after teardown', async () => {
    document.fonts = { load: () => Promise.resolve([{}]) };
    mount();
    renderer.destroy();
    await Promise.resolve();
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });

  it('keeps legible fallback text if the font fails to load', async () => {
    const error = new Error('font unavailable');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    document.fonts = { load: () => Promise.reject(error) };
    mount();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('system font'), error);
    expect(ctx.font).toContain('bold');
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });
});
