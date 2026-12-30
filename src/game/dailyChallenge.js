import { DAILY_BOARDS } from './dailyBoards.js';

// Version the board identity, local records and replay seed together. A bump
// changes every date's seed, so rebuild dailyBoards.js with it. See
// docs/DAILY_CONQUEST.md.
export const DAILY_VERSION = 1;

const PLAYER_COUNT = 4;
const MAP_SIZE = 'small';
export const FIRST_RATED_BOARD = '2026-12-26';
export const FIRST_SCREENED_BOARD = '2027-01-01';
export const DAILY_TRIALS = 64;

const DAY = 86400000;
const firstDay = Date.parse(FIRST_RATED_BOARD);
const launchDays = (Date.parse(FIRST_SCREENED_BOARD) - firstDay) / DAY;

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

export function dailyCandidateSeed(date, attempt) {
  const id = dailyIdForDate(date);
  return hashSeed(attempt ? `${id}#${attempt}` : id);
}

// The cutoffs put roughly a fifth of the screened boards in each band.
// This is the board's rating. The three opponents always use the Hard lineup.
export function dailyRating(wins) {
  if (wins >= 36) return 1;
  if (wins >= 31) return 2;
  if (wins >= 27) return 3;
  if (wins >= 22) return 4;
  return 5;
}

function dailyBoard(date, utcMidnight) {
  let day = (utcMidnight - firstDay) / DAY;
  if (day < 0) return { seed: dailyCandidateSeed(date, 0), botWins: null, rating: null };

  // If an old build outlives the calendar, repeat a tested board. Keep the new
  // date's identity and never cycle through the unscreened launch week.
  const days = DAILY_BOARDS.length / 4;
  if (day >= days) {
    day = launchDays + ((day - launchDays) % (days - launchDays));
    date = dailyDate(new Date(firstDay + day * DAY));
  }
  const offset = day * 4;
  const attempt = Number(DAILY_BOARDS.slice(offset, offset + 2));
  const botWins = Number(DAILY_BOARDS.slice(offset + 2, offset + 4));
  return { seed: dailyCandidateSeed(date, attempt), botWins, rating: dailyRating(botWins) };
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
  return {
    id: dailyIdForDate(date),
    date,
    ...dailyBoard(date, utcMidnight),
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
