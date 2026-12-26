// @vitest-environment jsdom
import { createGameController, MAX_GAME_TURNS } from '../../src/controller/GameController.js';
import { createGameStore } from '../../src/store/GameStore.js';
import { dailyIdForDate } from '../../src/game/dailyChallenge.js';
import { readDailyRecord, saveDailySubmission } from '../../src/store/dailyRecords.js';
import {
  DAILY_PENDING_KEY,
  readDailyPending,
  saveDailyPending,
} from '../../src/store/dailyPending.js';
import { getAIImplementation } from '../../src/ai/aiConfig.js';
import { createInitialState, getValidMoves } from '../../src/engine/index.js';
import { createMatchJournal } from '../../src/game/matchJournal.js';
import { RESCORE_DATE } from '../../src/store/dailyRescore.js';

vi.mock('../../src/ai/aiConfig.js', async original => ({
  ...(await original()),
  getAIImplementation: vi.fn(async () => () => 0),
}));

const date = '2026-09-07';
const recordForToday = () => readDailyRecord(dailyIdForDate(date)).record;

// Exercise the real leaderboard client, supplying only the build URL and transport.
const leaderboard = vi.hoisted(() => ({ url: 'https://leaderboard.example', fetch: null }));
vi.mock('../../src/game/dailyLeaderboard.js', async original => {
  const actual = await original();
  return {
    ...actual,
    isLeaderboardEnabled: () => actual.isLeaderboardEnabled(leaderboard.url),
    submitDailyResult: (result, options) =>
      actual.submitDailyResult(result, {
        url: leaderboard.url,
        fetch: leaderboard.fetch,
        ...options,
      }),
  };
});

function respondWith({ status = 200, body = {} } = {}) {
  return vi.fn(async () => ({
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  }));
}

function setup(overrides) {
  const store = createGameStore({
    preferences: { reducedMotion: 'on', boardHints: 'on' },
    ...overrides,
  });
  const renderer = {
    initialized: true,
    drawMap() {},
    update() {},
    battle: { async play() {}, cancel() {} },
  };
  return { store, controller: createGameController(store, renderer, null) };
}

async function humanAttack(store, controller, move = getValidMoves(store.getState().gameState)[0]) {
  controller.handleTerritoryClick(move.from);
  controller.handleTerritoryClick(move.to);
  expect(store.getState().attackPreview).toMatchObject({ from: move.from, to: move.to });
  await controller.confirmAttack();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-07T12:00:00Z'));
  localStorage.clear();
  leaderboard.url = 'https://leaderboard.example';
  leaderboard.fetch = respondWith();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
});

