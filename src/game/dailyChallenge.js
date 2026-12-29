import { createGame } from '../engine/GameRunner.js';
import { runFullAITurn } from '../engine/AIAdapter.js';
import { ai_default } from '../ai/ai_default.js';
import { resolveMapSize } from '../utils/config.js';

// Version the board identity, local records and replay seed together. A bump
// changes every date's board.
export const DAILY_VERSION = 1;

const PLAYER_COUNT = 4;
const MAP_SIZE = 'small';
const MAX_SEED_TRIES = 10;

const DAILY_ID_PREFIX = `daily-v${DAILY_VERSION}-`;
export const DAILY_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function dailyDate(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function dailyIdForDate(date) {
  return `${DAILY_ID_PREFIX}${date}`;
}

export function isDailyId(id) {
  return (
    typeof id === 'string' &&
    id.startsWith(DAILY_ID_PREFIX) &&
    DAILY_DATE_PATTERN.test(id.slice(DAILY_ID_PREFIX.length))
  );
}

// FNV-1a: a stable unsigned seed, independent of the browser's time zone.
function hashSeed(text) {
  let seed = 2166136261;
  for (const char of text) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0;
  return seed;
}

// The opponents ahead of the human always open the same way on a given board.
// Seat 0 is the human.
function reachesFirstTurn(seed) {
  let state = createGame({
    playerCount: PLAYER_COUNT,
    ...resolveMapSize(MAP_SIZE),
    seed,
    recordHistory: false,
  });
  while (state.turnOrder[state.currentPlayerIndex] !== 0) {
    state = runFullAITurn(state, ai_default);
    if (state.players[0].eliminated) return false;
  }
  return true;
}

// About one board in 450 wipes the human out before their first turn, so nobody
// could win it. Only those dates take another seed. A board that is merely hard
// stays. The cap only guards against an endless loop: nine dead boards in a row
// would leave the tenth unchecked.
function dailySeed(id) {
  let seed = hashSeed(id);
  for (let i = 1; i < MAX_SEED_TRIES && !reachesFirstTurn(seed); i++) seed = hashSeed(`${id}#${i}`);
  return seed;
}

export function createDailyChallenge(date = dailyDate()) {
  // Round-trip the date to reject rollovers such as February 30.
  const utcMidnight = Date.parse(`${date}T00:00:00Z`);
  if (
    !DAILY_DATE_PATTERN.test(date) ||
    !Number.isFinite(utcMidnight) ||
    dailyDate(new Date(utcMidnight)) !== date
  ) {
    throw new Error('Daily Conquest requires a valid YYYY-MM-DD date.');
  }
  const id = dailyIdForDate(date);
  return {
    id,
    date,
    seed: dailySeed(id),
    playerCount: PLAYER_COUNT,
    mapSize: MAP_SIZE,
    difficulty: 'hard',
    luck: 0,
    spectator: false,
    aiAssignments: [null, 'ai_default', 'ai_default', 'ai_default'],
  };
}

export function formatDailyDate(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}
