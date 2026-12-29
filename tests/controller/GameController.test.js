import { createGameController, MAX_GAME_TURNS } from '../../src/controller/GameController.js';
import { createGameStore } from '../../src/store/GameStore.js';
import {
  createGame,
  createInitialState,
  applyAction,
  getValidMoves,
  isValidAttack,
} from '../../src/engine/index.js';
import { getAIImplementation } from '../../src/ai/aiConfig.js';
import * as journal from '../../src/game/matchJournal.js';
import * as replayFormat from '../../src/arena/replayFormat.js';
import { MAX_MOVES_PER_TURN } from '../../src/engine/constants.js';
import { corridor } from '../helpers/corridor.js';

// Use real rules, bot adapters, battles, reinforcement, journals and replay export.
// Only the initial position and bot decisions need to be scripted.
vi.mock('../../src/engine/index.js', async original => {
  const engine = await original();
  return {
    ...engine,
    createGame: vi.fn(),
    applyAction: vi.fn(engine.applyAction),
    getValidMoves: vi.fn(engine.getValidMoves),
    isValidAttack: vi.fn(engine.isValidAttack),
  };
});
vi.mock('../../src/ai/aiConfig.js', async original => ({
  ...(await original()),
  getAIImplementation: vi.fn(),
}));

// 1 and 3 form a group, next to 2. Capturing 2 opens a route to 4.
// Eight dice against one guarantees a capture regardless of the roll.
function position(
  config,
  {
    owners = [0, 1, 0, 1],
    dice = [8, 1, 1, 4],
    neighbors = [[2, 3], [1, 3, 4], [1, 2], [2]],
    first = 0,
    turnsTaken = 0,
  } = {}
) {
  const areas = [[], ...neighbors].map((neighborAreaIds, id) => ({
    id,
    size: id ? 1 : 0,
    owner: owners[id - 1] ?? -1,
    dice: dice[id - 1] ?? 0,
    cells: [id],
    neighborAreaIds,
  }));
  const order = Array.from({ length: config.playerCount }, (_, id) => id);
  const state = createInitialState({ seed: 42, ...config }, { grid: {}, areas }, order, 42);
  return { ...state, currentPlayerIndex: first, turnsTaken };
}

function nextPosition(options) {
  createGame.mockImplementationOnce(config => position(config, options));
}

function makeRenderer() {
  // Model the two overlay layers. Painting hints before clearing a selection
  // would leave no hints, even though the renderer got both calls.
  const hexGrid = {
    focus: null,
    candidates: null,
    clearHighlights: vi.fn(() => {
      hexGrid.focus = null;
      hexGrid.candidates = null;
    }),
    clearTargetHighlight: vi.fn(),
    clearSelectionHighlights: vi.fn(() => {
      hexGrid.candidates = null;
    }),
    clearFocusHighlight: vi.fn(() => {
      hexGrid.focus = null;
    }),
    setCandidateHighlights: vi.fn((ids, kind) => {
      hexGrid.candidates = { ids, kind };
    }),
    clearCandidateHighlights: vi.fn(() => {
      hexGrid.candidates = null;
    }),
    setHighlight: vi.fn(),
  };
  return {
    initialized: true,
    hexGrid,
    drawMap: vi.fn(),
    update: vi.fn(),
    battle: { play: vi.fn(async () => {}), cancel: vi.fn() },
    playParticleEffect: vi.fn(),
    screenShake: vi.fn(),
    animateReinforcements: vi.fn(async () => {}),
    playCelebration: vi.fn(async () => {}),
  };
}

let controller, store, renderer, sound, bot;
const state = () => store.getState();
const start = options => controller.startNewGame({ playerCount: 2, spectator: false, ...options });
async function play(options) {
  await start(options);
  controller.acceptMap();
}

function focus(id) {
  store.setState({ focusedAreaId: id });
  renderer.hexGrid.focus = id;
}

function preview(from = 1, to = 2) {
  controller.handleTerritoryClick(from);
  controller.handleTerritoryClick(to);
  expect(state().attackPreview).toMatchObject({ from, to });
  return state().attackPreview;
}

function botAttack(from = 1, to = 2) {
  bot.mockImplementationOnce(game => {
    game.area_from = from;
    game.area_to = to;
  });
}

function hold(animation) {
  const pending = Promise.withResolvers();
  animation.mockReturnValueOnce(pending.promise);
  return pending;
}

const failure = new Error('fixture failure');
function fail() {
  throw failure;
}

beforeEach(() => {
  vi.useFakeTimers();
  bot = vi.fn(() => 0);
  getAIImplementation.mockResolvedValue(bot);
  createGame.mockImplementation(config => position(config));
  store = createGameStore({ preferences: { reducedMotion: 'off' } });
  renderer = makeRenderer();
  sound = { loadAll: vi.fn(async () => {}), play: vi.fn() };
  controller = createGameController(store, renderer, sound);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the opening turn of a first game', () => {
  let saved;
  const seeds = () => createGame.mock.calls.map(([config]) => config.seed);
  const opener = () => state().gameState.turnOrder[0];

  beforeEach(async () => {
    // Real boards, on a fixed run of seeds whose first few open with a bot.
    const engine = await vi.importActual('../../src/engine/index.js');
    let seed = 0;
    createGame.mockImplementation(config => engine.createGame({ seed: ++seed, ...config }));
    saved = { playedBefore: false };
    controller = createGameController(store, renderer, sound, {
      get: key => saved[key],
      set: (key, value) => (saved[key] = value),
      effectiveReducedMotion: () => true,
    });
  });

  it('goes to the player on the first map and on every New map', async () => {
    await start({ playerCount: 4 });
    expect(opener()).toBe(0);
    for (let i = 0; i < 5; i++) {
      await controller.rejectMap();
      expect(opener()).toBe(0);
    }
    expect(createGame.mock.calls.length).toBeGreaterThan(6);
    expect(new Set(seeds())).toEqual(new Set([undefined]));
  });

  it('is left to chance once the player has finished a game, but not after quitting one', async () => {
    await play({ playerCount: 4 });
    controller.goToTitle();
    expect(saved.playedBefore).toBe(false);

    createGame.mockImplementationOnce(config => position(config, { owners: [0, 1, 0, 0] }));
    await play();
    preview();
    await controller.confirmAttack();
    expect(state().screen).toBe('gameOver');
    expect(saved.playedBefore).toBe(true);

    createGame.mockClear();
    await start({ playerCount: 4 });
    await controller.rejectMap();
    expect(createGame).toHaveBeenCalledTimes(2);
  });

  it('never changes a given seed, or a game without a human', async () => {
    await start({ playerCount: 4, seed: 1 });
    expect(opener()).not.toBe(0);
    await start({ playerCount: 4, spectator: true });
    await controller.rejectMap();
    expect(createGame).toHaveBeenCalledTimes(3);
  });

  it('gives up after a bounded search instead of hanging', async () => {
    createGame.mockImplementation(config => ({ ...position(config), turnOrder: [1, 0] }));
    await start();
    expect(state().screen).toBe('mapPreview');
    expect(createGame).toHaveBeenCalledTimes(100);
  });
});

