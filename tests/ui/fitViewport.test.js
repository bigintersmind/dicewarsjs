// @vitest-environment jsdom
import { fitViewport } from '../../src/ui/fitViewport.js';

describe('phone viewport sizing', () => {
  const height = root => root.style.getPropertyValue('--dw-visible-height');

  it('fits a shorter visible area and follows the browser bar without a window resize', () => {
    const root = document.createElement('div');
    const viewport = Object.assign(new EventTarget(), { height: 837 });
    const view = Object.assign(new EventTarget(), { innerHeight: 956, visualViewport: viewport });
    const detach = fitViewport(root, view);
    expect(height(root)).toBe('837px');

    viewport.height = 715.5;
    viewport.dispatchEvent(new Event('resize'));
    expect(height(root)).toBe('715.5px');
    viewport.height = 956;
    viewport.dispatchEvent(new Event('resize'));
    expect(height(root)).toBe('956px');

    // A rotation can change the canvas height before the visual viewport.
    view.innerHeight = 380;
    view.dispatchEvent(new Event('resize'));
    expect(height(root)).toBe('380px');
    view.innerHeight = 0;
    view.dispatchEvent(new Event('resize'));
    expect(height(root)).toBe('380px');

    view.innerHeight = 812;
    view.dispatchEvent(new Event('pageshow'));
    expect(height(root)).toBe('812px');
    detach();
    for (const target of [view, viewport]) target.dispatchEvent(new Event('resize'));
    view.dispatchEvent(new Event('pageshow'));
    expect(height(root)).toBe('');
  });

  it('follows window height in a web view without the Visual Viewport API', () => {
    const root = document.createElement('div');
    const view = Object.assign(new EventTarget(), { innerHeight: 640 });
    const detach = fitViewport(root, view);
    expect(height(root)).toBe('640px');
    view.innerHeight = 320;
    view.dispatchEvent(new Event('resize'));
    expect(height(root)).toBe('320px');
    detach();
  });
});
