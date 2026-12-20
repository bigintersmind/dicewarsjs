// @vitest-environment jsdom
/**
 * Exercise real Pixi objects and resource lifetimes. Only the bitmap painter is
 * stubbed because jsdom has no CanvasRenderingContext2D or image decoder.
 */
import { Container } from 'pixi.js';
import { DiceRenderer } from '../../src/renderer/DiceRenderer.js';
import { STACK_BOX, stackArt } from '../../src/renderer/stackArt.js';
import { MAX_DICE } from '../../src/engine/constants.js';
import { PLAYER_COLORS } from '../../src/renderer/constants.js';

const state = {
  grid: { width: 8, height: 7 },
  areas: [
    null,
    { centerCell: 0, owner: 0, dice: 3, size: 7 },
    { centerCell: 15, owner: 0, dice: 3, size: 10 },
    { centerCell: 24, owner: 2, dice: 8, size: 9 },
  ],
};
const centers = [null, { x: 25, y: 10 }, { x: 165, y: 25 }, { x: 60, y: 110 }];

let renderer;
let ctx;
let fonts;
let sheet;

beforeEach(() => {
  fonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  ctx = {
    setTransform() {},
    clearRect() {},
    beginPath() {},
    moveTo() {},
    arc() {},
    ellipse() {},
    drawImage: vi.fn(),
    transform: vi.fn(),
    fill() {},
    stroke() {},
    strokeText: vi.fn(),
    fillText: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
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

function mount(mode = 'dice') {
  renderer = new DiceRenderer(new Container());
  renderer.setDiceDisplayMode(mode);
  renderer.drawAll(state, centers);
  return renderer.container.children;
}

describe('DiceRenderer', () => {
  it('paints each unique owner/count once and leaves unchanged sprites alone', () => {
    const [first, second, third] = mount('angled');
    expect(first.texture).toBe(second.texture);
    expect(first.texture).not.toBe(third.texture);
    expect(ctx.fillText.mock.calls.map(call => call[0])).toEqual(['3', '8']);

    renderer.drawAll(state, centers);
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
    const next = structuredClone(state);
    next.areas[1].dice = 1;
    renderer.drawAll(next, centers);
    expect(renderer.container.children).toEqual([first, second, third]);
    expect(first.texture).not.toBe(second.texture);
    expect(ctx.fillText).toHaveBeenCalledTimes(3);
    expect(ctx.fillText).toHaveBeenLastCalledWith('1', expect.any(Number), expect.any(Number));

    next.areas[1].owner = 2;
    next.areas[1].dice = 8;
    renderer.drawAll(next, centers);
    expect(first.texture).toBe(third.texture);
    expect(ctx.fillText).toHaveBeenCalledTimes(3);
  });

  it('falls back to true hex centers including the odd row offset', () => {
    const [first, second] = mount();
    expect(first.position.x).toBe(25);
    expect(second.position.y).toBe(25);
    renderer.drawAll(state);
    expect(first.position.x).toBe(13.5);
    expect(first.position.y).toBe(9);
    expect(second.position.x).toBe(216);
    expect(second.position.y).toBe(27);
  });

  it('releases stale sprites on smaller maps and skips unowned, empty and water areas', () => {
    const sprites = [...mount()];
    const partial = structuredClone(state);
    partial.areas[1].size = 0;
    partial.areas[2].owner = -1;
    partial.areas.pop();
    renderer.drawAll(partial, centers);
    expect(renderer.container.children).toHaveLength(0);
    expect(sprites.every(sprite => sprite.destroyed)).toBe(true);
    partial.areas[1].size = 10;
    partial.areas[1].dice = 0;
    renderer.drawAll(partial, centers);
    expect(renderer.container.children).toHaveLength(0);
  });

  it('dims only pieces outside the group and preserves it across repaints', () => {
    const sprites = mount();
    renderer.setGroup([1, 3]);
    expect(sprites.map(sprite => sprite.alpha)).toEqual([1, 0.46, 1]);
    renderer.drawAll({ ...state, areas: [null] });
    renderer.drawAll(state, centers);
    expect(sprites.map(sprite => sprite.alpha)).toEqual([1, 0.46, 1]);
    renderer.setGroup(null);
    expect(sprites.map(sprite => sprite.alpha)).toEqual([1, 1, 1]);
  });

  it('preserves the center and aspect ratio at non-uniform zoom, without repainting', () => {
    const [first] = mount('angled');
    const { unit } = stackArt(3, 0, false, 'angled');
    renderer.setScale(0.38, 0.52);
    expect(first.scale.x * 0.38 * unit).toBeCloseTo(20);
    expect(first.scale.y * 0.52 * unit).toBeCloseTo(20);
    expect(first.position.x).toBe(25);
    expect(first.position.y).toBe(10);
    renderer.setScale(0);
    expect(first.scale.x * 0.38 * unit).toBeCloseTo(20);
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });

  it('fits nearby tall stacks without shrinking the rest of the board', () => {
    const [first, second, third] = mount();
    const tall = structuredClone(state);
    tall.areas[1].dice = 8;
    renderer.drawAll(tall, [null, centers[1], centers[2], { x: 25, y: 58 }]);
    expect(first.scale.y * stackArt(8, 0, false, 'stacks').height).toBeLessThan(48);
    expect(first.scale.y).toBeCloseTo(third.scale.y);
    expect(second.scale.y * stackArt(3, 0, false, 'stacks').unit).toBeCloseTo(24);
  });

  it('hits the painted silhouette after scaling, excluding shadows and padding', () => {
    const [first, second, tall] = mount();
    renderer.setScale(0.38, 0.52);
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
    expect(hit(first, 0, 0)).toBe(1);
    expect(hit(second, 0, 0)).toBe(2);
    expect(ctx.getImageData).toHaveBeenCalledOnce();
    expect(hit(tall, 0, -25.8)).toBe(3);
    expect(hit(tall, 20.2, 30.2)).toBe(0);
    expect(hit(tall, -22, 0)).toBe(0);
    expect(ctx.getImageData).toHaveBeenCalledTimes(2);

    renderer.setDiceDisplayMode('number');
    renderer.drawAll(state, centers);
    expect(hit(first, 0, 0)).toBe(1);
    expect(ctx.getImageData).toHaveBeenCalledTimes(3);
  });

  it('repaints only on actual display changes and frees both textures and sources', () => {
    const [first] = mount('angled');
    const original = first.texture;
    const source = first.texture.source;
    renderer.setDiceDisplayMode('number');
    renderer.drawAll(state, centers);
    expect(original.destroyed).toBe(true);
    expect(source.destroyed).toBe(true);
    const badge = first.texture;
    expect(ctx.fillText).toHaveBeenCalledTimes(4);
    renderer.setDiceDisplayMode('number');
    renderer.drawAll(state, centers);
    expect(first.texture).toBe(badge);
    renderer.setColorBlindMode(true);
    renderer.drawAll(state, centers);
    expect(badge.destroyed).toBe(true);
    expect(ctx.fillText).toHaveBeenCalledTimes(6);
    const last = first.texture;
    renderer.destroy();
    expect(first.destroyed).toBe(true);
    expect(last.destroyed).toBe(true);
  });

  it('bounds the cache across repeated matches with every possible stack', () => {
    const all = PLAYER_COLORS.flatMap((color, owner) =>
      Array.from({ length: MAX_DICE }, (_, i) => ({ owner, dice: i + 1, size: 8, centerCell: 0 }))
    );
    for (let pass = 0; pass < 2; pass++) {
      if (!pass) mount('face-on');
      for (const area of all) renderer.drawAll({ areas: [null, area] }, centers);
    }
    renderer.drawAll({ areas: [null, { ...all[0], owner: 8 }, { ...all[0], owner: 9 }] }, centers);
    expect(ctx.fillText).toHaveBeenCalledTimes(PLAYER_COLORS.length * MAX_DICE);
  });
});

describe('responsive board pieces', () => {
  const desktop = { width: 760, height: 460 };
  const phone = { width: 366, height: 510 };
  const landscape = { width: 590, height: 228 };

  it('switches on the available CSS space, including resize with unchanged zoom', () => {
    const [first, , third] = mount();
    const original = first.texture;
    expect(ctx.drawImage).toHaveBeenCalledTimes(3 + 8);
    expect(ctx.fillText).not.toHaveBeenCalled();
    renderer.setScale(1, 1, phone);
    expect(original.destroyed).toBe(true);
    expect(ctx.fillText.mock.calls.map(call => call[0])).toEqual(['3', '8']);
    const angled = third.texture;
    renderer.setScale(0.5, 0.7, landscape);
    expect(third.texture).toBe(angled);
    renderer.setScale(0.5, 0.7, desktop);
    expect(angled.destroyed).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalledTimes(11 + 2 + 11);
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });

  it.each(['stacks', 'angled', 'face-on', 'number'])(
    'keeps a manual %s choice through resize and returns to Auto on demand',
    mode => {
      const [first] = mount(mode);
      const texture = first.texture;
      renderer.setScale(0.4, 0.55, phone);
      renderer.setScale(1, 1, desktop);
      expect(first.texture).toBe(texture);
      expect(ctx.drawImage).toHaveBeenCalledTimes(
        mode === 'stacks' ? 11 : mode === 'number' ? 0 : 2
      );
      expect(ctx.fillText).toHaveBeenCalledTimes(mode === 'stacks' ? 0 : 2);
      if (mode === 'number') expect(Image).not.toHaveBeenCalled();
      renderer.setDiceDisplayMode('dice');
      renderer.drawAll(state, centers);
      expect(first.texture === texture).toBe(mode === 'stacks');
      expect(ctx.drawImage.mock.calls.at(-1)[2]).toBe(0);
    }
  );

  it('fits both columns horizontally, including the change from four to five', () => {
    const [left, right] = mount();
    const game = structuredClone(state);
    const pair = [null, centers[1], { x: 58, y: 10 }, centers[3]];
    game.areas[1].dice = game.areas[2].dice = 4;
    renderer.drawAll(game, pair);
    const single = left.scale.x;
    game.areas[1].dice = game.areas[2].dice = 5;
    renderer.drawAll(game, pair);
    expect(left.scale.x).toBeLessThan(single);
    expect(left.scale.x).toBe(right.scale.x);
    expect(left.scale.x * stackArt(5, 0, false, 'stacks').width).toBeLessThan(33);
  });

  it('fits a tall stack at an outer edge without reducing all the pieces', () => {
    const [first, second] = mount();
    renderer.setScale(1, 1, desktop, { left: 0, top: -12, width: 220, height: 200 });
    expect((first.scale.y * stackArt(3, 0, false, 'stacks').height) / 2).toBeLessThanOrEqual(22);
    expect(second.scale.y).toBeGreaterThan(first.scale.y);
  });

  it('keeps distinct hit masks for partial rear columns and drops stale masks on a style change', () => {
    const game = structuredClone(state);
    game.areas[1].dice = 5;
    game.areas[2].dice = 7;
    const [first, second] = mount();
    renderer.drawAll(game, centers);
    ctx.getImageData = vi.fn((_x, _y, w, h) => ({ data: new Uint8Array(w * h * 4).fill(255) }));
    expect(renderer.hitTest(first.x, first.y)).toBe(1);
    expect(renderer.hitTest(second.x, second.y)).toBe(2);
    expect(ctx.getImageData).toHaveBeenCalledTimes(2);
    renderer.setScale(0.5, 0.5, phone);
    expect(renderer.hitTest(first.x, first.y)).toBe(1);
    expect(ctx.getImageData).toHaveBeenCalledTimes(3);
  });

  it('shows counts while loading and paints only the latest position, style and palette on arrival', () => {
    sheet.complete = false;
    const [first] = mount();
    const original = first.texture;
    expect(ctx.drawImage).not.toHaveBeenCalled();
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
    renderer.setDiceDisplayMode('face-on');
    renderer.setColorBlindMode(true);
    const next = structuredClone(state);
    next.areas[1].dice = 6;
    next.areas[1].owner = 1;
    renderer.drawAll(next, centers);
    sheet.complete = true;
    sheet.onload();
    expect(original.destroyed).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalledTimes(3);
    expect(ctx.drawImage.mock.calls[0].slice(0, 5)).toEqual([sheet, 128, 640, 128, 128]);
    expect(ctx.fillText.mock.calls.slice(-3).map(call => call[0])).toEqual(['6', '3', '8']);
    expect(ctx.transform).toHaveBeenLastCalledWith(1, 0, 0, 1, 0, expect.any(Number));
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

describe('dice numeral font loading', () => {
  it('upgrades fallback text in place after the font arrives', async () => {
    document.fonts = { load: () => Promise.resolve([{}]) };
    const [first] = mount('angled');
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
    mount('angled');
    renderer.destroy();
    await Promise.resolve();
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });

  it('keeps legible fallback text if the font fails to load', async () => {
    const error = new Error('font unavailable');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    document.fonts = { load: () => Promise.reject(error) };
    mount('angled');
    await Promise.resolve();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('system font'), error);
    expect(ctx.font).toContain('bold');
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });
});
