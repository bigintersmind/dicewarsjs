// @vitest-environment jsdom
/**
 * Exercise real Pixi objects and resource lifetimes. Only the bitmap painter is
 * stubbed because jsdom has no CanvasRenderingContext2D or Path2D.
 */
import { Container } from 'pixi.js';
import { DiceRenderer } from '../../src/renderer/DiceRenderer.js';
import { STACK_BOX, STACK_FACE_WIDTH, stackHeight } from '../../src/renderer/stackArt.js';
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

beforeEach(() => {
  fonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  ctx = {
    setTransform() {},
    clearRect() {},
    save() {},
    translate() {},
    fill() {},
    stroke() {},
    restore() {},
    strokeText: vi.fn(),
    fillText: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
  vi.stubGlobal('Path2D', class {});
});

afterEach(() => {
  if (!renderer.container.destroyed) renderer.destroy();
  if (fonts) Object.defineProperty(document, 'fonts', fonts);
  else delete document.fonts;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount() {
  renderer = new DiceRenderer(new Container());
  renderer.drawAll(state, centers);
  return renderer.container.children;
}

describe('DiceRenderer', () => {
  it('paints each unique owner/count once and leaves unchanged sprites alone', () => {
    const [first, second, third] = mount();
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
    const [first] = mount();
    renderer.setScale(0.38, 0.52);
    expect(first.scale.x * 0.38 * STACK_FACE_WIDTH).toBeCloseTo(19);
    expect(first.scale.y * 0.52 * STACK_FACE_WIDTH).toBeCloseTo(19);
    expect(first.position.x).toBe(25);
    expect(first.position.y).toBe(10);
    renderer.setScale(0);
    expect(first.scale.x * 0.38 * STACK_FACE_WIDTH).toBeCloseTo(19);
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
  });

  it('fits nearby tall stacks without shrinking the rest of the board', () => {
    const [first, second, third] = mount();
    const tall = structuredClone(state);
    tall.areas[1].dice = 8;
    renderer.drawAll(tall, [null, centers[1], centers[2], { x: 25, y: 58 }]);
    expect(first.scale.y * stackHeight(8)).toBeLessThan(48);
    expect(first.scale.y).toBeCloseTo(third.scale.y);
    expect(second.scale.y * STACK_FACE_WIDTH).toBeCloseTo(34);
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
    const [first] = mount();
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
      if (!pass) mount();
      for (const area of all) renderer.drawAll({ areas: [null, area] }, centers);
    }
    expect(ctx.fillText).toHaveBeenCalledTimes(PLAYER_COLORS.length * MAX_DICE);
  });
});

describe('dice numeral font loading', () => {
  it('upgrades fallback text in place after the font arrives', async () => {
    document.fonts = { load: () => Promise.resolve([{}]) };
    const [first] = mount();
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
