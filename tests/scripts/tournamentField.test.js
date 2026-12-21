import { buildTournamentField } from '../../scripts/lib/tournament-field.mjs';
import { PLAYER_VISIBLE_BOTS } from '../../src/arena/builtInBots.js';

it('seats the public roster in order and omits evaluation nets', () => {
  const field = buildTournamentField();
  const names = field.map(bot => bot.name);
  expect(names).toEqual(PLAYER_VISIBLE_BOTS.map(bot => bot.name));
  expect(names).toContain('Conqueror');
  for (const name of ['BC', 'PPO', 'Expectimax']) expect(names).not.toContain(name);
  for (const [i, bot] of field.entries()) {
    expect(bot).toEqual({ name: names[i], fn: PLAYER_VISIBLE_BOTS[i].fn });
  }
});
