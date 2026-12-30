/**
 * Difficulty-mode preset lineups (#167). Pins the exact bot mix each mode
 * represents — a lineup change should be a conscious roster decision that
 * shows up in this file's diff — plus the slice-to-player-count behavior and
 * the import-time validation that keeps every preset reproducible in the
 * Custom picker.
 */
import {
  DIFFICULTY_MODES,
  lineupForMode,
  assertValidLineup,
  LINEUP_SLOTS,
} from '../../src/ai/difficultyModes.js';
import { AI_STRATEGIES, getAIImplementation } from '../../src/ai/aiConfig.js';
import { adaptLegacyBot } from '../../src/arena/legacyBotAdapter.js';
import { runMatch } from '../../src/arena/matchRunner.js';
import { MAX_GAME_TURNS } from '../../src/engine/constants.js';

describe('DIFFICULTY_MODES', () => {
  it('offers exactly standard, hard, epic — in ladder order (custom is UI-only)', () => {
    expect(Object.keys(DIFFICULTY_MODES)).toEqual(['standard', 'hard', 'epic']);
  });

  it('pins the Standard lineup: all three risk-takers at the default four players', () => {
    expect(DIFFICULTY_MODES.standard.lineup).toEqual([
      null,
      'ai_hothead',
      'ai_brawler',
      'ai_reckless',
      'ai_hothead',
      'ai_brawler',
      'ai_reckless',
      'ai_hothead',
    ]);
  });

  it('pins the Hard lineup: three different bots at the default four players', () => {
    expect(DIFFICULTY_MODES.hard.lineup).toEqual([
      null,
      'ai_default',
      'ai_adaptive',
      'ai_defensive',
      'ai_default',
      'ai_adaptive',
      'ai_defensive',
      'ai_default',
    ]);
  });

  it('pins the Epic lineup: the #164 persona-led roster, verbatim', () => {
    expect(DIFFICULTY_MODES.epic.lineup).toEqual([
      null,
      'ai_conqueror',
      'ai_blitz',
      'ai_survivor',
      'ai_lookahead',
      'ai_strategist',
      'ai_adaptive',
      'ai_default',
    ]);
  });

  it('gives every mode an id matching its key, a name, and a description', () => {
    for (const [key, mode] of Object.entries(DIFFICULTY_MODES)) {
      expect(mode.id).toBe(key);
      expect(mode.name).toBeTruthy();
      expect(mode.description).toBeTruthy();
    }
  });
});

describe('lineupForMode', () => {
  it('slices the lineup to the player count (slot 0 = human)', () => {
    expect(lineupForMode('standard', 2)).toEqual([null, 'ai_hothead']);
    expect(lineupForMode('standard', 7)).toEqual(DIFFICULTY_MODES.standard.lineup.slice(0, 7));
    expect(lineupForMode('epic', 8)).toEqual(DIFFICULTY_MODES.epic.lineup);
  });

  it('throws on an unknown mode id (custom included — it has no preset)', () => {
    expect(() => lineupForMode('custom', 7)).toThrow(/unknown difficulty mode/i);
    expect(() => lineupForMode('nightmare', 7)).toThrow(/unknown difficulty mode/i);
  });
});

// Bot-vs-bot strength decides which lineup is easier, not how a bot reads on paper: the
// first Easy lineup (Basic and Defensive) turned out harder than all Balanced. The same
// seeds play both lineups with a stand-in for the human, so the counts are reproducible.
describe('Standard is easier than Hard', () => {
  // Any change to the dice stream reshuffles every game, and win counts swing with it. At
  // 300 games, 1 block of seeds in 20 missed the 1.25 ratio with nothing wrong.
  const GAMES = 900;
  const seat = async (id, i) => ({
    name: `${i} ${id}`,
    fn: adaptLegacyBot(await getAIImplementation(id), id),
  });

  it.each([4, 7])(
    'at %i players with Basic in the human seat',
    async playerCount => {
      const results = {};
      for (const mode of ['standard', 'hard']) {
        const ids = ['ai_example', ...lineupForMode(mode, playerCount).slice(1)];
        const bots = await Promise.all(ids.map(seat));
        const tally = (results[mode] = { wins: 0, draws: 0 });
        for (let seed = 1; seed <= GAMES; seed++) {
          const { winner, botStats } = runMatch({
            bots,
            seed,
            maxTurns: MAX_GAME_TURNS,
            recordHistory: false,
          });
          if (winner === 0) tally.wins++;
          if (winner === null) tally.draws++;
          for (const { errors, invalidMoves } of botStats) expect(errors + invalidMoves).toBe(0);
          // Vitest fails the run if a worker can't take its messages for 60 seconds, and it
          // doesn't pause between tests. Let them in after each game.
          await new Promise(resolve => setImmediate(resolve));
        }
      }
      expect(results.standard.wins).toBeGreaterThanOrEqual(results.hard.wins * 1.25);
      // The ratio alone would accept two lineups that nobody can beat.
      expect(results.standard.wins).toBeGreaterThan((GAMES / playerCount) * 1.4);
      // A weak lineup that never finishes a game is not an easy one.
      expect(results.standard.draws).toBeLessThanOrEqual(GAMES * 0.02);
    },
    180_000
  );
});

describe('assertValidLineup (the import-time guard)', () => {
  const valid = [null, ...Array(LINEUP_SLOTS - 1).fill('ai_default')];

  it('accepts a valid lineup', () => {
    expect(() => assertValidLineup('test', valid)).not.toThrow();
  });

  it('rejects a lineup that is not exactly LINEUP_SLOTS long', () => {
    expect(() => assertValidLineup('test', valid.slice(0, 4))).toThrow(/exactly 8 slots/);
  });

  it('rejects a non-null slot 0 (the human seat)', () => {
    expect(() => assertValidLineup('test', ['ai_default', ...valid.slice(1)])).toThrow(/slot 0/);
  });

  it('rejects an id missing from the picker registry', () => {
    expect(() => assertValidLineup('test', [null, 'ai_typo', ...valid.slice(2)])).toThrow(
      /unknown bot id "ai_typo"/
    );
  });

  it('rejects a picker-hidden id — Custom could not reproduce the preset', () => {
    expect(AI_STRATEGIES.ai_expectimax.hidden).toBe(true);
    expect(() => assertValidLineup('test', [null, 'ai_expectimax', ...valid.slice(2)])).toThrow(
      /hidden from the picker/
    );
  });
});
