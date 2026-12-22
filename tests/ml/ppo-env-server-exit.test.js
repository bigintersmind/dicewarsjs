// Run the real server over TCP to the two exits that no smoke script reaches.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runServer } from '../../scripts/lib/ppo-smoke.mjs';
import { scratchDir } from '../helpers/script.js';

const dir = scratchDir();

it('saves the league on SIGTERM instead of losing the episodes since the last dump', async () => {
  let finished = 0;
  await runServer({
    opponents: 'ai_default',
    // Only the signal can write the file. The next periodic dump is far away.
    args: ['--max-turns=8', `--league-state-dir=${dir}`, '--league-dump-every=100000'],
    timeout: 20_000,
    expectedCode: 143,
    onStderr: () => {},
    onFrame(frame, _socket, _bytes, child) {
      // Keep answering: the server handles the signal between episodes.
      if (!frame.terminal) return frame.numEdges - 1;
      if (++finished === 2) child.kill('SIGTERM');
    },
  });
  const saved = JSON.parse(readFileSync(join(dir, 'league-state-1.json'), 'utf8'));
  expect(saved.episodeCount).toBeGreaterThanOrEqual(2);
}, 30_000);

it('aborts after a long run of episodes in which the learner never acts', async () => {
  let stderr = '';
  const onFrame = vi.fn();
  await runServer({
    opponents: 'ai_default',
    // A match with no turns is the quickest episode without a decision.
    args: ['--max-turns=0'],
    timeout: 20_000,
    expectedCode: 1,
    onStderr: text => (stderr += text),
    onFrame,
  });
  expect(stderr).toMatch(/fatal:.*1001 consecutive zero-decision episodes/);
  expect(onFrame).not.toHaveBeenCalled();
}, 30_000);
