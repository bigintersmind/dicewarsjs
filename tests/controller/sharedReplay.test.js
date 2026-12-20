import { createGameStore } from '../../src/store/GameStore.js';
import { createGameController } from '../../src/controller/GameController.js';
import { openSharedReplay, sharedReplayLink } from '../../src/controller/sharedReplay.js';
import { createGame } from '../../src/engine/GameRunner.js';
import { createReplayFromState, serializeReplay } from '../../src/arena/replayFormat.js';
import { MAP_SIZE_PRESETS } from '../../src/utils/config.js';
import leaderboard from '../fixtures/replays/leaderboard-replay-v1.json';

function boot(hash) {
  const store = createGameStore();
  const controller = createGameController(store);
  const location = new URL('https://example.test/dicewarsjs/?source=test');
  location.hash = hash;
  const history = { state: { id: 1 }, replaceState: vi.fn() };
  openSharedReplay(store, controller, { location, history });
  return { store, controller, history, location };
}

const link = replay => `#replay=${serializeReplay(replay)}`;

describe('shared replay links', () => {
  it('opens a 10-player v1 recording, then removes only its fragment on Back', () => {
    const { store, controller, history } = boot(link(leaderboard));
    expect(store.getState().screen).toBe('replay');
    expect(store.getState().currentReplay).toEqual(leaderboard);
    store.setState({ settingsOpen: true });
    expect(history.replaceState).not.toHaveBeenCalled();
    controller.goBackFromReplay();
    expect(store.getState().screen).toBe('title');
    expect(history.replaceState).toHaveBeenCalledWith({ id: 1 }, '', '/dicewarsjs/?source=test');
    controller.goToArena();
    expect(history.replaceState).toHaveBeenCalledTimes(1);
  });

  it.each(Object.keys(MAP_SIZE_PRESETS))(
    'round-trips %s game links, luck and player names',
    size => {
      const game = createGame({
        ...MAP_SIZE_PRESETS[size],
        playerCount: 2,
        seed: 1820,
        handicap: { playerId: 0, level: 2 },
      });
      const replay = createReplayFromState(game, { bots: ['You', 'Δ ♛'] });
      const url = sharedReplayLink(replay, new URL('https://example.test/dicewarsjs/?query=local'));
      expect(url.startsWith('https://example.test/dicewarsjs/#replay=')).toBe(true);
      const { store, controller, location, history } = boot(new URL(url).hash);
      expect(store.getState().currentReplay).toEqual(replay);
      location.hash = '#unrelated';
      controller.goBackFromReplay();
      expect(history.replaceState).not.toHaveBeenCalled();
    }
  );

  it.each(['', '#settings'])('leaves an unrelated URL %s alone', hash => {
    const { store, history } = boot(hash);
    expect(store.getState()).toMatchObject({ screen: 'title', currentReplay: null, error: null });
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it.each([
    ['unknown version', { version: 120 }],
    ['excessive dimensions', { config: { ...leaderboard.config, mapHeight: 500000 } }],
    ['bad seat count', { config: { ...leaderboard.config, playerCount: -1 } }],
    ['missing seed', { config: { ...leaderboard.config, seed: null } }],
    ['excessive dice', { config: { ...leaderboard.config, dicePerArea: 999999 } }],
    ['wrong name type', { metadata: { ...leaderboard.metadata, bots: [{}] } }],
    ['invalid date', { metadata: { ...leaderboard.metadata, timestamp: {} } }],
    ['invalid winner', { metadata: { ...leaderboard.metadata, winner: 100 } }],
    ['unsupported action', { actions: [{ type: 'OTHER' }] }],
    ['impossible attack', { actions: [{ type: 'ATTACK', from: 999, to: 1 }] }],
    [
      'illegal handicap',
      { version: 2, config: { ...leaderboard.config, handicap: { playerId: -1, level: 5 } } },
    ],
  ])('rejects %s without leaving setup', (_, changes) => {
    const { store, history } = boot(link({ ...leaderboard, ...changes }));
    expect(store.getState()).toMatchObject({
      screen: 'title',
      currentReplay: null,
      error: expect.stringContaining('invalid'),
    });
    expect(history.replaceState).toHaveBeenCalledOnce();
  });

  it('retains the competition display hint for shared bot matches', () => {
    const metadata = { ...leaderboard.metadata, competition: true };
    const { store } = boot(link({ ...leaderboard, metadata }));
    expect(store.getState().currentReplay.metadata).toEqual(metadata);
  });

  it('derives the winner from the final board, preserving the arena turn count', () => {
    const { store } = boot(
      link({
        ...leaderboard,
        metadata: { ...leaderboard.metadata, winner: (leaderboard.metadata.winner + 1) % 10 },
      })
    );
    expect(store.getState().currentReplay.metadata).toEqual(leaderboard.metadata);
  });

  it('drops unrelated fields from a copied handicap', () => {
    const replay = {
      ...leaderboard,
      version: 2,
      config: { ...leaderboard.config, handicap: { playerId: 1, level: 1, extra: 'ignored' } },
      actions: [],
    };
    const { store } = boot(link(replay));
    expect(store.getState().currentReplay.config.handicap).toEqual({ playerId: 1, level: 1 });
  });

  it('bounds both encoded input length and replay work', () => {
    for (const replay of [
      { ...leaderboard, actions: Array(10001).fill({ type: 'END_TURN' }) },
      { ...leaderboard, metadata: { bots: ['x'.repeat(1024 * 1024)] } },
    ]) {
      expect(sharedReplayLink(replay, new URL('https://example.test/'))).toBeNull();
      expect(boot(link(replay)).store.getState().error).toContain('invalid');
    }
  });

  it('reports a truncated share URL in setup', () => {
    expect(boot('#replay=???').store.getState().error).toContain('incomplete');
  });
});
