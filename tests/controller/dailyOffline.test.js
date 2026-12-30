// @vitest-environment jsdom
// DailyConquest.test.js mocks the bot loader, so this needs its own file.
import { createGameController } from '../../src/controller/GameController.js';
import { createGameStore } from '../../src/store/GameStore.js';

it('starts the daily if the connection drops on the title screen', async () => {
  // The imports above are the first download. Fetching Balanced from here on would fail.
  vi.doMock('../../src/ai/ai_default.js', () => {
    throw new Error('offline');
  });
  const store = createGameStore();
  const renderer = { initialized: true, drawMap() {}, update() {} };
  await createGameController(store, renderer).startDailyGame('2027-01-01');
  expect(store.getState()).toMatchObject({ screen: 'mapPreview', aiLoadWarnings: [] });
});