describe('Daily Conquest controller with the real engine', () => {
  // Eight dice against one makes the next capture decisive. Keep the real
  // map, turn order and RNG so only the chosen player's position changes.
  function decisivePosition(store, attacker) {
    const { config, areas, grid, turnOrder, rngState } = store.getState().gameState;
    const source = areas.find(a => a.size && a.neighborAreaIds.length);
    const from = source.id;
    const to = source.neighborAreaIds[0];
    const position = areas.map(a => {
      if (a.id === from) return { ...a, owner: attacker, dice: 8 };
      if (a.id === to) return { ...a, owner: 1 - attacker, dice: 1 };
      // With a human win there is just one opponent left. For an early loss,
      // the surviving bots must still be able to keep playing.
      if (!a.size) return a;
      return { ...a, owner: attacker === 0 ? 0 : a.owner || 2 };
    });
    const initial = createInitialState(config, { grid, areas: position }, turnOrder, rngState);
    const gameState = { ...initial, currentPlayerIndex: turnOrder.indexOf(attacker) };
    store.setState({ gameState, matchJournal: createMatchJournal(gameState, 0) });
    return { from, to };
  }

  async function winCurrentGame(store, controller) {
    const move = decisivePosition(store, 0);
    store.setState({ screen: 'playing', awaitingInput: 'selectFrom' });
    await humanAttack(store, controller, move);
  }

  async function finishedDaily() {
    const game = setup();
    await game.controller.startDailyGame(date);
    await winCurrentGame(game.store, game.controller);
    return game;
  }

  describe('on the day the leaderboard opened', () => {
    const id = dailyIdForDate(RESCORE_DATE);
    const record = () => readDailyRecord(id).record;
    beforeEach(() => vi.setSystemTime(new Date(`${RESCORE_DATE}T12:00:00Z`)));

    async function play({ store, controller } = setup()) {
      await controller.startDailyGame(RESCORE_DATE);
      const { practice } = store.getState().dailyChallenge;
      await winCurrentGame(store, controller);
      return { store, controller, practice };
    }

    /** A run scored while the build had no leaderboard, so no replay was kept. */
    async function finishedBeforeLaunch() {
      leaderboard.url = '';
      await play();
      leaderboard.url = 'https://leaderboard.example';
      expect(record().official).toMatchObject({ submission: null });
      expect(readDailyPending()).toBeNull();
    }

    it('replaces an early run once, with one that can be posted', async () => {
      await finishedBeforeLaunch();
      const early = record().official.at;
      vi.setSystemTime(new Date(`${RESCORE_DATE}T13:00:00Z`));

      const { store, practice } = await play();
      expect(practice).toBe(false);
      expect(store.getState().dailyResult).toMatchObject({ official: true, streak: 1 });
      const replaced = record();
      expect(replaced.official.at).not.toBe(early);
      expect(replaced.practice).toBe(0);
      expect(readDailyPending().date).toBe(RESCORE_DATE);

      // The new run is saved for posting, so it stands.
      const again = await play();
      expect(again.practice).toBe(true);
      expect(record()).toEqual({ ...replaced, practice: 1 });
    });

    it('keeps the early result until the new run finishes', async () => {
      await finishedBeforeLaunch();
      const before = record();
      const { controller } = setup();
      await controller.startDailyGame(RESCORE_DATE);
      controller.goToTitle();
      expect(record()).toEqual(before);
    });

    it('leaves a posted run alone, even if it was posted during the new one', async () => {
      await finishedBeforeLaunch();
      const { store, controller } = setup();
      await controller.startDailyGame(RESCORE_DATE);
      expect(store.getState().dailyChallenge.practice).toBe(false);
      const posted = saveDailySubmission(id, { name: 'ACE', rank: 1 }).record;
      await winCurrentGame(store, controller);
      expect(store.getState().dailyResult.official).toBe(false);
      expect(record()).toEqual({ ...posted, practice: 1 });
      expect((await play()).practice).toBe(true);
    });

    it('lets another tab’s replacement stand', async () => {
      await finishedBeforeLaunch();
      const { store, controller } = setup();
      await controller.startDailyGame(RESCORE_DATE);
      await play();
      const { official } = record();
      await winCurrentGame(store, controller);
      expect(store.getState().dailyResult.official).toBe(false);
      expect(record()).toEqual({ official, practice: 1 });
    });

    it('does not reopen any other board', async () => {
      const next = '2026-12-27';
      vi.setSystemTime(new Date(`${next}T12:00:00Z`));
      leaderboard.url = '';
      const first = setup();
      await first.controller.startDailyGame(next);
      await winCurrentGame(first.store, first.controller);
      leaderboard.url = 'https://leaderboard.example';
      const { store, controller } = setup();
      await controller.startDailyGame(next);
      expect(store.getState().dailyChallenge.practice).toBe(true);
    });
  });

  it('counts a winning partial turn and scores the attempt from the resolved human attack', async () => {
    const { store } = await finishedDaily();
    expect(store.getState()).toMatchObject({
      screen: 'gameOver',
      matchJournal: { won: true, turns: 1, attacks: 1, captures: 1 },
      dailyResult: {
        available: true,
        official: true,
        streak: 1,
        // This attempt's own numbers, so nothing downstream has to rebuild
        // them from the record or from the terminal game state.
        outcome: { won: true, drew: false, turns: 1, attacks: 1, captures: 1 },
      },
    });
    const record = recordForToday();
    expect(record).toMatchObject({
      practice: 0,
      official: { won: true, turns: 1, attacks: 1, captures: 1, submission: null },
    });
    // Submission uses the live replay. Keep the local result small.
    expect(record.official).not.toHaveProperty('replay');
    expect(store.getState().currentReplay).toMatchObject({ actions: expect.any(Array) });
  });

  it('counts a human turn once per turn, across the AI cycle in between', async () => {
    const { store, controller } = setup();
    await controller.startDailyGame(date);
    const state = store.getState().gameState;
    store.setState({
      gameState: { ...state, currentPlayerIndex: state.turnOrder.indexOf(0) },
      screen: 'playing',
      awaitingInput: 'selectFrom',
    });

    await humanAttack(store, controller);
    expect(store.getState().matchJournal).toMatchObject({ turns: 1, attacks: 1 });

    // A second attack in the SAME turn is another attack, not another turn.
    await humanAttack(store, controller);
    expect(store.getState().matchJournal).toMatchObject({ turns: 1, attacks: 2 });

    controller.endHumanTurn();
    await vi.advanceTimersByTimeAsync(2000); // the three AI seats pass
    expect(
      store.getState().gameState.turnOrder[store.getState().gameState.currentPlayerIndex]
    ).toBe(0);

    await humanAttack(store, controller);
    expect(store.getState().matchJournal).toMatchObject({ turns: 2, attacks: 3 });
    expect(store.getState().screen).toBe('playing');
  });

  it('freezes an early elimination and does not count spectating to a draw as another attempt', async () => {
    let attack;
    getAIImplementation.mockResolvedValueOnce(game => {
      if (!attack) return 0;
      game.area_from = attack.from;
      game.area_to = attack.to;
      attack = null;
      return 1;
    });
    const { store, controller } = setup();
    await controller.startDailyGame(date);
    attack = decisivePosition(store, 1);
    controller.acceptMap();
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState()).toMatchObject({
      screen: 'gameOver',
      humanEliminated: true,
      matchJournal: { finished: true, won: false, turns: 0 },
      dailyResult: { official: true, available: true, outcome: { won: false, drew: false } },
    });
    // A loss by elimination is the most common daily result. It must carry the
    // game-so-far replay so it can be posted and re-verified like a win or a draw.
    expect(store.getState().currentReplay).toMatchObject({ actions: expect.any(Array) });
    // The saved copy and the card must post these moves whatever the bots do next,
    // or a retry would add a second row to the board.
    const { replay } = store.getState().dailyResult;
    expect(readDailyPending()).toEqual({ date, replay });
    const frozen = store.getState().matchJournal;
    const frozenOutcome = store.getState().dailyResult.outcome;
    store.setState({
      gameState: { ...store.getState().gameState, turnsTaken: MAX_GAME_TURNS - 1 },
    });
    await controller.startSpectate();
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.getState()).toMatchObject({ screen: 'gameOver', gameOverReason: 'turnLimit' });
    expect(store.getState().matchJournal).toBe(frozen);
    expect(recordForToday().practice).toBe(0);

    // The player lost even though the bots eventually drew.
    expect(store.getState().dailyResult.outcome).toEqual(frozenOutcome);
    expect(store.getState().dailyResult.outcome.drew).toBe(false);
    expect(store.getState().dailyResult.outcome.won).toBe(false);

    expect(store.getState().currentReplay.actions.length).toBeGreaterThan(replay.actions.length);
    expect(readDailyPending()).toEqual({ date, replay });
    leaderboard.fetch = respondWith({ body: { accepted: true } });
    await controller.submitDailyScore('Ada');
    expect(JSON.parse(leaderboard.fetch.mock.calls[0][1].body).replay).toEqual(replay);
  });

  it('uses the canonical fair setup, refuses a reroll out loud, and preserves Custom preferences', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const config = {
      playerCount: 8,
      mapSize: 'large',
      difficulty: 'custom',
      luck: 2,
      aiAssignments: [null, 'ai_conqueror'],
    };
    const { store, controller } = setup({ config });
    await controller.startDailyGame(date);
    const first = store.getState().gameState;
    expect(first.config).toMatchObject({
      playerCount: 4,
      mapWidth: 20,
      mapHeight: 24,
      handicap: null,
    });
    expect(store.getState().config).toEqual(config);
    expect(store.getState().playerNames).toHaveLength(4);
    expect(getAIImplementation.mock.calls.map(([id]) => id)).toEqual([
      'ai_default',
      'ai_default',
      'ai_default',
    ]);
    expect(store.getState().dailyChallenge).toMatchObject({ date: '2026-09-07', practice: false });

    await controller.rejectMap();
    expect(store.getState().gameState).toBe(first);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('daily boards cannot be rerolled'));

    controller.goToTitle();
    expect(store.getState()).toMatchObject({
      config,
      dailyChallenge: null,
      dailyResult: null,
      matchJournal: null,
      noValidMoves: false,
    });
    await controller.startDailyGame(date);
    expect(store.getState().gameState).toEqual(first);
  });

  it('scores the first attempt only: a retry is practice, played straight from the result screen', async () => {
    const { store, controller } = await finishedDaily();
    const official = recordForToday().official;
    expect(store.getState().dailyResult.official).toBe(true);

    await controller.retryGame();
    expect(store.getState()).toMatchObject({
      screen: 'playing', // PRACTICE AGAIN goes back to the board, not the preview
      dailyChallenge: { date: '2026-09-07', practice: true },
      dailyResult: null,
      matchJournal: { turns: 0, attacks: 0, finished: false },
      currentReplay: null,
    });

    await winCurrentGame(store, controller);
    expect(store.getState()).toMatchObject({
      screen: 'gameOver',
      dailyResult: { official: false, available: true, record: { practice: 1 } },
    });
    expect(recordForToday().official).toEqual(official);
  });

  it('retries yesterday’s board after midnight and resets the finished journal', async () => {
    const { store, controller } = setup();
    await controller.startDailyGame(date);
    const first = store.getState().gameState;
    store.setState({
      screen: 'gameOver',
      matchJournal: { finished: true },
      currentReplay: { old: true },
    });
    vi.setSystemTime(new Date('2026-09-08T03:00:00Z'));
    await controller.retryGame();
    expect(store.getState().gameState.config.seed).toBe(first.config.seed);
    expect(store.getState().dailyChallenge.date).toBe('2026-09-07');
    expect(store.getState().matchJournal).toMatchObject({ turns: 0, attacks: 0, finished: false });
    expect(store.getState().currentReplay).toBeNull();
    expect(store.getState().screen).toBe('playing');
  });

  it('ordinary retries use the accepted rerolled map, keep the luck and lineup, and skip the preview', async () => {
    const { store, controller } = setup();
    await controller.startNewGame({
      playerCount: 2,
      spectator: false,
      mapSize: 'small',
      difficulty: 'custom',
      luck: 2,
      aiAssignments: [null, 'ai_default'],
    });
    const firstSeed = store.getState().gameState.config.seed;
    store.setState({ matchJournal: { finished: true, turns: 9 } });
    await controller.rejectMap();
    // NEW MAP is a new game for the report as well as the board.
    expect(store.getState().matchJournal).toMatchObject({ turns: 0, finished: false });
    const accepted = store.getState().gameState;
    expect(accepted.config.seed).not.toBe(firstSeed);

    store.setState({ screen: 'gameOver' });
    await controller.retryGame();
    expect(store.getState().gameState.config.seed).toBe(accepted.config.seed);
    expect(store.getState().gameState.config.handicap).toEqual({ playerId: 0, level: 2 });
    expect(store.getState()).toMatchObject({ screen: 'playing', dailyChallenge: null });
  });

  it('records a draw only once, using human turns, and replay navigation does not add attempts', async () => {
    const { store, controller } = setup();
    await controller.startDailyGame(date);
    const daily = store.getState().dailyChallenge;
    const state = store.getState().gameState;
    store.setState({
      gameState: {
        ...state,
        currentPlayerIndex: state.turnOrder.indexOf(0),
        turnsTaken: MAX_GAME_TURNS - 1,
      },
      screen: 'playing',
      awaitingInput: 'selectFrom',
    });
    controller.endHumanTurn();
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.getState()).toMatchObject({
      screen: 'gameOver',
      gameOverReason: 'turnLimit',
      matchJournal: { finished: true, turns: 1 },
    });
    // The stored result tells a draw apart from an elimination for the title card.
    expect(readDailyRecord(daily.id).record.official).toMatchObject({
      won: false,
      drew: true,
      turns: 1,
    });
    // A player who was still alive at the cap really did draw — the case that
    // makes `outcome.drew` false for the eliminated spectator meaningful.
    expect(store.getState().dailyResult.outcome).toEqual({
      won: false,
      drew: true,
      turns: 1,
      attacks: 0,
      captures: 0,
    });
    controller.viewGameReplay();
    controller.goBackFromReplay();
    expect(readDailyRecord(daily.id).record.practice).toBe(0);
    controller.goToTitle();
  });

  it('reaches the game-over screen even when the browser refuses to store the result', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { store, controller } = setup();
    await controller.startDailyGame(date);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    await winCurrentGame(store, controller);
    expect(store.getState()).toMatchObject({
      screen: 'gameOver',
      matchJournal: { won: true, finished: true },
      dailyResult: { available: false, official: true, record: null, streak: 0 },
    });
    expect(readDailyPending()).toBeNull();
    // The result card still has its own outcome, even without a saved record.
    expect(store.getState().dailyResult.outcome).toEqual({
      won: true,
      drew: false,
      turns: 1,
      attacks: 1,
      captures: 1,
    });
    expect(warn).toHaveBeenCalled();
  });

  it('keeps the record and streak when only the replay does not fit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { setItem } = Storage.prototype;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === DAILY_PENDING_KEY) throw new Error('QuotaExceededError');
      return setItem.call(this, key, value);
    });
    const { store, controller } = await finishedDaily();
    expect(store.getState().dailyResult).toMatchObject({ available: true, streak: 1 });
    expect(recordForToday().official.won).toBe(true);
    expect(readDailyPending()).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    // The card can still post from memory.
    leaderboard.fetch = respondWith({ body: { accepted: true, rank: 2 } });
    await expect(controller.submitDailyScore('Ada')).resolves.toEqual({ name: 'Ada', rank: 2 });
  });

  it('keeps no replay when the build has no leaderboard', async () => {
    leaderboard.url = null;
    await finishedDaily();
    expect(recordForToday().official.won).toBe(true);
    expect(localStorage.getItem(DAILY_PENDING_KEY)).toBeNull();
  });

  it('demotes to practice when another tab scored the board first', async () => {
    // Both tabs begin with an official attempt. Only the first finish may be posted.
    const tabA = setup();
    const tabB = setup();
    await tabA.controller.startDailyGame(date);
    await tabB.controller.startDailyGame(date);
    // Both were told they were playing the scored attempt.
    expect(tabA.store.getState().dailyChallenge.practice).toBe(false);
    expect(tabB.store.getState().dailyChallenge.practice).toBe(false);

    await winCurrentGame(tabA.store, tabA.controller);
    expect(tabA.store.getState().dailyResult).toMatchObject({ official: true, available: true });
    // The tab that won the race keeps the flag it started with.
    expect(tabA.store.getState().dailyChallenge.practice).toBe(false);
    const scored = recordForToday().official;
    const pending = localStorage.getItem(DAILY_PENDING_KEY);
    expect(pending).not.toBeNull();

    vi.setSystemTime(new Date('2026-09-07T12:01:00Z')); // a distinct replay timestamp
    await winCurrentGame(tabB.store, tabB.controller);
    const late = tabB.store.getState().dailyResult;
    expect(late.official).toBe(false);
    // Counted as the practice run it turned out to be...
    expect(late.record.practice).toBe(1);
    // ...and tab A's scored attempt is untouched.
    expect(late.record.official).toEqual(scored);
    // ...as is the replay kept for posting it.
    expect(localStorage.getItem(DAILY_PENDING_KEY)).toBe(pending);
    // The card still shows tab B's OWN game, not the record it did not write.
    expect(late.outcome).toMatchObject({ won: true, turns: 1 });
    // Both header and result must report this as practice.
    expect(tabB.store.getState().dailyChallenge.practice).toBe(true);

    // And a practice run has no standing to post.
    await expect(tabB.controller.submitDailyScore('Ivan')).rejects.toMatchObject({
      code: 'not_submittable',
    });
  });

  it('warns instead of silently doing nothing when there is no game to retry', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { store, controller } = setup();
    // The card always offers RETRY, so a no-op has to be findable in the log.
    store.setState({ screen: 'gameOver' });
    expect(await controller.retryGame()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('retryGame ignored'));
    expect(store.getState().screen).toBe('gameOver');
  });

  it('does not count an abandoned attempt or create a human journal for spectator games', async () => {
    const { store, controller } = setup();
    await controller.startDailyGame(date);
    controller.goToTitle();
    expect(recordForToday()).toBeNull();
    await controller.startNewGame({
      playerCount: 2,
      spectator: true,
      aiAssignments: [null, 'ai_default'],
    });
    expect(store.getState()).toMatchObject({ matchJournal: null, dailyChallenge: null });
  });

  it.each(['resolve', 'reject'])(
    'ignores late bot loads (%s) after leaving a daily game',
    async outcome => {
      const pending = Promise.withResolvers();
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { store, controller } = setup();
      getAIImplementation.mockReturnValueOnce(pending.promise);
      const loading = controller.startDailyGame(date);
      controller.goToTitle();
      const title = store.getState();
      if (outcome === 'reject') {
        getAIImplementation.mockRejectedValueOnce(new Error('offline'));
        pending.reject(new Error('offline'));
      } else pending.resolve(() => 0);
      await loading;
      expect(store.getState()).toBe(title);
      expect(title).toMatchObject({
        screen: 'title',
        gameState: null,
        dailyChallenge: null,
        error: null,
      });
      expect(error).toHaveBeenCalledTimes(outcome === 'reject' ? 1 : 0);
    }
  );

  it('reports an impossible date and clears the previous daily result', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, controller } = await finishedDaily();
    await controller.startDailyGame('2026-02-30');
    expect(store.getState()).toMatchObject({
      screen: 'title',
      dailyChallenge: null,
      dailyResult: null,
      matchJournal: null,
      gameState: null,
      noValidMoves: false,
      error: expect.stringMatching(/daily board/),
    });
    expect(error).toHaveBeenCalledOnce();
  });

  it('prompts only a human with no attacks left, independently of board hints', async () => {
    const { store, controller } = setup();
    await controller.startDailyGame(date);
    const state = store.getState().gameState;
    const live = { ...state, currentPlayerIndex: state.turnOrder.indexOf(0) };
    const areas = live.areas.map(a => (a.size && a.owner === 0 ? { ...a, dice: 1 } : a));
    const stuck = { ...live, areas };
    expect(getValidMoves(stuck)).toHaveLength(0);
    for (const boardHints of ['on', 'off']) {
      store.setState({
        screen: 'playing',
        gameState: stuck,
        preferences: { boardHints },
        humanPlayerIndex: 0,
        awaitingInput: 'selectFrom',
      });
      controller.refreshCandidateHighlights();
      expect(store.getState()).toMatchObject({
        noValidMoves: true,
        candidateAreas: boardHints === 'on' ? [] : null,
      });
      for (const patch of [
        { gameState: live },
        {
          gameState: { ...stuck, currentPlayerIndex: state.turnOrder.indexOf(1) },
          awaitingInput: null,
        },
        { gameState: stuck, awaitingInput: 'selectFrom', humanPlayerIndex: null },
      ]) {
        store.setState({ noValidMoves: true, ...patch });
        controller.refreshCandidateHighlights();
        expect(store.getState().noValidMoves).toBe(false);
      }
    }
  });

  describe('submitDailyScore', () => {
    const posted = {
      accepted: true,
      won: true,
      turns: 1,
      rank: 4,
      totals: { finished: 12, won: 5 },
    };

    it('posts the replay, stores the rank, and returns the server’s answer', async () => {
      const { store, controller } = await finishedDaily();
      leaderboard.fetch = respondWith({ status: 201, body: posted });

      const { replay } = store.getState().dailyResult;
      expect(readDailyPending()).toEqual({ date, replay });
      await expect(controller.submitDailyScore('  Ada  ')).resolves.toEqual({
        name: 'Ada',
        rank: 4,
      });
      const [url, init] = leaderboard.fetch.mock.calls[0];
      expect(url).toBe('https://leaderboard.example/daily/2026-09-07/results');
      expect(JSON.parse(init.body)).toMatchObject({ version: 1, name: 'Ada' });
      expect(JSON.parse(init.body).replay).toEqual(replay);
      expect(localStorage.getItem(DAILY_PENDING_KEY)).toBeNull();

      const submission = { name: 'Ada', rank: 4 };
      expect(store.getState().dailyResult.record.official.submission).toEqual(submission);
      expect(recordForToday().official.submission).toEqual(submission);
    });

    it('stores a late submission against its original board without changing the next result', async () => {
      const { store, controller } = await finishedDaily();
      const pending = Promise.withResolvers();
      leaderboard.fetch = vi.fn(() => pending.promise);
      const submission = controller.submitDailyScore('Ada');
      vi.setSystemTime(new Date('2026-09-08T12:00:00Z'));
      await controller.startDailyGame('2026-09-08');
      await winCurrentGame(store, controller);
      const next = store.getState().dailyResult;
      pending.resolve(await respondWith({ body: posted })());
      await submission;
      expect(recordForToday().official.submission).toEqual({ name: 'Ada', rank: 4 });
      expect(store.getState().dailyResult).toBe(next);
      expect(next.record.official.submission).toBeNull();
      // The newer run is still waiting for its own post.
      expect(readDailyPending()).toEqual({ date: '2026-09-08', replay: next.replay });
    });

    it('refuses an unusable name before any request', async () => {
      const { controller } = await finishedDaily();
      await expect(controller.submitDailyScore('   ')).rejects.toMatchObject({
        code: 'name_rejected',
        message: expect.stringContaining('1-16'),
      });
      expect(leaderboard.fetch).not.toHaveBeenCalled();
    });

    it('refuses to submit a practice run, or a result there is no replay for', async () => {
      const { store, controller } = await finishedDaily();
      store.setState({ dailyResult: { ...store.getState().dailyResult, official: false } });
      await expect(controller.submitDailyScore('Ada')).rejects.toMatchObject({
        code: 'not_submittable',
      });

      store.setState({
        dailyResult: { ...store.getState().dailyResult, official: true, replay: null },
      });
      await expect(controller.submitDailyScore('Ada')).rejects.toMatchObject({
        code: 'not_submittable',
      });
      expect(leaderboard.fetch).not.toHaveBeenCalled();
    });

    it('surfaces a rejected or unreachable leaderboard, leaving the record unsubmitted', async () => {
      const { store, controller } = await finishedDaily();

      leaderboard.fetch = respondWith({ status: 400, body: { error: 'wrong_board' } });
      await expect(controller.submitDailyScore('Ada')).rejects.toMatchObject({
        code: 'wrong_board',
      });

      leaderboard.fetch = vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      });
      await expect(controller.submitDailyScore('Ada')).rejects.toMatchObject({ code: 'network' });

      expect(recordForToday().official.submission).toBeNull();
      expect(store.getState().dailyResult.record.official.submission).toBeNull();
    });

    it.each([
      ['name_blocked', 400],
      ['forbidden', 403],
      ['not_found', 404],
      ['rate_limited', 429],
      ['server_error', 500],
      ['unavailable', 503],
      ['network', 0],
    ])('keeps the run for later after %s', async (code, status) => {
      const { store, controller } = await finishedDaily();
      leaderboard.fetch = status
        ? respondWith({ status, body: { error: code } })
        : vi.fn(async () => Promise.reject(new TypeError('Failed to fetch')));
      const { replay } = store.getState().dailyResult;
      await expect(controller.submitDailyScore('Ada')).rejects.toMatchObject({ code });
      expect(readDailyPending()).toEqual({ date, replay });
      expect(store.getState().dailyResult.postRefused).toBeUndefined();
    });

    it.each([
      'wrong_board',
      'unverifiable',
      'not_finished',
      'date_closed',
      'invalid_body',
      'duplicate',
    ])('stops offering the run after %s', async code => {
      const { store, controller } = await finishedDaily();
      leaderboard.fetch = respondWith({ status: 400, body: { error: code } });
      await expect(controller.submitDailyScore('Ada')).rejects.toMatchObject({ code });
      expect(localStorage.getItem(DAILY_PENDING_KEY)).toBeNull();
      expect(store.getState().dailyResult.postRefused).toBe(true);
      expect(recordForToday().official.submission).toBeNull();
    });

    it('rejects as disabled when the build has no leaderboard configured', async () => {
      const { controller } = await finishedDaily();
      leaderboard.url = null;
      await expect(controller.submitDailyScore('Ada')).rejects.toMatchObject({ code: 'disabled' });
      expect(leaderboard.fetch).not.toHaveBeenCalled();
    });
  });

  describe('submitPendingScore', () => {
    const accepted = { status: 201, body: { accepted: true, won: true, rank: 4 } };
    const adaPost = { name: 'Ada', rank: 4 };

    // Finish a scored game, close its tab and come back to the title.
    async function pendingRun() {
      const { controller, store } = await finishedDaily();
      const { replay } = store.getState().dailyResult;
      controller.goToTitle();
      return { ...setup(), pending: readDailyPending(), replay };
    }

    it('posts yesterday’s run to its own board after a failed attempt', async () => {
      const { controller, pending, replay } = await pendingRun();
      vi.setSystemTime(new Date('2026-09-08T09:00:00Z'));
      leaderboard.fetch = respondWith({ status: 503, body: { error: 'unavailable' } });
      await expect(controller.submitPendingScore(pending, 'Ada')).rejects.toMatchObject({
        code: 'unavailable',
      });
      expect(readDailyPending()).toEqual(pending);

      leaderboard.fetch = respondWith(accepted);
      await expect(controller.submitPendingScore(pending, ' Ada ')).resolves.toEqual(adaPost);
      const [url, init] = leaderboard.fetch.mock.calls[0];
      expect(url).toBe('https://leaderboard.example/daily/2026-09-07/results');
      expect(JSON.parse(init.body)).toEqual({ version: 1, name: 'Ada', replay });
      expect(recordForToday().official.submission).toEqual(adaPost);
      expect(readDailyPending()).toBeNull();
    });

    it('settles its own board when a new game is scored during the request', async () => {
      const { store, controller, pending } = await pendingRun();
      const reply = Promise.withResolvers();
      leaderboard.fetch = vi.fn(() => reply.promise);
      const posting = controller.submitPendingScore(pending, 'Ada');
      vi.setSystemTime(new Date('2026-09-08T09:00:00Z'));
      await controller.startDailyGame('2026-09-08');
      await winCurrentGame(store, controller);
      const next = store.getState().dailyResult;
      reply.resolve(await respondWith(accepted)());
      await expect(posting).resolves.toEqual(adaPost);
      expect(recordForToday().official.submission).toEqual(adaPost);
      expect(store.getState().dailyResult).toBe(next);
      expect(readDailyRecord(dailyIdForDate('2026-09-08')).record.official.submission).toBeNull();
      expect(readDailyPending()).toEqual({ date: '2026-09-08', replay: next.replay });
    });

    it.each(['before', 'during'])(
      'adopts a post that another tab made %s the request',
      async when => {
        const { controller, pending } = await pendingRun();
        const theirs = { name: 'Bea', rank: 2 };
        const postElsewhere = () => saveDailySubmission(dailyIdForDate(date), theirs);
        leaderboard.fetch = vi.fn(async () => {
          postElsewhere();
          return respondWith({ status: 400, body: { error: 'duplicate' } })();
        });
        if (when === 'before') postElsewhere();
        await expect(controller.submitPendingScore(pending, 'Ada')).resolves.toEqual(theirs);
        expect(leaderboard.fetch).toHaveBeenCalledTimes(when === 'before' ? 0 : 1);
        expect(recordForToday().official.submission).toEqual(theirs);
        expect(readDailyPending()).toBeNull();
      }
    );

    it('checks the name first and leaves a run from another board in place', async () => {
      const { controller, pending } = await pendingRun();
      await expect(controller.submitPendingScore(pending, '')).rejects.toMatchObject({
        code: 'name_rejected',
      });
      expect(leaderboard.fetch).not.toHaveBeenCalled();
      expect(readDailyPending()).toEqual(pending);

      vi.setSystemTime(new Date('2026-09-08T09:00:00Z'));
      const { controller: other, store } = setup();
      await other.startDailyGame('2026-09-08');
      saveDailyPending({
        date: '2026-09-08',
        replay: { config: store.getState().gameState.config, actions: [{ type: 'END_TURN' }] },
      });
      const newer = readDailyPending();
      expect(newer.date).toBe('2026-09-08');
      leaderboard.fetch = respondWith({ status: 400, body: { error: 'date_closed' } });
      await expect(controller.submitPendingScore(pending, 'Ada')).rejects.toMatchObject({
        code: 'date_closed',
      });
      expect(readDailyPending()).toEqual(newer);
    });
  });
});
