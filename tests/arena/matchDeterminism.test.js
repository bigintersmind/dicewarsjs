/**
 * Same-seed match determinism (issue #151).
 *
 * The engine has always been seed-deterministic; these tests lock in the bot
 * layer too. The three formerly-`Math.random` bots (Example, Default, Adaptive)
 * must draw from the seeded per-decision RNG so that a match is a pure function
 * of its seed — the guarantee `npm run arena`'s single-seed ELO, replay
 * debugging, and the ML pipeline's seed-range sharding (D-13) all rely on.
 */
import { runMatch } from '../../src/arena/matchRunner.js';
import { BUILT_IN_BOTS } from '../../src/arena/builtInBots.js';

/** The three stochastic bots plus the deterministic Defensive and Strategist. */
const FIELD_NAMES = ['Example', 'Default', 'Adaptive', 'Defensive', 'Strategist'];

function fieldBots() {
  return FIELD_NAMES.map(name => {
    const bot = BUILT_IN_BOTS.find(b => b.name === name);
    if (!bot) throw new Error(`Built-in bot "${name}" not found`);
    return { name: bot.name, fn: bot.fn };
  });
}

describe('same-seed match determinism (issue #151)', () => {
  // Seed 19 reaches Defensive's equal-dice tie-break, which the other three seeds never do.
  it.each([11, 42, 1337, 19])(
    'repeated runMatch calls with seed %i produce byte-identical results',
    seed => {
      const run = () => runMatch({ bots: fieldBots(), seed, maxTurns: 300 });
      const a = run();
      const b = run();

      expect(b.turnCount).toBe(a.turnCount);
      expect(b.winner).toBe(a.winner);
      expect(b.placements).toEqual(a.placements);
      expect(b.botStats).toEqual(a.botStats);
      expect(JSON.stringify(b.finalState)).toBe(JSON.stringify(a.finalState));

      // Reproducible is not enough — it must be reproducibly CORRECT. An
      // all-forfeit game (e.g. a broken `game.random` threading that throws on
      // every decision) is byte-identical too. Prove the bots actually played:
      // real attacks happened and none of the now-`game.random`-dependent bots
      // errored out of their turns.
      const totalAttacks = a.botStats.reduce((n, s) => n + s.attacksMade, 0);
      expect(totalAttacks).toBeGreaterThan(0);
      for (const s of a.botStats) expect(s.errors).toBe(0);
    }
  );

  it('stochastic bots still vary across different seeds', () => {
    // Not flaky: every value here is a pure function of the seed, so this
    // either always passes or always fails for a given implementation.
    const turnCounts = [1, 2, 3, 4, 5].map(
      seed => runMatch({ bots: fieldBots(), seed, maxTurns: 300 }).turnCount
    );
    expect(new Set(turnCounts).size).toBeGreaterThan(1);
  });
});
