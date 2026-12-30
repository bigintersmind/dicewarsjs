// Offline only. Keep the survey bots and their winning moves out of both bundles.
import { ai_lookahead } from '../../src/ai/ai_lookahead.js';
import { ai_strategist } from '../../src/ai/ai_strategist.js';
import { ai_adaptive } from '../../src/ai/ai_adaptive.js';
import { ai_default } from '../../src/ai/ai_default.js';
import { createGame, MAX_GAME_TURNS, runFullAITurn } from '../../src/engine/index.js';
import { mulberry32 } from '../../src/engine/rng.js';
import {
  dailyCandidateSeed,
  DAILY_TRIALS,
  FIRST_SCREENED_BOARD,
} from '../../src/game/dailyChallenge.js';
import { resolveMapSize } from '../../src/utils/config.js';

const strategies = [ai_lookahead, ai_strategist, ai_adaptive, ai_default];

// Run each strategy once unchanged. On subsequent trials vary only seat zero's
// decisions, occasionally trying a move from Balanced. Never reseed the board,
// change an opponent's random stream or inspect the next roll.
export function playTrial(initial, trial) {
  const strategy = strategies[trial % strategies.length];
  const random = mulberry32(initial.config.seed ^ Math.imul(trial + 1, 0x9e3779b9));
  const human = game => {
    if (trial < strategies.length) return strategy(game);
    game.random = random;
    return random() < 0.25 ? ai_default(game) : strategy(game);
  };
  let state = initial;
  while (
    state.winner === null &&
    !state.players[0].eliminated &&
    state.turnsTaken < MAX_GAME_TURNS
  ) {
    state = runFullAITurn(
      state,
      state.turnOrder[state.currentPlayerIndex] === 0 ? human : ai_default
    );
  }
  return state;
}

export function surveyBoard(initial) {
  // The launch boards can have opponents ahead of the human. Their opening
  // is identical across all trials and stays in the replay.
  while (initial.turnOrder[initial.currentPlayerIndex] !== 0 && !initial.players[0].eliminated) {
    initial = runFullAITurn(initial, ai_default);
  }
  let wins = 0;
  let simplerWins = 0;
  let firstWin = null;
  const openings = new Set();
  for (let trial = 0; trial < DAILY_TRIALS; trial++) {
    const state = playTrial(initial, trial);
    if (state.winner !== 0) continue;
    firstWin ??= state;
    wins++;
    const strategy = strategies[trial % strategies.length];
    if (strategy === ai_adaptive || strategy === ai_default) simplerWins++;
    const { type, from, to } = state.history[initial.history.length];
    openings.add(`${type}:${from}-${to}`);
  }
  // One lucky line or wins only by the search bots aren't enough.
  const accepted = wins >= 16 && simplerWins >= 4 && openings.size >= 2;
  return { wins, simplerWins, openings: openings.size, accepted, firstWin };
}

export function selectBoard(date, { mapSize, playerCount }) {
  const legacy = date < FIRST_SCREENED_BOARD;
  for (let attempt = 0; attempt < 100; attempt++) {
    const seed = dailyCandidateSeed(date, attempt);
    const initial = createGame({ ...resolveMapSize(mapSize), playerCount, seed });
    if (!legacy && initial.turnOrder[0] !== 0) continue;
    const result = surveyBoard(initial);
    // The opening week already has scores. Measure it without replacing a board.
    if (legacy || result.accepted) return { attempt, seed, ...result };
  }
  throw new Error(`No suitable board for ${date} in 100 candidates`);
}
