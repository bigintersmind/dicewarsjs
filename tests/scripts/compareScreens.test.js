import { changedArea } from '../../scripts/lib/picture-diff.mjs';
import { pickShots } from '../../scripts/lib/screens.mjs';
import { runScript } from '../helpers/script.js';

it('finds pixels that changed by a single step and the box around them', () => {
  const width = 5;
  const before = new Uint32Array(width * 4).fill(0xff332211);
  const after = before.slice();
  after[1 * width + 3] += 0x000001;
  after[2 * width + 1] += 0x010000;

  expect(changedArea(before, after, width)).toEqual({
    pixels: 2,
    left: 1,
    top: 1,
    right: 4,
    bottom: 3,
  });
  expect(changedArea(before, before.slice(), width).pixels).toBe(0);
});

it('narrows the screens by every kind of name it is given', () => {
  const names = only => pickShots(only).map(shot => shot.name);
  expect(names('light,quit,phone,board')).toEqual(['board-phone-light', 'quit-phone-light']);
  expect(names('phone')).toEqual(names().filter(name => name.includes('-phone-')));
  expect(names()).toContain('home-desktop-dark');
});

// Both stop before opening Chrome, which the machine running the tests may not have.
it.each([
  [['--only', 'board,lobby'], 'No screen, size or look is called "lobby"'],
  [['--base', 'no-such-branch'], "Couldn't find no-such-branch"],
])('rejects %j', (args, message) => {
  expect(runScript('compare-screens', args, 1).stderr).toContain(message);
});
