import {
  createDailyChallenge,
  dailyDate,
  dailyIdForDate,
  dailyRating,
  DAILY_TRIALS,
  FIRST_RATED_BOARD,
  FIRST_SCREENED_BOARD,
  formatDailyDate,
  isDailyId,
} from '../../src/game/dailyChallenge.js';
import { DAILY_BOARDS } from '../../src/game/dailyBoards.js';
import { createGame, simulateGame } from '../../src/engine/index.js';
import { ai_default } from '../../src/ai/ai_default.js';
import { createReplayFromState } from '../../src/arena/replayFormat.js';
import { verifyDailyReplay } from '../../src/game/verifyDailyReplay.js';
import { playTrial } from '../../scripts/lib/daily-boards.mjs';
import { resolveMapSize } from '../../src/utils/config.js';
import { createHash } from 'node:crypto';

const calendarEnd = Date.parse(FIRST_RATED_BOARD) + (DAILY_BOARDS.length / 4) * 86400000;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Daily Conquest recipe', () => {
  it('uses the UTC day, including across time-zone and year boundaries', () => {
    expect(dailyDate(new Date('2026-09-07T23:59:59-05:00'))).toBe('2026-09-08');
    expect(dailyDate(new Date('2027-01-01T00:30:00+09:00'))).toBe('2026-12-31');
  });

  it('recreates the exact initial board, and the exact game that follows', () => {
    const recipe = createDailyChallenge('2026-09-07');
    const config = { ...recipe, ...resolveMapSize(recipe.mapSize) };
    const first = createGame(config);
    expect(first.config.handicap).toBeNull();

    // The deployed Worker must reproduce both the initial map and the full
    // sequence of bot decisions, battles and reinforcements. Changing a
    // board that may already have been played requires a DAILY_VERSION bump and a
    // Worker deploy.
    expect(createHash('sha256').update(JSON.stringify(first)).digest('hex')).toBe(
      'a1c2eccd124fe9b17a2f6b11f09a343021e6629a708d7e39dc76c73e0166184c'
    );

    const played = simulateGame({ config, aiAssignments: Array(4).fill(ai_default) });
    expect(played.completed).toBe(true);
    const tape = played.finalState.history
      .map(e => (e.type === 'ATTACK' ? `A${e.from}-${e.to}:${e.result.success ? 1 : 0}` : 'E'))
      .join(',');
    expect(createHash('sha256').update(tape).digest('hex')).toBe(
      '3bc62497f23f34b3cfcc45569e0ed08c5e79accb31b3ba10d951ff5380d05829'
    );

    expect(recipe.aiAssignments).toEqual([null, 'ai_default', 'ai_default', 'ai_default']);
    expect(createDailyChallenge('2026-09-08').seed).not.toBe(recipe.seed);
  });

  it('keeps every launch seed and rates the two tough boards without changing them', () => {
    const seeds = [2573483546, 2590261165, 2338596880, 2355374499, 2573630641, 2556853022];
    for (const [index, seed] of seeds.entries()) {
      const date = `2026-12-${26 + index}`;
      expect(createDailyChallenge(date)).toMatchObject({ id: `daily-v1-${date}`, seed });
    }
    expect(createDailyChallenge('2026-12-29')).toMatchObject({ rating: 5, botWins: 9 });
    expect(createDailyChallenge('2026-12-30')).toMatchObject({ rating: 5, botWins: 4 });
    expect(createDailyChallenge('2027-01-01')).toMatchObject({
      seed: 176997931,
      rating: 2,
      botWins: 33,
      difficulty: 'hard',
      luck: 0,
    });
  });

  it('keeps every published board and win count', () => {
    // The deployed Worker has its own copy of these rows and refuses any other seed.
    // Extending the calendar only appends, so the hash still holds.
    const published = DAILY_BOARDS.slice(0, 7311 * 4);
    expect(createHash('sha256').update(published).digest('hex')).toBe(
      '0bc44368abe031ffa4676395644f2ae23d238873336dc814b7f13a154a0fef22'
    );
  });

  it('rates fewer bot wins as harder and keeps the endpoints inclusive', () => {
    for (const [rating, min, max] of [
      [1, 36, 64],
      [2, 31, 35],
      [3, 27, 30],
      [4, 22, 26],
      [5, 0, 21],
    ]) {
      expect(dailyRating(min)).toBe(rating);
      expect(dailyRating(max)).toBe(rating);
    }
  });

  it('gives the human the first move on every screened board, including leap days', () => {
    expect(DAILY_BOARDS).toMatch(/^(?:\d{4})+$/);
    expect(calendarEnd).toBeGreaterThanOrEqual(Date.UTC(2047, 0, 1));
    const seeds = new Set();
    const ratings = new Set();
    const failures = [];
    for (let day = Date.parse(FIRST_SCREENED_BOARD); day < calendarEnd; day += 864e5) {
      const date = dailyDate(new Date(day));
      const { seed, mapSize, playerCount, rating, botWins } = createDailyChallenge(date);
      const game = createGame({ seed, playerCount, ...resolveMapSize(mapSize) });
      if (seeds.has(seed) || game.turnOrder[0] !== 0 || botWins < 16 || botWins > DAILY_TRIALS) {
        failures.push(date);
      }
      ratings.add(rating);
      seeds.add(seed);
    }
    expect(failures).toEqual([]);
    expect(ratings).toEqual(new Set([1, 2, 3, 4, 5]));
  }, 30_000);

  it('uses a screened board with its rating and a fresh identity if the calendar runs out', () => {
    const date = dailyDate(new Date(calendarEnd));
    expect(createDailyChallenge(date)).toEqual({
      ...createDailyChallenge(FIRST_SCREENED_BOARD),
      date,
      id: dailyIdForDate(date),
    });
  });

  it('reproduces a leaderboard-verifiable win for every day of the first year', async () => {
    // The full 64-trial survey for all years runs separately with npm run daily:boards.
    const lost = [];
    for (let day = Date.parse(FIRST_RATED_BOARD); day < Date.UTC(2028, 0, 1); day += 864e5) {
      const date = dailyDate(new Date(day));
      const { seed, playerCount, mapSize } = createDailyChallenge(date);
      const initial = createGame({ seed, playerCount, ...resolveMapSize(mapSize) });
      let won = false;
      for (let trial = 0; trial < DAILY_TRIALS; trial++) {
        const game = playTrial(initial, trial);
        if (game.winner !== 0) continue;
        won = verifyDailyReplay(date, createReplayFromState(game)).won;
        break;
      }
      if (!won) lost.push(date);
      await new Promise(resolve => setImmediate(resolve));
    }
    expect(lost).toEqual([]);
  }, 120_000);

  it('returns independent lineups and rejects impossible dates', () => {
    const recipe = createDailyChallenge('2026-09-07');
    recipe.aiAssignments[1] = 'ai_conqueror';
    expect(createDailyChallenge('2026-09-07').aiAssignments[1]).toBe('ai_default');
    // A well-shaped but impossible date must not escape as a RangeError.
    for (const date of [
      '2026-02-30',
      '2026-13-01',
      '2026-00-10',
      '9999-99-99',
      'tomorrow',
      '2026-9-7',
    ]) {
      expect(() => createDailyChallenge(date)).toThrow(/valid YYYY-MM-DD date/);
    }
    expect(createDailyChallenge('2028-02-29').date).toBe('2028-02-29');
  });

  it('recognises only ids of the current recipe version', () => {
    const recipe = createDailyChallenge('2026-09-07');
    expect(dailyIdForDate('2026-09-07')).toBe(recipe.id);
    expect(isDailyId(recipe.id)).toBe(true);

    for (const id of [
      'daily-v2-2026-09-07', // a future recipe's results must not be counted as ours
      'daily-v1-2026-9-7',
      'daily-v1-2026-09-07-extra',
      'dicewars_daily_v1',
      '',
      null,
      undefined,
      42,
      { id: 'daily-v1-2026-09-07' },
    ]) {
      expect(isDailyId(id)).toBe(false);
    }
  });

  it('names the board’s UTC date, not the reader’s local day', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    const boardMidnight = new Date('2026-09-07T00:00:00Z');
    expect(boardMidnight.getUTCDate() - boardMidnight.getDate()).toBe(1);

    // Locale-independent: the same fields, the difference being the zone.
    expect(formatDailyDate('2026-09-07')).toBe(
      boardMidnight.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      })
    );
    expect(formatDailyDate('2026-09-07')).not.toBe(
      boardMidnight.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    );
  });
});
