// @vitest-environment jsdom
import { h, render } from 'preact';
import { StackIcon } from '../../src/ui/StackIcon.jsx';
import { COUNTER_ART, sheetURL, stackColors } from '../../src/renderer/stackArt.js';

function mount(props) {
  const host = document.createElement('div');
  render(h(StackIcon, props), host);
  return host.querySelector('svg');
}

it.each([
  [1, 4, false, 0],
  [7, 8, true, 1],
  [9, 5, true, 1],
])(
  'shows the dice and count together for seat %i and count %i (color-blind %s)',
  (owner, count, colorBlind, row) => {
    const svg = mount({ count, owner, colorBlind });
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.hasAttribute('width')).toBe(false);
    expect(svg.hasAttribute('height')).toBe(false);
    const tiles = [...svg.querySelectorAll('image')];
    expect(tiles).toHaveLength(count);
    expect(svg.querySelectorAll('ellipse')).toHaveLength(count > 4 ? 2 : 1);
    for (const tile of tiles) {
      expect(tile.getAttribute('href')).toBe(sheetURL);
      expect(tile.parentNode.getAttribute('viewBox')).toBe(`${owner % 8} ${row} 1 1`);
    }
    expect(svg.querySelector('text').textContent).toBe(String(count));
    expect(svg.querySelector('circle').getAttribute('stroke')).toBe(
      stackColors(owner, colorBlind).top
    );
  }
);

it('shows the same count alone in number mode', () => {
  const svg = mount({ count: 5, owner: 0, mode: 'number' });
  expect(svg.querySelector('image')).toBeNull();
  expect(svg.querySelector('ellipse')).toBeNull();
  expect(svg.querySelector('circle').getAttribute('fill')).toBe(COUNTER_ART.fill);
  expect(svg.textContent).toBe('5');
});