describe('game setup', () => {
  it('starts with the stored setup, clears old overlays and accepts the preview', async () => {
    controller.openRules();
    store.setState({ error: 'Old game', quitConfirmOpen: true });
    focus(3);
    await start();
    expect(createGame).toHaveBeenCalledWith({
      playerCount: 2,
      mapWidth: 28,
      mapHeight: 32,
      maxAreas: 32,
      handicap: null,
    });
    expect(renderer.drawMap).toHaveBeenCalledExactlyOnceWith(state().gameState);
    expect(sound.loadAll).toHaveBeenCalledOnce();
    expect(state()).toMatchObject({
      screen: 'mapPreview',
      playerNames: ['You', 'Hothead AI'],
      error: null,
      focusedAreaId: null,
      rulesOpen: false,
      quitConfirmOpen: false,
      animationPhase: 'idle',
      awaitingInput: null,
    });
    expect(renderer.hexGrid.focus).toBeNull();
    controller.acceptMap();
    expect(state()).toMatchObject({ screen: 'playing', awaitingInput: 'selectFrom' });
    expect(sound.play).toHaveBeenCalledWith('myturn');
  });

  it('remembers the chosen lineup, size and difficulty through reroll and Home', async () => {
    const setup = {
      playerCount: 3,
      aiAssignments: [null, 'ai_conqueror', 'ai_lookahead'],
      mapSize: 'large',
      difficulty: 'hard',
    };
    await start(setup);
    expect(getAIImplementation.mock.calls).toEqual([['ai_conqueror'], ['ai_lookahead']]);
    const names = ['You', 'Conqueror', 'Lookahead AI'];
    expect(state().playerNames).toEqual(names);
    await controller.rejectMap();
    expect(renderer.drawMap).toHaveBeenCalledTimes(2);
    expect(state()).toMatchObject({ screen: 'mapPreview', playerNames: names });
    controller.goToTitle();
    expect(state()).toMatchObject({ screen: 'title', playerNames: [], config: setup });
    await start({ playerCount: 3 });
    expect(state().playerNames).toEqual(names);
    expect(state().config).toMatchObject(setup);
    for (const [config] of createGame.mock.calls) {
      expect(config).toMatchObject({ mapWidth: 36, mapHeight: 40, maxAreas: 48 });
    }
  });

  it('keeps names on the result card until its replacement is ready, including a shorter roster', async () => {
    await start({ playerCount: 3, aiAssignments: [null, 'ai_survivor', 'ai_blitz'] });
    store.setState({ screen: 'gameOver' });
    const pending = start({ aiAssignments: [null, 'ai_defensive'] });
    expect(state()).toMatchObject({
      screen: 'gameOver',
      playerNames: ['You', 'Survivor', 'Blitz'],
    });
    await pending;
    expect(state()).toMatchObject({ screen: 'mapPreview', playerNames: ['You', 'Defensive AI'] });
  });

  it('fills all empty spectator slots and keeps the selected luck for later', async () => {
    await start({
      playerCount: 3,
      spectator: true,
      aiAssignments: [null, 'ai_blitz'],
      difficulty: 'custom',
      luck: 2,
    });
    await controller.rejectMap();
    expect(state()).toMatchObject({
      playerNames: ['Balanced AI', 'Blitz', 'Balanced AI'],
      humanPlayerIndex: null,
      matchJournal: null,
      config: { luck: 2 },
    });
    expect(getAIImplementation.mock.calls).toEqual([['ai_default'], ['ai_blitz'], ['ai_default']]);
    for (const [config] of createGame.mock.calls) expect(config.handicap).toBeNull();
  });

  it.each([1, 2])(
    'applies Custom luck %i on start, New map and a return from Home',
    async level => {
      await start({ mapSize: 'small', difficulty: 'custom', luck: level });
      await controller.rejectMap();
      controller.goToTitle();
      await start();
      expect(state().config.luck).toBe(level);
      expect(createGame).toHaveBeenCalledTimes(3);
      for (const [config] of createGame.mock.calls) {
        expect(config).toMatchObject({
          mapWidth: 20,
          mapHeight: 24,
          maxAreas: 20,
          handicap: { playerId: 0, level },
        });
      }
    }
  );

  it.each([{}, { luck: 2 }])(
    'drops both stored and supplied luck under a preset %o',
    async options => {
      await start({ difficulty: 'custom', luck: 1 });
      await start({ difficulty: 'hard', ...options });
      expect(state().config.luck).toBe(0);
      expect(createGame).toHaveBeenLastCalledWith(expect.objectContaining({ handicap: null }));
    }
  );

  it.each(['start', 'reroll'])(
    'reports invalid luck before generating a map on %s',
    async route => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      await start({ difficulty: 'custom' });
      createGame.mockClear();
      if (route === 'start') {
        await start({ luck: 9 });
        expect(state().config.luck).toBe(0);
      } else {
        store.setState({ config: { ...state().config, luck: 9 } });
        await controller.rejectMap();
      }
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('invalid luck'),
        expect.any(Error)
      );
      expect(createGame).not.toHaveBeenCalled();
      expect(state()).toMatchObject({
        screen: 'title',
        error: expect.stringMatching(/luck/i),
        gameState: null,
        playerNames: [],
      });
    }
  );

  it.each([null, { initialized: false }])(
    'refuses to start without working graphics (%o)',
    async graphics => {
      controller = createGameController(store, graphics, sound);
      await start();
      expect(state()).toMatchObject({
        screen: 'title',
        gameState: null,
        error: expect.stringContaining('graphics'),
      });
      expect(createGame).not.toHaveBeenCalled();
    }
  );

  it('keeps the specific graphics error on every start, without clearing it in between', async () => {
    const specific = 'Your browser may not support WebGL.';
    store.setState({ error: specific });
    controller = createGameController(store, null, sound);
    const errors = [];
    const unsubscribe = store.subscribe(s => errors.push(s.error));
    await start();
    await start();
    unsubscribe();
    expect(new Set(errors)).toEqual(new Set([specific]));
    // Home clears the banner, but the cause has not changed.
    controller.goToTitle();
    expect(state().error).toBeNull();
    await start();
    expect(state().error).toBe(specific);
  });

  it.each(['start', 'reroll'])('clears a failed %s and reports the map error', async route => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await start();
    store.setState({
      rulesOpen: true,
      quitConfirmOpen: true,
      focusedAreaId: 3,
      battleResult: { before: {} },
    });
    createGame.mockImplementationOnce(fail);
    if (route === 'start') await start();
    else await controller.rejectMap();
    expect(error).toHaveBeenCalledWith(expect.any(String), failure);
    expect(state()).toMatchObject({
      screen: 'title',
      gameState: null,
      playerNames: [],
      error: expect.stringMatching(/failed/i),
      rulesOpen: false,
      quitConfirmOpen: false,
      focusedAreaId: null,
      battleResult: null,
    });
  });

  it('starts despite a sound preload failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    sound.loadAll.mockRejectedValueOnce(failure);
    await start();
    expect(warn).toHaveBeenCalledWith('Sound preload failed:', failure);
    expect(state().screen).toBe('mapPreview');
  });
});

describe('bot loading', () => {
  it('names and plays the fallback when a bot cannot load', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    getAIImplementation.mockRejectedValueOnce(failure);
    nextPosition({ first: 1 });
    await play({ playerCount: 3, aiAssignments: [null, 'ai_conqueror', 'ai_blitz'] });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('ai_conqueror'), failure);
    expect(getAIImplementation).toHaveBeenCalledWith('ai_default');
    expect(state()).toMatchObject({
      screen: 'playing',
      playerNames: ['You', 'Balanced AI', 'Blitz'],
      aiLoadWarnings: ['Player 2: "Conqueror" could not load. Using Balanced AI instead.'],
    });
    expect(bot).toHaveBeenCalledOnce();
  });

  it('stops a retry at the preview when a bot was replaced, on the same board', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await play({ aiAssignments: [null, 'ai_conqueror'] });
    const { seed } = state().gameState.config;
    store.setState({ screen: 'gameOver' });
    getAIImplementation.mockRejectedValueOnce(failure);
    await controller.retryGame();
    expect(state()).toMatchObject({
      screen: 'mapPreview',
      playerNames: ['You', 'Balanced AI'],
      aiLoadWarnings: ['Player 2: "Conqueror" could not load. Using Balanced AI instead.'],
      gameState: { config: { seed } },
      awaitingInput: null,
    });
    controller.acceptMap();
    expect(state()).toMatchObject({ screen: 'playing', awaitingInput: 'selectFrom' });

    // Once the bot loads again, a retry goes straight into play.
    store.setState({ screen: 'gameOver' });
    await controller.retryGame();
    expect(state()).toMatchObject({
      screen: 'playing',
      playerNames: ['You', 'Conqueror'],
      aiLoadWarnings: [],
    });
  });

  it('loads the whole lineup together and keeps failures in seat order', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const slow = Promise.withResolvers();
    getAIImplementation.mockReturnValueOnce(slow.promise).mockRejectedValueOnce(failure);
    const pending = start({ playerCount: 3, aiAssignments: [null, 'ai_blitz', 'ai_survivor'] });
    expect(getAIImplementation).toHaveBeenCalledWith('ai_survivor');
    slow.reject(failure);
    await pending;
    expect(state().aiLoadWarnings).toEqual([
      'Player 2: "Blitz" could not load. Using Balanced AI instead.',
      'Player 3: "Survivor" could not load. Using Balanced AI instead.',
    ]);
  });

  it('warns for a stale id and labels it by the built-in fallback', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await start({ aiAssignments: [null, 'ai_removed'] });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ai_removed'));
    expect(state()).toMatchObject({ playerNames: ['You', 'Balanced AI'], aiLoadWarnings: [] });
  });

  it('reports a failed fallback instead of starting a game without a bot', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    getAIImplementation.mockRejectedValue(failure);
    await start({ aiAssignments: [null, 'ai_conqueror'] });
    expect(error).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ cause: failure })
    );
    expect(state()).toMatchObject({
      screen: 'title',
      gameState: null,
      error: expect.stringContaining('Failed'),
    });
    expect(createGame).not.toHaveBeenCalled();
  });
});

