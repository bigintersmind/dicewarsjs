// @vitest-environment jsdom
import { h, render } from 'preact';
import { StackIcon } from '../../src/ui/StackIcon.jsx';
import { stackColors } from '../../src/renderer/stackArt.js';

it('renders a decorative stack with the same count and colors as the board', () => {
  const host = document.createElement('div');
  for (const [owner, count, colorBlind] of [
    [1, 4, false],
    [7, 8, true],
    [3, 1, true],
  ]) {
    render(h(StackIcon, { count, owner, colorBlind }), host);
    const { top, front, ink } = stackColors(owner, colorBlind);
    const svg = host.querySelector('svg');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.hasAttribute('width')).toBe(false);
    expect(svg.hasAttribute('height')).toBe(false);
    expect(svg.querySelector('text').textContent).toBe(String(count));
    expect(svg.querySelector('text').getAttribute('stroke')).toBe(ink);
    expect(svg.querySelectorAll(`path[fill="${front}"]`)).toHaveLength(count);
    expect(svg.querySelector(`path[fill="${top}"]`)).toBeTruthy();
  }
  render(null, host);
});
