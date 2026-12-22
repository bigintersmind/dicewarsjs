import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tournamentReport, tournamentSeed } from '../../scripts/lib/online-tournament.mjs';
import { runScript, scratchDir } from '../helpers/script.js';
import { DEFAULT_RATING } from '../../src/arena/elo.js';

const scratch = scratchDir();

const bots = ['Broken', 'Healthy', 'Newcomer'].map((name, i) => ({
  name,
  elo: 1400.4 - i * 50,
  wins: 10,
  gamesPlayed: 30,
  avgPlacement: 2.5,
  attackWinRate: 0.55,
  errors: i === 0 ? 25 : 2,
  invalidMoves: 1,
  maxMovesHit: 3,
}));
const broken = { name: 'Broken', errors: 25, invalidMoves: 5, errorFraction: 2 / 3 };
const game = { file: 'replay-1.json', winner: 'Healthy' };

function publish(flagged) {
  return tournamentReport({
    result: { bots, flagged, totalGames: 100, failedGames: 2 },
    previous: { tournamentCount: 4, totalGamesPlayed: 400, ratings: { Healthy: 1280 } },
    replays: [game],
    updatedAt: '2026-07-08T12:00:00Z',
  });
}

it('excludes the flagged leader from both outputs and keeps the same error record', () => {
  const { leaderboard, entry } = publish([broken]);
  const flagged = [{ ...broken, maxMovesHit: 0, errorFraction: 0.667 }];
  expect(leaderboard).toMatchObject({
    tournamentCount: 5,
    totalGamesPlayed: 500,
    flagged,
    replays: [game],
    bots: [
      {
        name: 'Healthy',
        elo: 1350,
        previousElo: 1280,
        winRate: 0.333,
        errors: 2,
        invalidMoves: 1,
        maxMovesHit: 3,
      },
      { name: 'Newcomer', previousElo: DEFAULT_RATING },
    ],
  });
  expect(entry).toEqual({
    date: '2026-07-08',
    gamesPlayed: 100,
    failedGames: 2,
    botCount: 3,
    champion: 'Healthy',
    flagged,
    standings: [
      { name: 'Healthy', elo: 1350, wins: 10, errors: 2 },
      { name: 'Newcomer', elo: 1300, wins: 10, errors: 2 },
    ],
  });
});

it('requires an explicit flag check and never crowns an excluded bot', () => {
  expect(() => publish()).toThrow(/flagged/);
  expect(publish([]).entry).toMatchObject({ champion: bots[0].name, flagged: [] });
  const all = publish(bots.map(bot => ({ ...bot, errorFraction: 1 })));
  expect(all.leaderboard.bots).toEqual([]);
  expect(all.entry).toMatchObject({ champion: null, standings: [] });
  expect(all.entry.flagged).toHaveLength(3);
});

it('gives every day and every run of a day its own games', () => {
  const day = date => ({ date });
  const seed = (at, ...dates) => tournamentSeed(at, dates.map(day));
  const first = seed('2026-12-21T23:59:59.000Z');
  expect(first).toBe(20_808_000);
  expect(seed('2026-12-21T00:00:00.000Z', '2026-12-19', '2026-12-20')).toBe(first);
  // Game i plays seed + i. The daily run has 100 games.
  expect(seed('2026-12-22T06:00:00.000Z', '2026-12-21') - first).toBe(1000);
  expect(seed('2027-01-01T06:00:00.000Z') - seed('2026-12-31T06:00:00.000Z')).toBe(1000);
  const again = seed('2026-12-21T12:00:00.000Z', '2026-12-20', '2026-12-21');
  const third = seed('2026-12-21T12:00:00.000Z', '2026-12-21', '2026-12-21');
  expect([again, third]).toEqual([120_808_000, 220_808_000]);
});

it('plays new games when it runs twice in a day', () => {
  // The script writes to public/data beside its own installation, so run a copy.
  const root = join(scratch, 'install');
  mkdirSync(join(root, 'public/data'), { recursive: true });
  for (const path of ['scripts', 'src']) cpSync(path, join(root, path), { recursive: true });
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  // Pin the day. A drawn game records no replay, and these two are decisive.
  const clock = join(root, 'clock.mjs');
  writeFileSync(
    clock,
    `const now = Date.parse('2026-12-21T06:00:00Z');
     globalThis.Date = class extends Date {
       constructor(...args) { super(...(args.length ? args : [now])); }
     };`
  );
  const env = { ...process.env, NODE_OPTIONS: `--import=${pathToFileURL(clock)}` };
  const read = name => JSON.parse(readFileSync(join(root, 'public/data', name), 'utf8'));
  const seeds = [1, 2].map(run => {
    runScript('run-online-tournament', ['--games', '1'], 0, { cwd: root, env });
    expect(read('leaderboard.json')).toMatchObject({ tournamentCount: run, totalGamesPlayed: run });
    return read('replays/replay-1.json').config.seed;
  });
  expect(read('tournament-history.json').map(e => e.date)).toEqual(['2026-12-21', '2026-12-21']);
  expect(seeds).toEqual([20_808_000, 120_808_000]);
}, 30_000);