describe('choosing an attack', () => {
  it('derives sources and reachable targets from legal moves, including after changing source', async () => {
    nextPosition({
      dice: [8, 1, 2, 4],
      neighbors: [
        [2, 3, 4],
        [1, 3, 4],
        [1, 2],
        [1, 2],
      ],
    });
    await play();
    focus(3);
    const grid = renderer.hexGrid;
    expect(grid.candidates).toEqual({ ids: [1, 3], kind: 'attacker' });
    getValidMoves.mockClear();
    controller.handleTerritoryClick(1);
    expect(getValidMoves).toHaveBeenCalledOnce();
    expect(grid.candidates).toEqual({ ids: [2, 4], kind: 'target' });
    expect(grid.setHighlight).toHaveBeenCalledWith('from', 1);
    controller.handleTerritoryClick(2);
    const first = state().attackPreview;
    controller.handleTerritoryClick(4);
    expect(state().attackPreview.probability).toBeLessThan(first.probability);
    expect(state().candidateAreas).toEqual([2, 4]);
    expect(grid.setHighlight).toHaveBeenLastCalledWith('to', 4);
    controller.handleTerritoryClick(3);
    expect(state()).toMatchObject({
      awaitingInput: 'selectTo',
      selectedFrom: 3,
      selectedTo: null,
      attackPreview: null,
      candidateAreas: [2],
      focusedAreaId: 3,
    });
    expect(grid.candidates).toEqual({ ids: [2], kind: 'target' });
    expect(grid.focus).toBe(3);
    controller.handleTerritoryClick(2);
    controller.handleTerritoryClick(3);
    controller.confirmAttack();
    expect(state().attackPreview).toBeNull();
    expect(applyAction).not.toHaveBeenCalled();
  });

  it.each([false, true])('deselects the source on a second press (preview open %s)', async open => {
    await play();
    const { gameState } = state();
    if (open) preview();
    else controller.handleTerritoryClick(1);
    focus(1);
    sound.play.mockClear();
    controller.handleTerritoryClick(1);
    expect(state()).toMatchObject({
      gameState,
      awaitingInput: 'selectFrom',
      selectedFrom: null,
      selectedTo: null,
      attackPreview: null,
      candidateAreas: [1],
      focusedAreaId: 1,
    });
    expect(renderer.hexGrid.candidates).toEqual({ ids: [1], kind: 'attacker' });
    expect(renderer.hexGrid.focus).toBe(1);
    expect(sound.play).not.toHaveBeenCalled(); // As quiet as Clear, Escape and water.
    controller.confirmAttack();
    expect(applyAction).not.toHaveBeenCalled();
    controller.handleTerritoryClick(1);
    expect(state()).toMatchObject({ awaitingInput: 'selectTo', selectedFrom: 1 });
  });

  it('keeps the attack when its source is pressed behind the largest group', async () => {
    await play();
    const pending = preview();
    controller.toggleLargestGroup();
    const inspecting = state();
    controller.handleTerritoryClick(1);
    expect(state()).toBe(inspecting);
    controller.cancelSelection();
    expect(state().attackPreview).toBe(pending);
    controller.handleTerritoryClick(1);
    expect(state()).toMatchObject({ selectedFrom: null, attackPreview: null });
  });

  it('allows comparing targets, then spends only the last preview once', async () => {
    nextPosition({
      neighbors: [
        [2, 3, 4],
        [1, 3, 4],
        [1, 2],
        [1, 2],
      ],
    });
    await play();
    const { gameState, matchJournal } = state();
    preview();
    controller.handleTerritoryClick(4);
    expect(state().attackPreview).toMatchObject({ from: 1, to: 4, defenderDice: 4 });
    expect(state().gameState).toBe(gameState);
    expect(state().matchJournal).toBe(matchJournal);
    expect(applyAction).not.toHaveBeenCalled();
    const roll = controller.handleTerritoryClick(4);
    expect(state()).toMatchObject({
      awaitingInput: null,
      attackPreview: null,
      candidateAreas: null,
      animationPhase: 'battle',
    });
    controller.handleTerritoryClick(4);
    controller.confirmAttack();
    controller.endHumanTurn();
    await roll;
    expect(applyAction).toHaveBeenCalledExactlyOnceWith(gameState, {
      type: 'ATTACK',
      from: 1,
      to: 4,
    });
    expect(state().awaitingInput).toBe('selectFrom');
  });

  it('ignores water with nothing to clear, enemy sources and unknown territories', async () => {
    await play();
    sound.play.mockClear();
    const before = state();
    for (const id of [0, 2, 99]) controller.handleTerritoryClick(id);
    expect(state()).toBe(before);
    expect(sound.play).not.toHaveBeenCalled();
  });

  it('refuses dead ends and unreachable targets silently, with the reason', async () => {
    // 3 has dice but no enemy beside it, 5 has one die and 4 is out of reach of 1.
    nextPosition({
      owners: [0, 1, 0, 1, 0],
      dice: [8, 1, 3, 4, 1],
      neighbors: [[2, 3], [1, 4, 5], [1], [2], [2]],
    });
    await play();
    const refused = (areaId, rejectedPress) => {
      const before = state();
      sound.play.mockClear();
      controller.handleTerritoryClick(areaId);
      // Only the notice changes, so the selection, preview and hints all survive.
      expect(state()).toEqual({ ...before, rejectedPress });
      expect(state().rejectedPress).not.toBe(before.rejectedPress);
      expect(sound.play).not.toHaveBeenCalled();
    };
    refused(3, { areaId: 3, reason: 'noEnemyNeighbor' });
    refused(3, { areaId: 3, reason: 'noEnemyNeighbor' });
    refused(5, { areaId: 5, reason: 'oneDie' });
    controller.handleTerritoryClick(1);
    refused(4, { areaId: 4, reason: 'notANeighbor', from: 1 });
    refused(3, { areaId: 3, reason: 'noEnemyNeighbor' });
    controller.handleTerritoryClick(2);
    refused(4, { areaId: 4, reason: 'notANeighbor', from: 1 });
    expect(state().attackPreview).toMatchObject({ from: 1, to: 2 });
    expect(renderer.hexGrid.candidates).toEqual({ ids: [2], kind: 'target' });

    controller.goToTitle();
    expect(state().rejectedPress).toBeNull();
  });

  it.each([
    { screen: 'mapPreview' },
    { animationPhase: 'battle' },
    { awaitingInput: null },
    { humanPlayerIndex: null },
    { humanPlayerIndex: 1 },
    { quitConfirmOpen: true },
    { rulesOpen: true },
  ])('ignores clicks, rolls, inspection and cancellation when blocked by %o', async blocked => {
    await play();
    preview();
    store.setState(blocked);
    const before = state();
    sound.play.mockClear();
    // 3 and 4 would be refused aloud on an open board.
    for (const id of [0, 1, 2, 3, 4]) controller.handleTerritoryClick(id);
    expect(sound.play).not.toHaveBeenCalled();
    controller.confirmAttack();
    expect(controller.toggleLargestGroup()).toBe(false);
    expect(applyAction).not.toHaveBeenCalled();
    expect(state()).toBe(before);
  });

  it.each([{ phase: 'gameOver' }, { currentPlayerIndex: 1 }])(
    'ignores a non-playable board %o',
    async change => {
      await play();
      preview();
      store.setState({ gameState: { ...state().gameState, ...change } });
      controller.handleTerritoryClick(0);
      controller.confirmAttack();
      expect(controller.toggleLargestGroup()).toBe(false);
      expect(state().selectedFrom).toBe(1);
      expect(applyAction).not.toHaveBeenCalled();
    }
  );

  it('permits selection while Settings closes, but blocks accidental confirmation', async () => {
    await play();
    store.setState({ settingsOpen: true });
    const pending = preview();
    controller.handleTerritoryClick(2);
    controller.confirmAttack();
    expect(state().attackPreview).toBe(pending);
    expect(applyAction).not.toHaveBeenCalled();
  });

  describe('one-click attacks', () => {
    const source = () => controller.handleTerritoryClick(1, 'mouse');

    it('attacks on the first mouse press, and still previews for touch and the keyboard', async () => {
      await play();
      for (const pointerType of ['touch', undefined]) {
        controller.handleTerritoryClick(1, pointerType);
        controller.handleTerritoryClick(2, pointerType);
        expect(state().attackPreview).toMatchObject({ from: 1, to: 2 });
        expect(applyAction).not.toHaveBeenCalled();
        controller.cancelSelection();
      }
      source();
      await controller.handleTerritoryClick(2, 'mouse');
      expect(applyAction).toHaveBeenCalledOnce();
      expect(applyAction.mock.calls[0][1]).toMatchObject({ from: 1, to: 2 });
    });

    it.each([
      ['off', 'mouse', 0],
      ['on', 'touch', 1],
    ])('follows the setting: %s with %s', async (oneClickAttack, pointerType, attacks) => {
      store.setState({ preferences: { oneClickAttack } });
      await play();
      controller.handleTerritoryClick(1, pointerType);
      controller.hoverTerritory(2, 'mouse');
      expect(Boolean(state().hoverPreview)).toBe(oneClickAttack === 'on');
      await controller.handleTerritoryClick(2, pointerType);
      expect(applyAction).toHaveBeenCalledTimes(attacks);
    });

    it('shows odds for legal targets only and clears them with the pointer', async () => {
      await play();
      controller.hoverTerritory(2, 'mouse');
      expect(state().hoverPreview).toBeNull();
      source();
      controller.hoverTerritory(2, 'mouse');
      const shown = state().hoverPreview;
      expect(shown).toMatchObject({ from: 1, to: 2 });
      expect(state()).toMatchObject({ attackPreview: null, selectedTo: null });
      controller.hoverTerritory(2, 'mouse');
      expect(state().hoverPreview).toBe(shown);
      controller.hoverTerritory(3, 'mouse');
      expect(state().hoverPreview).toBeNull();
      controller.hoverTerritory(2, 'mouse');
      controller.toggleLargestGroup();
      expect(state().hoverPreview).toBeNull();
      controller.hoverTerritory(2, 'mouse');
      expect(state().hoverPreview).toBeNull();
      expect(applyAction).not.toHaveBeenCalled();
    });

    it('leaves an open preview in charge, and cannot attack from behind Settings', async () => {
      await play();
      const pending = preview();
      controller.hoverTerritory(2, 'mouse');
      expect(state()).toMatchObject({ attackPreview: pending, hoverPreview: null });
      controller.cancelSelection();
      source();
      store.setState({ settingsOpen: true });
      controller.handleTerritoryClick(2, 'mouse');
      expect(applyAction).not.toHaveBeenCalled();
    });
  });

  it('honors button-only confirmation and redraws hints when re-enabled', async () => {
    store.setState({ preferences: { boardHints: 'off', rollOnReselect: 'off' } });
    await play();
    const pending = preview();
    expect(pending).toMatchObject({
      attacker: 0,
      defender: 1,
      attackerDice: 8,
      defenderDice: 1,
      currentReinforcements: 2,
      projectedReinforcements: 3,
    });
    controller.handleTerritoryClick(2);
    expect(state().attackPreview).toBe(pending);
    expect(state().candidateAreas).toBeNull();
    expect(renderer.hexGrid.candidates).toBeNull();
    expect(applyAction).not.toHaveBeenCalled();
    await controller.confirmAttack();
    expect(applyAction).toHaveBeenCalledOnce();
    expect(state().candidateAreas).toBeNull();
    store.setState({ preferences: { boardHints: 'on' } });
    controller.refreshCandidateHighlights();
    expect(renderer.hexGrid.candidates).toEqual({ ids: [2], kind: 'attacker' });
  });

  it('reads live preferences even while their store mirror is stale', async () => {
    const options = { boardHints: 'off', rollOnReselect: 'off' };
    const prefs = { get: key => options[key], effectiveReducedMotion: () => true };
    controller = createGameController(store, renderer, sound, prefs);
    await play();
    const pending = preview();
    expect(state().candidateAreas).toBeNull();
    controller.handleTerritoryClick(2);
    expect(state().attackPreview).toBe(pending);
    options.rollOnReselect = 'on';
    await controller.handleTerritoryClick(2);
    expect(applyAction).toHaveBeenCalledOnce();
    expect(renderer.playParticleEffect).not.toHaveBeenCalled();
  });

  it('rejects a preview on a different board even when the same move remains legal', async () => {
    await play();
    preview();
    store.setState({ gameState: { ...state().gameState } });
    controller.handleTerritoryClick(2);
    expect(applyAction).not.toHaveBeenCalled();
    expect(state()).toMatchObject({
      awaitingInput: 'selectFrom',
      selectedFrom: null,
      selectedTo: null,
      attackPreview: null,
    });
  });

  it('rechecks legality before spending a preview', async () => {
    await play();
    preview();
    isValidAttack.mockReturnValueOnce(false);
    getValidMoves.mockReturnValueOnce([]);
    controller.confirmAttack();
    expect(applyAction).not.toHaveBeenCalled();
    expect(state()).toMatchObject({
      awaitingInput: 'selectFrom',
      attackPreview: null,
      candidateAreas: [],
      noValidMoves: true,
    });
    expect(renderer.hexGrid.candidates).toBeNull();
  });

  it('restores the exact preview and hints after inspecting supply, preserving the keyboard cursor', async () => {
    await play();
    focus(2);
    const pending = preview();
    const grid = renderer.hexGrid;
    grid.setHighlight.mockClear();
    expect(controller.toggleLargestGroup()).toBe(true);
    expect(state()).toMatchObject({
      supplyGroup: { ids: [1, 3], links: [[1, 3]] },
      candidateAreas: null,
    });
    expect(grid.candidates).toBeNull();
    controller.handleTerritoryClick(1);
    controller.handleTerritoryClick(2);
    controller.confirmAttack();
    expect(grid.setHighlight).not.toHaveBeenCalled();
    expect(applyAction).not.toHaveBeenCalled();

    expect(controller.cancelSelection()).toBe(true);
    expect(state().attackPreview).toBe(pending);
    expect(grid.setHighlight.mock.calls).toEqual([
      ['from', 1],
      ['to', 2],
    ]);
    expect(grid.candidates).toEqual({ ids: [2], kind: 'target' });
    expect(controller.cancelSelection()).toBe(true);
    expect(controller.cancelSelection()).toBe(false);
    expect(state()).toMatchObject({
      selectedFrom: null,
      selectedTo: null,
      attackPreview: null,
      supplyGroup: null,
      focusedAreaId: 2,
    });
    expect(grid.focus).toBe(2);
    expect(grid.candidates).toEqual({ ids: [1], kind: 'attacker' });
  });

  it('water dismisses the supply group first, then clears the selection', async () => {
    await play();
    const pending = preview();
    controller.toggleLargestGroup();
    controller.handleTerritoryClick(0);
    expect(state().supplyGroup).toBeNull();
    expect(state().attackPreview).toBe(pending);
    controller.handleTerritoryClick(0);
    controller.confirmAttack();
    expect(applyAction).not.toHaveBeenCalled();
    expect(state()).toMatchObject({
      selectedFrom: null,
      attackPreview: null,
      awaitingInput: 'selectFrom',
    });
    expect(controller.toggleLargestGroup()).toBe(true);
    expect(controller.toggleLargestGroup()).toBe(true);
    expect(state().candidateAreas).toEqual([1]);
  });

  it.each(['endHumanTurn', 'goToTitle', 'startNewGame'])(
    'discards a suspended selection on %s',
    async route => {
      await play();
      preview();
      controller.toggleLargestGroup();
      if (route === 'startNewGame') await start();
      else controller[route]();
      expect(state()).toMatchObject({
        selectedFrom: null,
        selectedTo: null,
        attackPreview: null,
        supplyGroup: null,
        awaitingInput: null,
      });
      controller.confirmAttack();
      expect(controller.toggleLargestGroup()).toBe(false);
      expect(renderer.battle.play).not.toHaveBeenCalled();
    }
  );
});

