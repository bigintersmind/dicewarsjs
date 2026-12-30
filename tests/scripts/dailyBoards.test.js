// Most of these dates were picked because their boards show one rule. Tuning Lookahead, Strategist
// or Adaptive can change that, and so does a new DAILY_VERSION. If a board stops showing its rule,
// pick another date instead of typing in its new numbers. After a tuning, leave dailyBoards.js
// alone, and write in the new result where a test compares the survey with it. Balanced also plays
// the three opponents, so changing it changes the boards. docs/DAILY_CONQUEST.md has the steps.
import { selectBoard, surveyBoard } from '../../scripts/lib/daily-boards.mjs';
import { createDailyChallenge, dailyCandidateSeed } from '../../src/game/dailyChallenge.js';
import { createGame } from '../../src/engine/index.js';
import { resolveMapSize } from '../../src/utils/config.js';
import { createReplayFromState } from '../../src/arena/replayFormat.js';
import { verifyDailyReplay } from '../../src/game/verifyDailyReplay.js';

function candidate(date, attempt = 0) {
  const { mapSize, playerCount } = createDailyChallenge(date);
  return createGame({
    seed: dailyCandidateSeed(date, attempt),
    playerCount,
    ...resolveMapSize(mapSize),
  });
}

it.each([
  // Each failing board misses just one requirement. The last one meets both win floors exactly.
  ['2027-02-04', 1, 15, 8, 5, false],
  ['2027-02-11', 6, 22, 3, 5, false],
  ['2028-01-13', 1, 21, 10, 1, false],
  ['2027-03-21', 0, 16, 4, 4, true],
])(
  'screens wins and distinct winning openings on %s',
  (date, attempt, wins, simplerWins, openings, accepted) => {
    const result = surveyBoard(candidate(date, attempt));
    expect(result).toMatchObject({ wins, simplerWins, openings, accepted });
  }
);

it('replaces a difficult human-first board with a tested seed, leaving the daily rules alone', () => {
  const date = '2027-01-01';
  const challenge = createDailyChallenge(date);
  const raw = candidate(date);
  expect(raw.turnOrder[0]).toBe(0);
  expect(surveyBoard(raw)).toMatchObject({ wins: 14, accepted: false });

  const result = selectBoard(date, challenge);
  expect(result).toMatchObject({
    attempt: 2,
    seed: challenge.seed,
    wins: challenge.botWins,
    simplerWins: 13,
    openings: 5,
    accepted: true,
  });
  const replay = createReplayFromState(result.firstWin);
  expect(verifyDailyReplay(date, replay)).toMatchObject({ ok: true, won: true });
  expect(verifyDailyReplay(date, { ...replay, config: raw.config })).toMatchObject({
    code: 'wrong_board',
  });
});

it.each(['2027-04-01', '2032-09-11'])('replaces a board with no observed win on %s', date => {
  expect(surveyBoard(candidate(date))).toMatchObject({ wins: 0, firstWin: null, accepted: false });
  const challenge = createDailyChallenge(date);
  const result = selectBoard(date, challenge);
  expect(result).toMatchObject({ seed: challenge.seed, wins: challenge.botWins, accepted: true });
  expect(result.attempt).toBeGreaterThan(0);
});

it('can rate a live board without replacing it or counting the bots’ prelude as an opening', () => {
  const date = '2026-12-30';
  const challenge = createDailyChallenge(date);
  const result = selectBoard(date, challenge);
  expect(result).toMatchObject({
    attempt: 0,
    seed: challenge.seed,
    wins: 4,
    openings: 2,
    accepted: false,
  });
});
