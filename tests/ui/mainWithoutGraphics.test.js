// @vitest-environment jsdom
import { act } from 'preact/test-utils';
import { click, uiHost } from './fixtures.js';
import { mockDialogs } from '../helpers/dialog.js';

vi.mock('../../src/renderer/GameRenderer.js', () => ({
  GameRenderer: class {
    async init() {
      throw new Error('no WebGL');
    }
  },
}));
vi.mock('../../src/audio/SoundManager.js', () => ({
  createSoundManager: () => ({ play() {} }),
}));

const host = uiHost();
mockDialogs();

it('keeps the WebGL explanation when the player tries to start anyway', async () => {
  host.id = 'app';
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await act(async () => {
      document.body.prepend(Object.assign(document.createElement('canvas'), { id: 'pixi-canvas' }));
      await import('../../src/main.jsx');
    });
    const alert = () => host.querySelector('[role=alert]').textContent;
    await vi.waitFor(() => expect(alert()).toContain('may not support WebGL'));
    const shown = alert();
    const button = name =>
      [...host.querySelectorAll('button')].find(b => b.textContent.includes(name));
    const preview = button('Preview map');
    const playDaily = () => {
      click(host.querySelector('.daily-tile'));
      click(button('Play daily'));
    };
    for (const press of [() => click(preview), () => click(preview), playDaily]) {
      const before = host.querySelector('[role=alert]');
      press();
      expect(alert()).toBe(shown);
      // Only a new node makes a screen reader speak the same text again.
      expect(host.querySelector('[role=alert]')).not.toBe(before);
    }
    expect(host.textContent).toContain('New game');
  } finally {
    error.mockRestore();
    document.getElementById('pixi-canvas')?.remove();
  }
});