describe('rolling and revealing attacks', () => {
  it.each(['human', 'bot'])(
    'shows pre-capture owners and honors the %s animation speed',
    async player => {
      const ai = player === 'bot';
      const [attacker, defender] = ai ? [1, 0] : [0, 1];
      if (ai) {
        nextPosition({ first: 1, dice: [1, 8, 1, 4] });
        botAttack(2, 1);
      }
      store.setState({ aiSpeed: 4, preferences: { animationSpeed: 2, reducedMotion: 'on' } });
      const roll = hold(renderer.battle.play);
      await start();
      const before = state().gameState;
      focus(1);
      controller.acceptMap();
      if (!ai) {
        preview();
        controller.confirmAttack();
      }
      const after = state().gameState;
      expect(state().battleResult).toMatchObject({ attacker, defender, before, success: true });
      expect(after.areas[ai ? 1 : 2].owner).toBe(attacker);
      expect(state().candidateAreas).toBeNull();
      expect(renderer.battle.play).toHaveBeenCalledWith(expect.any(Object), attacker, defender, {
        speed: ai ? 8 : 2,
        reducedMotion: true,
      });
      expect(renderer.update).not.toHaveBeenCalled();
      roll.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(renderer.update).toHaveBeenNthCalledWith(1, before, after);
      expect(sound.play).toHaveBeenCalledWith('success');
      expect(renderer.playParticleEffect).not.toHaveBeenCalled();
      expect(renderer.hexGrid.focus).toBe(1);
      expect(state().focusedAreaId).toBe(1);
      expect(state().animationPhase).toBe('idle');
      if (!ai) expect(renderer.hexGrid.candidates).toEqual({ ids: [2], kind: 'attacker' });
    }
  );

  it('restores the offer and cursor when the engine rejects a human attack', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await play();
    focus(2);
    preview();
    applyAction.mockImplementationOnce(fail);
    await controller.confirmAttack();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Human attack failed'),
      failure.message
    );
    expect(state()).toMatchObject({
      awaitingInput: 'selectFrom',
      selectedFrom: null,
      selectedTo: null,
      attackPreview: null,
      focusedAreaId: 2,
    });
    expect(renderer.hexGrid.candidates).toEqual({ ids: [1], kind: 'attacker' });
    expect(renderer.hexGrid.focus).toBe(2);
    expect(renderer.battle.play).not.toHaveBeenCalled();
  });

  it('plays the losing sound without particles when the defender wins', async () => {
    nextPosition({ dice: [2, 8, 1, 4] });
    await play();
    preview();
    await controller.confirmAttack();
    expect(state().gameState.areas[2].owner).toBe(1);
    expect(sound.play).toHaveBeenCalledWith('fail');
    expect(renderer.playParticleEffect).not.toHaveBeenCalled();
    expect(renderer.screenShake).toHaveBeenCalledWith(3, 200);
  });

  it.each(['playParticleEffect', 'screenShake'])(
    'keeps the other effect and input when %s fails',
    async effect => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      nextPosition({ dice: [8, 2, 1, 4] });
      await play();
      renderer[effect].mockImplementationOnce(fail);
      preview();
      await controller.confirmAttack();
      expect(renderer.playParticleEffect).toHaveBeenCalledWith(2, 0);
      expect(renderer.screenShake).toHaveBeenCalledWith(3, 200);
      expect(error).toHaveBeenCalledWith(expect.stringContaining('failed'), failure);
      expect(state().awaitingInput).toBe('selectFrom');
    }
  );

  it.each([
    ['human', 200],
    ['bot', 75],
  ])('uses a speed-adjusted %s delay without a battle animation', async (player, delay) => {
    renderer.battle = null;
    store.setState({ aiSpeed: 2, preferences: { animationSpeed: 2 } });
    const ai = player === 'bot';
    if (ai) botAttack();
    await play({ spectator: ai });
    if (!ai) {
      preview();
      controller.confirmAttack();
    }
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(renderer.update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(renderer.update).toHaveBeenCalled();
    expect(state().animationPhase).toBe('idle');
  });
});

