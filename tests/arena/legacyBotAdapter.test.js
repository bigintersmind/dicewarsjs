import { adaptLegacyBot } from '../../src/arena/legacyBotAdapter.js';
import { createBotState } from '../../src/arena/botState.js';
import { createGame, isValidAttack } from '../../src/engine/index.js';
import { BUILT_IN_BOTS } from '../../src/arena/builtInBots.js';
import { runArena } from '../../src/arena/arenaRunner.js';
import { runMatch } from '../../src/arena/matchRunner.js';
import { ai_default } from '../../src/ai/ai_default.js';

afterEach(() => vi.restoreAllMocks());

it('keeps the ninth seat playable for every legacy bot without a silent forfeit', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const count of [4, 9]) {
    const state = createGame({ seed: 7, playerCount: count });
    const seat = count - 1;
    const view = { ...state, currentPlayerIndex: state.turnOrder.indexOf(seat) };
    for (const bot of BUILT_IN_BOTS.filter(
      b => !b.persona && !['ai_ppo', 'ai_bc'].includes(b.id)
    )) {
      const move = bot.fn(createBotState(view, seat));
      if (move) expect(isValidAttack(view, move.from, move.to)).toBe(true);
    }
  }
  expect(warn).not.toHaveBeenCalled();
});

it('passes through the decision stream, pads unused seats and translates legacy choices', () => {
  const state = createGame({ seed: 42, playerCount: 4 });
  const actor = state.turnOrder[0];
  const botState = createBotState(state, actor);
  let view;
  const bot = adaptLegacyBot(game => {
    game.set_area_tc(game.get_pn());
    view = game;
    game.area_from = 1;
    game.area_to = 2;
    return 1;
  }, 'probe');
  expect(bot.name).toBe('probe');
  expect(bot(botState)).toEqual({ from: 1, to: 2 });
  expect(view.random).toBe(botState.random);
  expect(view.get_pn()).toBe(actor);
  expect(view.player).toHaveLength(8);
  expect(view.adat[0]).toMatchObject({ size: 0, arm: -1 });
  expect(adaptLegacyBot(() => 0)(botState)).toBeNull();
});

it('shows every seat its real counts and zeroes only the padding', () => {
  const state = createGame({ seed: 42, playerCount: 3 });
  // Give each count its own value, so no two fields can be swapped unnoticed.
  const players = state.players.map(p => ({
    ...p,
    territoryCount: 10 + p.id,
    diceCount: 20 + p.id,
    largestGroup: 30 + p.id,
    stock: 40 + p.id,
  }));
  const botState = createBotState({ ...state, players }, 0);
  let seen;
  const bot = adaptLegacyBot(game => {
    seen = game.player;
    return 0;
  }, 'probe');
  bot(botState);
  expect(seen).toEqual([
    ...[0, 1, 2].map(id => ({
      area_c: 10 + id,
      dice_c: 20 + id,
      area_tc: 30 + id,
      dice_jun: 0,
      stock: 40 + id,
    })),
    ...Array(5).fill({ area_c: 0, dice_c: 0, area_tc: 0, dice_jun: 0, stock: 0 }),
  ]);

  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const field of ['territories', 'totalDice', 'connectedTerritories', 'reinforcements']) {
    const renamed = botState.players.map(({ [field]: value, ...p }) => ({ ...p, renamed: value }));
    expect(() => bot({ ...botState, players: renamed })).toThrow(field);
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining(field));
  }
});

it('counts a throw as a bot error but ends the turn exactly as a voluntary stop would', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  // Attack once per turn, then give up. Only the way of giving up differs.
  function field(giveUp) {
    let attacked = false;
    const fn = adaptLegacyBot(game => {
      attacked = !attacked && ai_default(game) !== 0;
      return attacked ? 1 : giveUp();
    }, 'quitter');
    return [
      { name: 'quitter', fn },
      { name: 'Default', fn: adaptLegacyBot(ai_default, 'Default') },
    ];
  }
  const crash = () => {
    throw new Error('broken');
  };
  const options = { seed: 5, maxTurns: 12, recordTrajectory: true };
  const stopped = runMatch({ ...options, bots: field(() => 0) });
  const threw = runMatch({ ...options, bots: field(crash) });
  expect(threw.trajectory.actions).toEqual(stopped.trajectory.actions);
  expect(threw.finalState).toEqual(stopped.finalState);
  expect(stopped.botStats[0]).toMatchObject({ errors: 0, attacksMade: expect.any(Number) });
  expect(threw.botStats[0].attacksMade).toBeGreaterThan(0);
  expect(threw.botStats[0].turns).toBeGreaterThan(0);
  expect(threw.botStats).toEqual([
    { ...stopped.botStats[0], errors: threw.botStats[0].turns },
    stopped.botStats[1],
  ]);
  expect(warn).toHaveBeenCalledWith('Legacy bot "quitter" threw: broken');

  const { flagged } = runArena({ bots: field(crash), gameCount: 1 });
  expect(flagged).toMatchObject([{ name: 'quitter', errorFraction: 1 }]);
});
