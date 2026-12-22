import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { interruptScript, runScript, scratchDir } from '../helpers/script.js';
import { deserializeTrajectory } from '../../src/arena/trajectoryExport.js';
import {
  aggregateStats,
  chunkSeeds,
  expandFieldTokens,
  generateShard,
  makeFileWriter,
  resolveSeats,
} from '../../scripts/lib/selfplay-core.mjs';

const tmp = scratchDir();

it('canonicalizes mirror seats before numbering and splits seeds without gaps or empty shards', () => {
  const bots = resolveSeats(expandFieldTokens(['2XLookahead', 'Default', 'lookahead']));
  expect(bots.map(b => b.name)).toEqual(['Lookahead#1', 'Lookahead#2', 'Default', 'Lookahead#3']);
  expect(bots[0].fn).toBe(bots[3].fn);
  expect(() => expandFieldTokens(['0xDefault'])).toThrow(/multiplier/);
  expect(chunkSeeds(4, 7, 3)).toEqual([
    [4, 5, 6],
    [7, 8],
    [9, 10],
  ]);
  expect(chunkSeeds(4, 2, 5)).toEqual([[4], [5]]);
});

it.each([
  [
    'errors',
    () => {
      throw new Error('broken');
    },
  ],
  ['invalidMoves', () => ({ from: 0, to: 0 })],
])('never trains on forced STOPs caused by %s', (signal, fn) => {
  const write = vi.fn();
  const bots = [...resolveSeats(['Strategist']), { name: 'Bad', fn }];
  const shard = generateShard({ bots, seeds: [3], maxTurns: 4, write });
  expect(write).not.toHaveBeenCalled();
  expect(shard).toMatchObject({
    written: 0,
    quarantined: 1,
    failed: 0,
    summaries: [{ quarantineSignal: signal }],
  });
});

it('quarantines capped turns, groups failures and reports how far an aborted shard got', () => {
  const progress = [];
  const shard = generateShard({
    seeds: [3, 5, 4, 1, 2, 6, 7],
    onProgress: p => progress.push(p.done),
    progressEvery: 1,
    runMatchFn: ({ seed }) => {
      if (seed !== 3) throw new Error(seed === 1 ? '' : 'boom');
      return {
        placements: [0, 1],
        winner: 0,
        turnCount: 1,
        trajectory: { actions: [] },
        botStats: [{}, { maxMovesHit: 1 }],
      };
    },
  });
  expect(shard).toMatchObject({ aborted: true, failed: 4, quarantined: 1, written: 0 });
  expect(progress).toEqual([1, 5]);
  expect(aggregateStats(shard.summaries, ['A', 'B'])).toMatchObject({
    cleanGames: 0,
    quarantineBySignal: { maxMovesHit: 1, failed: 4 },
    failureSamples: [
      { error: 'boom', count: 3, firstSeed: 2 },
      { error: 'unknown error', count: 1, firstSeed: 1 },
    ],
    actionCounts: { min: 0, p50: 0, p95: 0, mean: 0, max: 0 },
  });
});

it('replays Elo by seed, counting draws without a win and excluding dirty games', () => {
  const games = [
    { seed: 9, placements: [1, 0], winner: null, actionCount: 100 },
    { seed: 2, placements: [0, 1], winner: 0, actionCount: 0 },
    {
      seed: 4,
      placements: [0, 1],
      winner: 0,
      actionCount: 999,
      quarantined: true,
      quarantineSignal: 'errors',
    },
  ];
  const stats = aggregateStats(games, ['A', 'B']);
  expect(stats).toEqual(aggregateStats(games.reverse(), ['A', 'B']));
  expect(stats).toMatchObject({
    totalGames: 3,
    cleanGames: 2,
    quarantinedGames: 1,
    actionCounts: { min: 0, mean: 50, p50: 50, p95: 95, max: 100 },
    bots: [
      { name: 'B', wins: 0, elo: 1201 },
      { name: 'A', wins: 1, winRate: 0.5, elo: 1199 },
    ],
  });
  expect(() => aggregateStats(games, ['A', 'A'])).toThrow(/distinct/);
});

it('flushes full and partial batches exactly once', () => {
  const file = join(tmp, 'batch');
  const writer = makeFileWriter(file);
  const lines = Array.from({ length: 300 }, (_, i) => `${i}\n`);
  lines.forEach(writer.write);
  writer.close();
  writer.close();
  expect(readFileSync(file, 'utf8')).toBe(lines.join(''));
});

const args = [
  '--seed-start',
  '17',
  '--seed-count',
  '5',
  '--max-turns',
  '12',
  '--bots',
  '2xLookahead,Default',
];

