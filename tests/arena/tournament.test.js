import { runSingleElimination } from '../../src/arena/tournament.js';
import { adaptLegacyBot } from '../../src/arena/legacyBotAdapter.js';
import { ai_example } from '../../src/ai/ai_example.js';
import { ai_default } from '../../src/ai/ai_default.js';

const bots = Array.from('ABCDE', (name, i) => ({
  name,
  fn: adaptLegacyBot(i % 2 ? ai_default : ai_example),
}));
afterEach(() => vi.restoreAllMocks());

it('advances by series wins, then Elo, and crowns the bracket winner even with fewer points', () => {
  const progress = [];
  const result = runSingleElimination({
    bots,
    gamesPerRound: 2,
    onMatchComplete: (round, game) => progress.push([round, game]),
  });
  expect(result.rounds.map(round => round.map(m => m.botNames.join('')))).toEqual([
    ['AB', 'AB', 'CD', 'CD'],
    ['BC', 'BC'],
    ['BE', 'BE'],
  ]);
  expect(progress).toEqual([
    [0, 0],
    [0, 1],
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
    [2, 0],
    [2, 1],
  ]);
  const final = result.rounds.at(-1);
  expect(final.every(m => m.result.winnerName === 'E')).toBe(true);
  expect(final[0].playerIndices).toEqual([1, 4]);
  expect(result.standings[0].name).toBe('B');
  expect(result.champion).toBe('E');

  // Three points for a win and one for a draw, over the games each bot played.
  const matches = result.rounds.flat();
  for (const row of result.standings) {
    const own = matches.filter(m => m.botNames.includes(row.name));
    const wins = own.filter(m => m.result.winnerName === row.name).length;
    const draws = own.filter(m => m.result.winner === null).length;
    expect(row).toMatchObject({
      wins,
      losses: own.length - wins - draws,
      points: 3 * wins + draws,
      gamesPlayed: own.length,
      errors: 0,
      invalidMoves: 0,
      maxMovesHit: 0,
    });
  }
  expect(result.standings).toEqual(
    [...result.standings].sort((a, b) => b.points - a.points || b.elo - a.elo)
  );
});

it('breaks tied series and tied points by Elo, not by seed order', () => {
  // Bots that never attack draw at the turn cap, and land then dice still rank them for Elo.
  // On this seed the second seed finishes ahead, so seed order and Elo disagree.
  const passive = Array.from('PQ', name => ({ name, fn: () => null }));
  const config = { bots: passive, baseSeed: 3, maxTurns: 2 };
  const { standings, champion } = runSingleElimination({ ...config, gamesPerRound: 1 });
  expect(standings.map(row => [row.name, row.points])).toEqual([
    ['Q', 1],
    ['P', 1],
  ]);
  expect(standings[0].elo).toBeGreaterThan(standings[1].elo);
  expect(champion).toBe('Q');
});

it('rejects unfair setups and flags a bot that never plays', () => {
  expect(() => runSingleElimination({ bots, handicap: { playerId: 0, level: 1 } })).toThrow(
    /handicap/
  );
  expect(() => runSingleElimination({ bots: [bots[0], bots[0]] })).toThrow(/unique/);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const broken = {
    name: 'bad',
    fn: () => {
      throw new Error('crashed');
    },
  };
  const result = runSingleElimination({ bots: [bots[0], broken], maxTurns: 4 });
  expect(result.flagged).toMatchObject([{ name: 'bad', errors: 6, turns: 6, errorFraction: 1 }]);
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Tournament.*bad/));
  expect(result.rounds.flat().every(m => m.result.finalState.config.handicap === null)).toBe(true);
});
