import { PLAYER_VISIBLE_BOTS } from '../../src/arena/builtInBots.js';

// The published leaderboard ranks the bots a player can meet. Evaluation nets stay out.
export function buildTournamentField() {
  return PLAYER_VISIBLE_BOTS.map(({ name, fn }) => ({ name, fn }));
}