describe('AI decisions', () => {
  it('resets the invalid move count after a legal attack, then stops on three consecutive misses', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const [from, to] of [
      [99, 99],
      [99, 99],
      [1, 2],
      [99, 99],
      [99, 99],
      [2, 4],
      [99, 99],
      [99, 99],
      [99, 99],
    ]) {
      botAttack(from, to);
    }
    // Leave the second defender alive so the bot can keep trying.
    nextPosition({ dice: [8, 1, 1, 8] });
    await play({ spectator: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(bot).toHaveBeenCalledTimes(9);
    expect(state().gameState.history.map(action => action.type)).toEqual([
      'ATTACK',
      'ATTACK',
      'END_TURN',
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('3 consecutive invalid moves'));
  });

  it('counts invalid decisions toward the move cap, as the daily verifier does', async () => {
    const areas = corridor(MAX_MOVES_PER_TURN).slice(1);
    nextPosition({
      owners: areas.map(area => area.owner),
      dice: areas.map(area => area.dice),
      neighbors: areas.map(area => area.neighborAreaIds),
    });
    // Every third decision is legal, so the streak of misses never ends the turn.
    let calls = 0;
    let front = 1;
    bot.mockImplementation(game => {
      if (game.get_pn() !== 0) return 0;
      const legal = ++calls % 3 === 0;
      game.area_from = legal ? front++ : 99;
      game.area_to = legal ? front : 99;
    });
    await play({ spectator: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(MAX_MOVES_PER_TURN);
    const { history } = state().gameState;
    expect(history.slice(0, -1).every(action => action.type === 'ATTACK')).toBe(true);
    expect(history).toHaveLength(Math.floor(MAX_MOVES_PER_TURN / 3) + 1);
    expect(history.at(-1).type).toBe('END_TURN');
  });

  it('publishes the next bot action in the same render that clears a roll', async () => {
    nextPosition({ dice: [8, 1, 1, 8] });
    botAttack(1, 2);
    botAttack(2, 4);
    const first = hold(renderer.battle.play);
    const second = hold(renderer.battle.play);
    const renders = [];
    store.subscribe((next, prev) => {
      if (prev.battleResult && !next.battleResult) queueMicrotask(() => renders.push(state()));
    });
    await play({ spectator: true });
    const rolled = state().gameState;
    expect(renderer.update).not.toHaveBeenCalled();
    expect(renderer.hexGrid.setHighlight.mock.calls).toEqual([
      ['from', 1],
      ['to', 2],
    ]);
    first.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(renderer.update).toHaveBeenCalledExactlyOnceWith(expect.any(Object), rolled);
    expect(renders[0].battleResult.before).toBe(rolled);
    expect(renders[0].selectedTo).toBe(4);
    second.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(renders[1]).toMatchObject({ battleResult: null, reinforcingPlayer: 0 });
    expect(renderer.hexGrid.setCandidateHighlights).not.toHaveBeenCalled();
  });

  it.each(['decision', 'attack'])('ends a bot turn after a failed %s', async step => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    if (step === 'decision') {
      bot.mockImplementationOnce(() => {
        throw new TypeError('bad bot');
      });
    } else {
      botAttack();
      applyAction.mockImplementationOnce(fail);
    }
    await play({ spectator: true });
    expect(error).toHaveBeenCalled();
    expect(state().gameState.history).toEqual([{ type: 'END_TURN' }]);
    expect(state().screen).toBe('playing');
  });
});

describe('end of turn', () => {
  it('publishes the reinforcing seat with the next turn, keeping it until that turn opens', async () => {
    const human = hold(renderer.animateReinforcements);
    const ai = hold(renderer.animateReinforcements);
    await play();
    focus(2);
    preview();
    const writes = [];
    const unsubscribe = store.subscribe(s => writes.push(s));
    controller.endHumanTurn();
    unsubscribe();
    controller.endHumanTurn();
    controller.confirmAttack();
    expect(applyAction).toHaveBeenCalledExactlyOnceWith(expect.anything(), { type: 'END_TURN' });
    expect(writes.find(s => s.gameState.currentPlayerIndex === 1)).toMatchObject({
      reinforcingPlayer: 0,
      awaitingInput: null,
      selectedFrom: null,
      selectedTo: null,
      attackPreview: null,
      focusedAreaId: 2,
    });
    expect(state().candidateAreas).toBeNull();
    expect(renderer.hexGrid.focus).toBe(2);
    expect(renderer.hexGrid.candidates).toBeNull();
    expect(renderer.animateReinforcements).toHaveBeenCalledWith([
      { areaId: 3, oldDice: 1, newDice: 3 },
    ]);
    human.resolve();
    await vi.advanceTimersByTimeAsync(99);
    expect(state().reinforcingPlayer).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(state()).toMatchObject({
      gameState: { currentPlayerIndex: 0 },
      reinforcingPlayer: 1,
      awaitingInput: null,
    });
    ai.resolve();
    await vi.advanceTimersByTimeAsync(100);
    expect(state()).toMatchObject({ reinforcingPlayer: null, awaitingInput: 'selectFrom' });
  });

  it('skips the flash under reduced motion but still publishes the reinforcing seat', async () => {
    store.setState({ preferences: { reducedMotion: 'on' } });
    await play();
    controller.endHumanTurn();
    expect(renderer.animateReinforcements).not.toHaveBeenCalled();
    expect(state().reinforcingPlayer).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(state()).toMatchObject({ awaitingInput: 'selectFrom', reinforcingPlayer: null });
  });

  it('continues the game when just the reinforcement animation rejects', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderer.animateReinforcements.mockRejectedValueOnce(failure);
    await play();
    controller.endHumanTurn();
    await vi.advanceTimersByTimeAsync(100);
    expect(state()).toMatchObject({ screen: 'playing', reinforcingPlayer: 1, error: null });
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('Reinforcement animation failed'),
      failure
    );
  });

  it.each([
    ['goToTitle', 'title'],
    ['goToArena', 'arena'],
    ['goToOnlineLeaderboard', 'onlineLeaderboard'],
    ['goToReplay', 'replay'],
  ])('drops the reinforcing seat and ignores a late flash after %s', async (route, screen) => {
    const flash = hold(renderer.animateReinforcements);
    await play();
    controller.endHumanTurn();
    expect(state().reinforcingPlayer).toBe(0);
    controller[route]({});
    const left = state();
    expect(left).toMatchObject({ screen, reinforcingPlayer: null });
    flash.resolve();
    await vi.advanceTimersByTimeAsync(200);
    expect(state()).toBe(left);
    expect(bot).not.toHaveBeenCalled();
  });

  it('does not let a previous flash clear the current one or schedule an extra turn', async () => {
    const old = hold(renderer.animateReinforcements);
    const current = hold(renderer.animateReinforcements);
    await play();
    controller.endHumanTurn();
    await play();
    expect(state().reinforcingPlayer).toBeNull();
    controller.endHumanTurn();
    const pending = state();
    old.resolve();
    await vi.advanceTimersByTimeAsync(150);
    expect(state()).toBe(pending);
    expect(state().reinforcingPlayer).toBe(0);
    current.resolve();
    await vi.advanceTimersByTimeAsync(100);
    expect(state().reinforcingPlayer).toBe(1);
  });

  it.each([false, true])(
    'calls a reviewable draw on the exact turn limit (spectator %s)',
    async spectator => {
      nextPosition({ turnsTaken: MAX_GAME_TURNS - 2 });
      await play({ spectator });
      if (!spectator) controller.endHumanTurn();
      await vi.advanceTimersByTimeAsync(99);
      expect(state()).toMatchObject({ screen: 'playing', gameOverReason: null });
      await vi.advanceTimersByTimeAsync(300);
      expect(state()).toMatchObject({
        screen: 'gameOver',
        reinforcingPlayer: null,
        gameOverReason: 'turnLimit',
        gameState: { winner: null, turnsTaken: MAX_GAME_TURNS },
        currentReplay: { actions: [{ type: 'END_TURN' }, { type: 'END_TURN' }] },
      });
      expect(sound.play).toHaveBeenCalledWith('over');
      expect(renderer.playCelebration).not.toHaveBeenCalled();
    }
  );
});

