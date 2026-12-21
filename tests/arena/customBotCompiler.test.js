import { readFileSync } from 'node:fs';
import { compileCustomBot } from '../../src/arena/customBotCompiler.js';
import { runMatch } from '../../src/arena/matchRunner.js';
import { adaptLegacyBot } from '../../src/arena/legacyBotAdapter.js';
import { ai_default } from '../../src/ai/ai_default.js';
import { ai_example } from '../../src/ai/ai_example.js';

// The templates `npm run new-bot` copies. That command writes a contributor's own bot into the
// same folder, so the list is fixed and an unfinished bot there stays out of the suite.
const sampleDir = new URL('../../bots/', import.meta.url);
const sampleBots = ['random', 'greedy', 'cautious', 'strategic'].map(name => `${name}-bot.js`);

describe('compileCustomBot', () => {
  it('compiles valid bot source that returns a move', () => {
    const source = `
      for (const area of state.myAreas) {
        if (area.dice <= 1) continue;
        const enemy = area.neighbors.find(id => {
          const target = state.allAreas.find(a => a.id === id);
          return target && target.owner !== state.myPlayer;
        });
        if (enemy !== undefined) return { from: area.id, to: enemy };
      }
      return null;
    `;
    const { fn, warnings } = compileCustomBot(source, 'Test Bot');
    expect(typeof fn).toBe('function');
    expect(Array.isArray(warnings)).toBe(true);
  });

  it('compiles a bot that always returns null', () => {
    const { fn, warnings } = compileCustomBot('return null;', 'Null Bot');
    expect(typeof fn).toBe('function');
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0]).toContain('null');
  });

  it('throws on syntax errors', () => {
    expect(() => compileCustomBot('if (', 'Bad Bot')).toThrow('Syntax error');
  });

  it.each(['', '   ', null, 42])('rejects missing or invalid source %s', source => {
    expect(() => compileCustomBot(source, 'Empty Bot')).toThrow(/non-empty/);
  });

  it('throws on runtime errors', () => {
    expect(() => compileCustomBot('throw new Error("boom");', 'Crash Bot')).toThrow(
      'Runtime error: boom'
    );
  });

  it('throws when bot returns a non-object', () => {
    expect(() => compileCustomBot('return 42;', 'Number Bot')).toThrow(
      'Bot must return { from, to } or null'
    );
  });

  it('throws when bot returns object without from/to numbers', () => {
    expect(() => compileCustomBot('return { from: "a", to: "b" };', 'String Bot')).toThrow(
      'Bot must return { from: number, to: number }'
    );
  });

  it('throws when bot returns object with missing to', () => {
    expect(() => compileCustomBot('return { from: 1 };', 'Partial Bot')).toThrow(
      'Bot must return { from: number, to: number }'
    );
  });

  it('warns when bot returns undefined (no explicit return)', () => {
    const { warnings } = compileCustomBot('const x = 1;', 'NoReturn Bot');
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0]).toContain('null');
  });

  it('handles non-Error thrown values in bot code', () => {
    expect(() => compileCustomBot('throw "string error";', 'Throw String Bot')).toThrow(
      'Runtime error: string error'
    );
  });

  it('sets botName on the compiled function', () => {
    const { fn } = compileCustomBot('return null;', 'Named Bot');
    expect(fn.botName).toBe('Named Bot');
  });

  // README.md and docs/BOT_GUIDE.md point new bot authors to these examples.
  it.each(sampleBots)('plays the sample bot %s through a seeded match', file => {
    const { fn } = compileCustomBot(readFileSync(new URL(file, sampleDir), 'utf8'), file);
    const field = [ai_default, ai_example].map(ai => ({ name: ai.name, fn: adaptLegacyBot(ai) }));
    const { botStats } = runMatch({
      bots: [{ name: file, fn }, ...field],
      seed: 42,
      maxTurns: 60,
      recordHistory: false,
    });
    expect(botStats[0]).toMatchObject({ errors: 0, invalidMoves: 0 });
    expect(botStats[0].attacksMade).toBeGreaterThan(0);
  });
});
