// Whole games for the hand-written bots, pinned as a hash of every move. The rule tests
// miss a flipped tie-break or a dropped weight. A failure here means a bot plays
// differently: if that is the point of the change, measure it with `npm run arena:sweep`
// and update the hashes. Every game seats Default and Defensive, so a change to either
// moves all of them.
import { createHash } from 'node:crypto';
import { runMatch } from '../../src/arena/matchRunner.js';
import { BUILT_IN_BOTS } from '../../src/arena/builtInBots.js';

const bot = id => BUILT_IN_BOTS.find(b => b.id === id);

it.each([
  ['ai_example', ['83d28b54506487be', '37016ca165410ed9']],
  ['ai_default', ['55d5e422dfb3c889', '588918f05ad218ca']],
  ['ai_defensive', ['ab629cab624eeb23', 'b454e9223bb166c3']],
  ['ai_adaptive', ['9a4d077b9313cdba', 'd477a475ed55bfd7']],
  ['ai_strategist', ['375e271a3c584bb9', '269458f68c8646fc']],
  ['ai_lookahead', ['d2fcb2f710dc7377', 'bd24932a2bba1a0c']],
  ['ai_expectimax', ['091f2671da76898f', '7df6f9a70101f4ae']],
])('%s plays the same games', (id, expected) => {
  const played = [1, 2].map(seed => {
    const { winner, trajectory } = runMatch({
      bots: [id, 'ai_default', id, 'ai_defensive'].map((seat, i) => ({
        ...bot(seat),
        name: `${seat} ${i}`,
      })),
      seed,
      recordTrajectory: true,
    });
    expect(winner).not.toBeNull();
    const tape = trajectory.actions
      .map(({ type, from, to }) => (type === 'ATTACK' ? `A${from}-${to}` : 'E'))
      .join();
    return createHash('sha256').update(tape).digest('hex').slice(0, 16);
  });
  expect(played).toEqual(expected);
});