describe('game over and spectating', () => {
  it.each(['on', 'off'])(
    'captures the last territory, saves the lineup and honors reduced motion %s',
    async reducedMotion => {
      nextPosition({ owners: [0, 1, 0, 0] });
      store.setState({ preferences: { reducedMotion } });
      const luck = reducedMotion === 'on' ? 2 : 0;
      await play({ difficulty: 'custom', luck, aiAssignments: [null, 'ai_lookahead'] });
      focus(2);
      preview();
      await controller.confirmAttack();
      expect(state()).toMatchObject({
        screen: 'gameOver',
        focusedAreaId: null,
        awaitingInput: null,
        gameOverReason: null,
        currentReplay: {
          metadata: { bots: ['You', 'Lookahead AI'], winner: 0 },
          config: { handicap: luck ? { playerId: 0, level: luck } : null },
          actions: [{ type: 'ATTACK', from: 1, to: 2 }],
        },
      });
      expect(renderer.hexGrid.focus).toBeNull();
      expect(renderer.playCelebration).toHaveBeenCalledTimes(reducedMotion === 'on' ? 0 : 1);
      expect(sound.play).toHaveBeenCalledWith('over');
      const finished = state();
      await controller.startSpectate();
      expect(state()).toBe(finished);
    }
  );

  it('keeps Rules but closes the quit dialog and clears the ring when a bot wins underneath', async () => {
    nextPosition({ owners: [0, 1, 0, 0] });
    botAttack();
    const pending = hold(renderer.battle.play);
    await play({ spectator: true });
    controller.openQuitConfirm();
    controller.openRules();
    focus(2);
    store.setState({ playerNames: [] });
    expect(state()).toMatchObject({ quitConfirmOpen: true, rulesOpen: true });
    pending.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toMatchObject({
      screen: 'gameOver',
      quitConfirmOpen: false,
      rulesOpen: true,
      focusedAreaId: null,
      currentReplay: { metadata: { bots: ['Player 1', 'Player 2'] } },
    });
    expect(renderer.hexGrid.focus).toBeNull();
    controller.closeRules();
    expect(state().rulesOpen).toBe(false);
  });

  it('shows the result despite a failed celebration', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    nextPosition({ owners: [0, 1, 0, 0] });
    renderer.playCelebration.mockRejectedValueOnce(failure);
    await play();
    preview();
    await controller.confirmAttack();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Celebration'), failure);
    expect(state().screen).toBe('gameOver');
  });

  it('still awards a win if the journal and replay export fail', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(journal, 'recordMatchStep').mockImplementationOnce(fail);
    vi.spyOn(journal, 'finishMatchJournal').mockImplementationOnce(fail);
    vi.spyOn(replayFormat, 'createReplayFromState').mockImplementationOnce(fail);
    nextPosition({ owners: [0, 1, 0, 0] });
    await play();
    const original = state().matchJournal;
    preview();
    await controller.confirmAttack();
    expect(state()).toMatchObject({
      screen: 'gameOver',
      gameState: { winner: 0 },
      currentReplay: null,
      error: null,
    });
    expect(state().matchJournal).toBe(original);
    expect(error).toHaveBeenCalledTimes(3);
  });

  it('spectates from elimination without loading a bot for a seat that will never act again', async () => {
    nextPosition({ first: 1, owners: [0, 1, 2, 2], dice: [1, 8, 1, 4] });
    botAttack(2, 1);
    await play({ playerCount: 3 });
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toMatchObject({
      screen: 'gameOver',
      humanEliminated: true,
      gameState: { phase: 'playing' },
      currentReplay: { actions: [{ type: 'ATTACK', from: 2, to: 1 }] },
    });
    const names = state().playerNames;
    focus(2);
    getAIImplementation.mockClear();
    await controller.startSpectate();
    expect(getAIImplementation).not.toHaveBeenCalled();
    expect(state()).toMatchObject({
      screen: 'playing',
      humanPlayerIndex: null,
      humanEliminated: false,
      focusedAreaId: null,
    });
    expect(state().playerNames).toBe(names);
    expect(renderer.hexGrid.focus).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(state().gameState.turnsTaken).toBe(3);
    expect(state().gameState.players[0].eliminated).toBe(true);
  });
});

