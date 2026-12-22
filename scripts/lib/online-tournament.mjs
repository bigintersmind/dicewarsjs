import { DEFAULT_RATING } from '../../src/arena/elo.js';

const utcDay = isoTime => isoTime.slice(0, 10);

/**
 * Seed a run from its UTC date, e.g. 20261221. A push or a manual dispatch can
 * run the tournament again on the same day, so put the number of earlier runs in
 * front of the date (120261221, 220261221). Adding the count to the date instead
 * would replay all but a few of the same games, because game i uses seed + i.
 */
export function tournamentSeed(updatedAt, history) {
  const day = utcDay(updatedAt);
  const earlierRuns = history.filter(entry => entry.date === day).length;
  return earlierRuns * 100_000_000 + Number(day.replaceAll('-', ''));
}

// Derive both published views from the same ranked survivors. Excluded bots
// remain visible in the diagnostics but cannot seed tomorrow's ratings.
export function tournamentReport({ result, previous, replays, updatedAt }) {
  if (!Array.isArray(result.flagged)) {
    throw new Error('Missing result.flagged. Refusing to publish unchecked ratings.');
  }
  const excluded = new Set(result.flagged.map(bot => bot.name));
  const flagged = result.flagged.map(
    ({ name, errors, invalidMoves, maxMovesHit = 0, errorFraction }) => ({
      name,
      errors,
      invalidMoves,
      maxMovesHit,
      errorFraction: +errorFraction.toFixed(3),
    })
  );
  const bots = result.bots
    .filter(bot => !excluded.has(bot.name))
    .map(bot => ({
      name: bot.name,
      elo: Math.round(bot.elo),
      previousElo: Math.round(previous.ratings[bot.name] ?? DEFAULT_RATING),
      wins: bot.wins,
      gamesPlayed: bot.gamesPlayed,
      winRate: bot.gamesPlayed > 0 ? +(bot.wins / bot.gamesPlayed).toFixed(3) : 0,
      avgPlacement: bot.avgPlacement,
      attackWinRate: bot.attackWinRate,
      errors: bot.errors,
      invalidMoves: bot.invalidMoves,
      maxMovesHit: bot.maxMovesHit,
    }));
  return {
    leaderboard: {
      updatedAt,
      tournamentCount: previous.tournamentCount + 1,
      totalGamesPlayed: previous.totalGamesPlayed + result.totalGames,
      bots,
      flagged,
      replays,
    },
    entry: {
      date: utcDay(updatedAt),
      gamesPlayed: result.totalGames,
      failedGames: result.failedGames,
      botCount: result.bots.length,
      champion: bots[0]?.name ?? null,
      standings: bots.map(({ name, elo, wins, errors }) => ({ name, elo, wins, errors })),
      flagged,
    },
    excluded,
  };
}
