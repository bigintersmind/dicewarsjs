// @vitest-environment jsdom
import { act } from 'preact/test-utils';
import { click, uiHost } from './fixtures.js';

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
    const preview = [...host.querySelectorAll('button')].find(b =>
      b.textContent.includes('Preview map')
    );
    click(preview);
    click(preview);
    expect(alert()).toBe(shown);
    expect(host.textContent).toContain('New game');
  } finally {
    error.mockRestore();
    document.getElementById('pixi-canvas')?.remove();
  }
});