it('produces the same seed-ordered mirror games inline and across uneven worker shards', () => {
  const output = join(tmp, 'run.jsonl');
  const run = workers => {
    runScript('selfplay', [...args, '--workers', workers, '--out', output]);
    return readFileSync(output, 'utf8')
      .trim()
      .split('\n')
      .map(line => {
        const record = deserializeTrajectory(line);
        delete record.metadata.timestamp;
        return record;
      });
  };
  const inline = run('1');
  expect(inline.map(r => r.config.seed)).toEqual([17, 18, 19, 20, 21]);
  expect(inline[0].metadata.bots).toEqual(['Lookahead#1', 'Lookahead#2', 'Default']);
  writeFileSync(`${output}.part0`, 'unrelated');
  expect(run('2')).toEqual(inline);
  expect(readFileSync(`${output}.part0`, 'utf8')).toBe('unrelated');
});

it('leaves no files after a throughput run or a failed publish', () => {
  const before = readdirSync(tmp);
  const cli = [...args, '--workers', '2', '--out', tmp];
  expect(runScript('selfplay', [...cli, '--no-write']).stdout).toContain('Clean: 5');
  expect(runScript('selfplay', cli, 1).stderr).toContain('Self-play run failed');
  expect(readdirSync(tmp)).toEqual(before);
});

it.each([
  // 40 seats never fit on the map, so every game fails.
  ['no game is clean', ['--bots', '40xDefault', '--seed-count', '2'], /No clean games/],
  // 31 seats fit on some maps. A run that aborts must not publish those games.
  [
    'the run aborts after some clean games',
    ['--bots', '31xDefault', '--seed-count', '9', '--max-turns', '3'],
    /Run aborted/,
  ],
])('exits 1 without touching the previous corpus when %s', (_, field, reason) => {
  const dir = join(tmp, 'unusable');
  mkdirSync(dir, { recursive: true });
  const output = join(dir, 'run.jsonl');
  writeFileSync(output, 'previous');
  const cli = [...field, '--seed-start', '1', '--workers', '1', '--out', output];
  const { stdout, stderr } = runScript('selfplay', cli, 1);
  expect(stderr).toMatch(reason);
  expect(stdout).toMatch(reason.source.startsWith('No') ? /Clean: 0 / : /Clean: [1-9]/);
  expect(readFileSync(output, 'utf8')).toBe('previous');
  expect(readdirSync(dir)).toEqual(['run.jsonl']);
});

it.each([
  ['SIGINT', '1'],
  ['SIGTERM', '2'],
])(
  'removes only its own staging directory on %s with %s worker(s)',
  async (signal, workers) => {
    const dir = join(tmp, signal);
    mkdirSync(join(dir, '.selfplay-other'), { recursive: true });
    const cli = ['--seed-count', '100000', '--workers', workers, '--out', join(dir, 'run.jsonl')];
    const exit = await interruptScript('selfplay', cli, { dir, prefix: '.selfplay-', signal });
    expect(exit).toEqual({ code: null, signal, stderr: '' });
    expect(readdirSync(dir)).toEqual(['.selfplay-other']);
  },
  30_000
);

it('lets the main thread stop a busy worker without crashing Node', () => {
  // In a child process, because the failure this guards against is an abort.
  const workerData = {
    workerId: 0,
    baseSeats: ['Lookahead', 'Strategist', 'Default'],
    seeds: Array.from({ length: 100_000 }, (_, i) => i),
    maxTurns: 500,
    outPath: null,
  };
  const url = new URL('../../scripts/lib/selfplay-worker.mjs', import.meta.url);
  const source = `import { Worker } from 'node:worker_threads';
    const worker = new Worker(new URL(${JSON.stringify(url.href)}), {
      workerData: ${JSON.stringify(workerData)},
    });
    worker.once('message', async () => { await worker.terminate(); console.log('stopped'); });`;
  const script = join(tmp, 'stop-worker.mjs');
  writeFileSync(script, source);
  const { status, stdout } = spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  expect({ status, stdout }).toEqual({ status: 0, stdout: 'stopped\n' });
}, 30_000);

it('returns worker identity and stack when a field fails to load', async () => {
  const worker = new Worker(new URL('../../scripts/lib/selfplay-worker.mjs', import.meta.url), {
    workerData: { workerId: 3, baseSeats: ['Unknown'], seeds: [1], maxTurns: 5, outPath: null },
  });
  const msg = await new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
  });
  expect(msg).toMatchObject({
    type: 'error',
    workerId: 3,
    message: expect.stringMatching(/Unknown bot/),
    stack: expect.stringMatching(/selfplay-core/),
  });
});

it.each([
  ['--seed-count', '0', /seed-count/],
  ['--workers', '2.5', /workers/],
  ['--bots', 'Default', /at least 2/],
  ['--bots', 'Unknown,Default', /Available:/],
])('rejects %s %s', (flag, value, reason) => {
  expect(runScript('selfplay', [flag, value], 1).stderr).toMatch(reason);
});
