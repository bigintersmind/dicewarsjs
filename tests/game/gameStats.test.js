import { reportGameStats, STAT_MODES } from '../../src/game/gameStats.js';
import { createGameController } from '../../src/controller/GameController.js';
import { createGameStore } from '../../src/store/GameStore.js';
import { DIFFICULTY_MODES } from '../../src/ai/difficultyModes.js';
import { playDailyGame } from '../server/dailyReplayFixture.js';

const URL = 'https://stats.example';

function reporter() {
  const fetch = vi.fn(async () => ({}));
  const counted = () => fetch.mock.calls.map(([url]) => url.replace(`${URL}/`, ''));
  return { fetch, counted, onStore: store => reportGameStats(store, `${URL}/`, fetch) };
}

function setup() {
  const report = reporter();
  const store = createGameStore({ preferences: { reducedMotion: 'on' } });
  const renderer = { initialized: true, drawMap() {}, update() {} };
  report.onStore(store);
  return { ...report, store, controller: createGameController(store, renderer, null) };
}

describe('game stats', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('has a name for every difficulty the game can send', () => {
    expect(STAT_MODES).toEqual([...Object.keys(DIFFICULTY_MODES), 'custom', 'daily']);
  });

  it('counts a won game once at each end', async () => {
    const { onStore, counted } = reporter();
    await playDailyGame({ onStore });
    expect(counted()).toEqual(['started/daily', 'won/daily']);
  });

  it('counts a loss at elimination and ignores watching the bots finish', async () => {
    const { onStore, counted } = reporter();
    await playDailyGame({ margin: 3, spectateToEnd: true, onStore });
    expect(counted()).toEqual(['started/daily', 'lost/daily']);
  });

  it('counts a game only once it leaves the preview, then counts quitting it', async () => {
    const { store, controller, counted } = setup();
    await controller.startNewGame({ playerCount: 2, spectator: false, difficulty: 'epic' });
    await controller.rejectMap();
    expect(counted()).toEqual([]);
    controller.acceptMap();
    controller.openQuitConfirm();
    controller.goToTitle();
    expect(store.getState().screen).toBe('title');
    expect(counted()).toEqual(['started/epic', 'quit/epic']);
  });

  it('counts AI vs AI apart from games people play', async () => {
    const { controller, counted } = setup();
    await controller.startNewGame({ playerCount: 2, spectator: true });
    controller.acceptMap();
    controller.goToTitle();
    expect(counted()).toEqual(['watched/standard']);
  });

  it('counts a turn-limit draw, and does not call a crash a quit', () => {
    const { store, counted } = setup();
    const gameState = { winner: null };
    store.setState({ screen: 'playing', gameState });
    store.setState({ screen: 'gameOver', gameState, gameOverReason: 'turnLimit' });
    store.setState({ screen: 'playing' });
    store.setState({ screen: 'title', error: 'An error occurred.' });
    expect(counted()).toEqual(['drawn/standard']);
  });

  it('sends no credentials and survives a blocked request', async () => {
    const { store, fetch } = setup();
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    store.setState({ screen: 'mapPreview' });
    store.setState({ screen: 'playing' });
    await vi.runAllTimersAsync();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`${URL}/started/standard`, {
      method: 'POST',
      mode: 'no-cors',
      credentials: 'omit',
      keepalive: true,
    });
  });

  it.each([undefined, ''])('does nothing without a URL (%j)', url => {
    const store = createGameStore();
    const subscribe = vi.spyOn(store, 'subscribe');
    reportGameStats(store, url);
    expect(subscribe).not.toHaveBeenCalled();
  });
});
