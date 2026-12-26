import { runMatch, validateField } from './matchRunner.js';
import { createArenaAccumulator, accumulateMatch, flaggedBots } from './arenaAccumulator.js';

/**
 * @typedef {Object} TournamentResult
 * @property {Object[]} standings - Ordered by points, then Elo.
 * @property {import('./botErrorReport.js').FlaggedBot[]} flagged
 * @property {Array<Array<{botNames:string[], playerIndices:number[], result:import('./matchRunner.js').MatchResult}>>} rounds
 * @property {number} totalGames
 * @property {number} failedGames
 * @property {string|null} champion - Follows the bracket even when the points leader differs.
 */

/**
 * Play gamesPerRound matches per pairing, breaking tied series by Elo.
 * @returns {TournamentResult}
 */
export function runSingleElimination(config) {
  const {
    bots,
    baseSeed = 1,
    gamesPerRound = 3,
    maxTurns,
    onMatchComplete,
    onMatchFailed,
    retainMatches = true,
    recordHistory,
    recordTrajectory,
  } = config;
  validateField(config, 'runSingleElimination');
  const acc = createArenaAccumulator(bots);
  const rounds = [];
  let seed = baseSeed;
  let totalGames = 0;
  let failedGames = 0;

  function playSeries(indices) {
    const field = indices.map(i => bots[i]);
    const round = rounds.length - 1;
    const wins = [0, 0];
    for (let game = 0; game < gamesPerRound; game++) {
      const matchSeed = seed++;
      let result;
      try {
        result = runMatch({
          bots: field,
          seed: matchSeed,
          maxTurns,
          recordHistory,
          recordTrajectory,
        });
      } catch (err) {
        console.error(`[Tournament] Elimination match failed (seed ${matchSeed}):`, err.message);
        failedGames++;
        onMatchFailed?.(round, game, err);
        continue;
      }
      totalGames++;
      accumulateMatch(acc, result);
      if (result.winner !== null) wins[result.winner]++;
      if (retainMatches)
        rounds[round].push({
          botNames: field.map(b => b.name),
          playerIndices: [...indices],
          result,
        });
      onMatchComplete?.(round, game, result);
    }
    return wins;
  }

  let bracket = bots.map((_, i) => i);
  while (bracket.length > 1) {
    rounds.push([]);
    const next = [];
    for (let i = 0; i < bracket.length; i += 2) {
      const a = bracket[i];
      const b = bracket[i + 1];
      if (b === undefined) {
        next.push(a); // Unpaired last seat gets a bye.
        continue;
      }
      const [left, right] = playSeries([a, b]);
      const difference = left - right || acc.ratings[bots[a].name] - acc.ratings[bots[b].name];
      next.push(difference >= 0 ? a : b);
    }
    bracket = next;
  }

  const standings = bots
    .map(({ name }) => {
      const { wins, draws, gamesPlayed, errors, invalidMoves, maxMovesHit } = acc.accum[name];
      return {
        name,
        wins,
        losses: gamesPlayed - wins - draws,
        gamesPlayed,
        elo: acc.ratings[name],
        points: 3 * wins + draws,
        errors,
        invalidMoves,
        maxMovesHit,
      };
    })
    .sort((a, b) => b.points - a.points || b.elo - a.elo);

  return {
    standings,
    flagged: flaggedBots(acc, bots, { label: '[Tournament]' }),
    rounds,
    totalGames,
    failedGames,
    champion: bots[bracket[0]]?.name ?? null,
  };
}