describe('leaving a game', () => {
  it('lets a player dismiss quit and keep their selection, or abandon the whole game', async () => {
    controller.openQuitConfirm();
    expect(state().quitConfirmOpen).toBe(false);
    controller.openRules();
    expect(state().rulesOpen).toBe(true);
    await play();
    focus(3);
    const pending = preview();
    controller.openQuitConfirm();
    expect(state().quitConfirmOpen).toBe(true);
    controller.closeQuitConfirm();
    expect(state().quitConfirmOpen).toBe(false);
    expect(state().attackPreview).toBe(pending);
    controller.openQuitConfirm();
    controller.goToTitle();
    expect(state()).toMatchObject({
      screen: 'title',
      gameState: null,
      quitConfirmOpen: false,
      rulesOpen: false,
      currentReplay: null,
      selectedFrom: null,
      selectedTo: null,
      attackPreview: null,
      candidateAreas: null,
      focusedAreaId: null,
      awaitingInput: null,
      animationPhase: 'idle',
      error: null,
      playerNames: [],
    });
    expect(renderer.hexGrid).toMatchObject({ candidates: null, focus: null });
  });

  it('cancels a scheduled turn when returning home', async () => {
    await play();
    controller.endHumanTurn();
    await vi.advanceTimersByTimeAsync(1);
    expect(vi.getTimerCount()).toBe(1);
    controller.goToTitle();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(state().screen).toBe('title');
    expect(bot).not.toHaveBeenCalled();
  });

  it.each(['human', 'bot', 'elimination'])(
    'cancels a pending %s roll without showing its result',
    async mode => {
      const roll = hold(renderer.battle.play);
      renderer.battle.cancel.mockImplementation(roll.resolve);
      if (mode === 'elimination') {
        nextPosition({ first: 1, owners: [0, 1, 2, 2], dice: [1, 8, 1, 4] });
        botAttack(2, 1);
        await play({ playerCount: 3 });
      } else {
        nextPosition({ owners: [0, 1, 0, 0] });
        if (mode === 'bot') botAttack();
        await play({ spectator: mode === 'bot' });
        if (mode === 'human') {
          preview();
          controller.confirmAttack();
        }
      }
      expect(state().animationPhase).toBe('battle');
      controller.goToTitle();
      expect(renderer.battle.cancel).toHaveBeenCalledOnce();
      await roll.promise;
      await vi.advanceTimersByTimeAsync(100);
      expect(state()).toMatchObject({
        screen: 'title',
        gameState: null,
        awaitingInput: null,
        currentReplay: null,
        humanEliminated: false,
      });
      expect(sound.play).not.toHaveBeenCalledWith('success');
      expect(sound.play).not.toHaveBeenCalledWith('over');
      expect(renderer.playCelebration).not.toHaveBeenCalled();
      expect(renderer.update).not.toHaveBeenCalled();
      expect(applyAction).toHaveBeenCalledOnce();
    }
  );

  it.each([
    ['human', 'resolve'],
    ['bot', 'resolve'],
    ['human', 'reject'],
    ['bot', 'reject'],
  ])('ignores a late %s roll (%s) after selecting a new attack', async (player, outcome) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pending = hold(renderer.battle.play);
    if (player === 'bot') botAttack();
    await play({ spectator: player === 'bot' });
    if (player === 'human') {
      preview();
      controller.confirmAttack();
    }
    expect(state().animationPhase).toBe('battle');
    controller.goToTitle();
    await play();
    preview();
    const replacement = state();
    renderer.hexGrid.clearSelectionHighlights.mockClear();
    pending[outcome](failure);
    await vi.advanceTimersByTimeAsync(150);
    expect(state()).toBe(replacement);
    expect(renderer.update).not.toHaveBeenCalled();
    expect(renderer.playParticleEffect).not.toHaveBeenCalled();
    expect(renderer.hexGrid.clearSelectionHighlights).not.toHaveBeenCalled();
    if (outcome === 'reject') {
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('failed after its game ended'),
        failure
      );
    } else expect(error).not.toHaveBeenCalled();
  });

  it.each(['celebration', 'battle', 'reinforcement'])(
    'protects the next AI turn while an abandoned %s finishes',
    async animation => {
      const previous = hold(
        {
          battle: renderer.battle.play,
          celebration: renderer.playCelebration,
          reinforcement: renderer.animateReinforcements,
        }[animation]
      );
      if (animation !== 'reinforcement') botAttack();
      if (animation === 'celebration') nextPosition({ owners: [0, 1, 0, 0] });
      await play({ spectator: true });
      await vi.advanceTimersByTimeAsync(0);
      if (animation === 'celebration') expect(renderer.playCelebration).toHaveBeenCalled();
      if (animation === 'reinforcement') expect(state().reinforcingPlayer).toBe(0);
      if (animation === 'battle') expect(state().animationPhase).toBe('battle');
      controller.goToTitle();

      const current = hold(renderer.battle.play);
      bot.mockClear();
      botAttack(2, 1);
      nextPosition({ first: 1, dice: [1, 8, 1, 4] });
      await play();
      const pending = state().battleResult;
      expect(pending).toMatchObject({ attacker: 1, defender: 0 });
      renderer.update.mockClear();
      previous.resolve();
      await vi.advanceTimersByTimeAsync(150);
      expect(state().battleResult).toBe(pending);
      expect(renderer.update).not.toHaveBeenCalled();
      expect(sound.play).not.toHaveBeenCalledWith('over');

      // Releasing an old turn must not unlock an already running replacement.
      controller.acceptMap();
      expect(bot).toHaveBeenCalledOnce();
      current.resolve();
      await vi.advanceTimersByTimeAsync(100);
      expect(state().gameState.history.map(action => action.type)).toEqual(['ATTACK', 'END_TURN']);
      expect(state().awaitingInput).toBe('selectFrom');
    }
  );
});

