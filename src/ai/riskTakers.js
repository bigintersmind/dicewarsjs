import { randomAttack } from './randomAttack.js';

// The Standard lineup. These bots lose dice by attacking up to two dice short, which
// leaves openings for a new player. Making a bot pass early instead looks like the
// obvious way to weaken it, but the stacks fill up and the game stalls into a draw.
const MAX_SHORTFALL = 2;

function riskyAttack(game, score) {
  const me = game.get_pn();
  const dares = (source, target) => source.dice >= target.dice - MAX_SHORTFALL;
  let best = -Infinity;
  // Accepting nothing makes the first pass a scan that spends no randomness.
  randomAttack(game, me, (source, target) => {
    if (dares(source, target)) best = Math.max(best, score(source, target));
    return false;
  });
  return randomAttack(
    game,
    me,
    (source, target) => dares(source, target) && score(source, target) === best
  );
}

// Reckless takes any fight it dares.
export const ai_reckless = game => riskyAttack(game, () => 0);

// Brawler goes for the biggest enemy stack it dares.
export const ai_brawler = game => riskyAttack(game, (source, target) => target.dice);

// Hothead leads with its own biggest stack that has a fight it dares.
export const ai_hothead = game => riskyAttack(game, source => source.dice);