describe('turn failure recovery', () => {
  // UI handlers deliberately drop the promises. A failed animation or board
  // update must leave a usable title and no unhandled rejection.
  it.each([
    ['human', 'rejected roll', 'Attack'],
    ['human', 'throwing reselect', 'Attack'],
    ['human', 'attack update', 'Attack'],
    ['human', 'end turn update', 'End turn'],
    ['human', 'end turn action', 'End turn action'],
    ['bot', 'rejected roll', 'AI turn'],
    ['bot', 'attack update', 'AI turn'],
    ['bot', 'end turn update', 'AI turn'],
  ])('recovers from a %s %s', async (player, problem, step) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ai = player === 'bot';
    const passing = problem.startsWith('end turn');
    if (problem === 'rejected roll') renderer.battle.play.mockRejectedValueOnce(failure);
    if (problem === 'throwing reselect') renderer.battle.play.mockImplementationOnce(fail);
    if (problem.endsWith('update')) renderer.update.mockImplementationOnce(fail);
    if (problem.endsWith('action')) applyAction.mockImplementationOnce(fail);
    if (ai && !passing) botAttack();

    await start({ spectator: ai });
    focus(1);
    controller.acceptMap();
    if (!ai) {
      preview();
      if (passing) controller.endHumanTurn();
      else if (problem === 'throwing reselect') controller.handleTerritoryClick(2);
      else controller.confirmAttack();
    }
    await vi.advanceTimersByTimeAsync(200);
    expect(state()).toMatchObject({
      screen: 'title',
      error: expect.stringContaining('Returning to title'),
      gameState: null,
      playerNames: [],
      battleResult: null,
      animationPhase: 'idle',
      awaitingInput: null,
      selectedFrom: null,
      selectedTo: null,
      attackPreview: null,
      supplyGroup: null,
      candidateAreas: null,
      focusedAreaId: null,
      reinforcingPlayer: null,
    });
    expect(renderer.hexGrid.focus).toBeNull();
    expect(renderer.animateReinforcements).not.toHaveBeenCalled();
    expect(sound.play).not.toHaveBeenCalledWith('success');
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining(`${step} failed, returning to title`),
      failure
    );
  });

  it('retains the title and error when cleanup of a broken renderer also fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await play();
    renderer.update.mockImplementationOnce(fail);
    renderer.hexGrid.clearHighlights.mockImplementationOnce(fail);
    controller.endHumanTurn();
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toMatchObject({
      screen: 'title',
      gameState: null,
      error: expect.stringContaining('Returning to title'),
    });
    expect(error).toHaveBeenLastCalledWith(expect.stringContaining('Clearing the board'), failure);
  });
});

describe('replay navigation', () => {
  const replay = { version: 2, actions: [] };
  const grid = {};
  const a = { grid, step: 0 };
  const b = { grid, step: 1 };
  const c = { grid, step: 2 };

  it.each(['arena', 'onlineLeaderboard'])('returns a replay to its opening %s screen', screen => {
    store.setState({ screen });
    controller.goToReplay(replay);
    expect(state()).toMatchObject({
      screen: 'replay',
      replayOrigin: screen,
      currentReplay: replay,
    });
    controller.goBackFromReplay();
    expect(state()).toMatchObject({ screen, currentReplay: null, replayOrigin: null });
  });

  it('diffs against the last frame and redraws after a grid change or a return home', () => {
    controller.goToReplay(replay);
    controller.updateReplayBoard(a);
    controller.updateReplayBoard(b);
    controller.updateReplayBoard(c);
    expect(renderer.drawMap).toHaveBeenCalledExactlyOnceWith(a);
    expect(renderer.update.mock.calls).toEqual([
      [a, b],
      [b, c],
    ]);
    const other = { grid: {} };
    controller.updateReplayBoard(other);
    expect(renderer.drawMap).toHaveBeenCalledTimes(2);
    controller.goBackFromReplay();
    expect(state()).toMatchObject({ screen: 'title', currentReplay: null });
    controller.goToReplay(replay);
    controller.updateReplayBoard(other);
    expect(renderer.drawMap).toHaveBeenCalledTimes(3);
  });

  it('reports a partial render and forces a full draw on the next step', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    controller.updateReplayBoard(a);
    renderer.update.mockImplementationOnce(fail);
    expect(() => controller.updateReplayBoard(b)).toThrow('Failed to render the game board');
    controller.updateReplayBoard(c);
    expect(renderer.drawMap).toHaveBeenLastCalledWith(c);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Failed to render'), failure);
  });

  async function openHistory() {
    nextPosition({ first: 1, owners: [0, 1, 2, 2], dice: [1, 8, 1, 4] });
    botAttack(2, 1);
    await play({ playerCount: 3 });
    await vi.advanceTimersByTimeAsync(0);
    const live = state().gameState;
    controller.viewGameReplay();
    expect(state()).toMatchObject({ screen: 'replay', replayOrigin: 'gameOver' });
    renderer.drawMap.mockClear();
    renderer.update.mockClear();
    return live;
  }

  it('gives the result card its own recording back after another game was watched', async () => {
    const live = await openHistory();
    controller.goBackFromReplay();
    const own = state().currentReplay;
    controller.goToReplay(replay);
    expect(state()).toMatchObject({ screen: 'replay', replayOrigin: 'gameOver' });
    expect(state().currentReplay).toBe(replay);
    controller.updateReplayBoard(a);
    controller.goBackFromReplay();
    expect(state()).toMatchObject({ screen: 'gameOver', replayOrigin: null });
    expect(state().currentReplay).toBe(own);
    expect(renderer.drawMap).toHaveBeenLastCalledWith(live);
  });

  it('skips a restore if History never drew a frame', async () => {
    await openHistory();
    controller.goBackFromReplay();
    expect(state().screen).toBe('gameOver');
    expect(renderer.drawMap).not.toHaveBeenCalled();
  });

  it.each(['normal', 'failed step'])(
    'restores the live board exactly once before spectating (%s)',
    async mode => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const live = await openHistory();
      controller.updateReplayBoard(a);
      if (mode === 'failed step') {
        renderer.update.mockImplementationOnce(fail);
        expect(() => controller.updateReplayBoard(b)).toThrow('Failed to render');
        expect(error).toHaveBeenCalledOnce();
      } else controller.updateReplayBoard(b);
      renderer.drawMap.mockClear();
      controller.goBackFromReplay();
      expect(state()).toMatchObject({ screen: 'gameOver', error: null });
      await controller.startSpectate();
      expect(renderer.drawMap).toHaveBeenCalledExactlyOnceWith(live);
      expect(renderer.update).toHaveBeenLastCalledWith(live, state().gameState);
    }
  );

  it('allows Back after a failed redraw but waits for a full board before Spectate', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const live = await openHistory();
    controller.updateReplayBoard(a);
    renderer.drawMap.mockImplementationOnce(fail).mockImplementationOnce(fail);
    controller.goBackFromReplay();
    expect(state()).toMatchObject({
      screen: 'gameOver',
      replayOrigin: null,
      error: expect.stringContaining('redraw'),
    });
    await controller.startSpectate();
    expect(state()).toMatchObject({ screen: 'gameOver', humanEliminated: true });
    expect(renderer.update).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(2);
    await controller.startSpectate();
    expect(renderer.drawMap).toHaveBeenLastCalledWith(live);
    expect(state()).toMatchObject({ screen: 'playing', error: null });
    expect(renderer.update).toHaveBeenCalledWith(live, state().gameState);
  });
});
