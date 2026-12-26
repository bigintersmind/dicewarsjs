import { DAILY_VERSION, createDailyChallenge, dailyDate } from '../game/dailyChallenge.js';
import { isPlainObject } from '../game/dailySubmission.js';

// A replay is around 22 KB, so it stays out of the records that every title visit
// parses. A full disk here can't cost the player a scored result or a streak.
export const DAILY_PENDING_KEY = `dicewars_daily_pending_v${DAILY_VERSION}`;

const MS_PER_DAY = 86400000;

/**
 * @typedef {Object} DailyPending - The scored run that has yet to be posted.
 * @property {string} date - Its board, YYYY-MM-DD in UTC.
 * @property {Object} replay - Exactly what the result screen would post.
 */

/** The server takes results for today's and yesterday's boards. */
function isOpenBoard(date, now = Date.now()) {
  return date === dailyDate(new Date(now)) || date === dailyDate(new Date(now - MS_PER_DAY));
}

function isDailyReplay(date, replay) {
  return (
    isPlainObject(replay) &&
    isPlainObject(replay.config) &&
    replay.config.seed === createDailyChallenge(date).seed &&
    Array.isArray(replay.actions) &&
    replay.actions.length > 0 &&
    replay.actions.every(isPlainObject)
  );
}

// Drop an entry that can never be posted. Storage errors reach the caller.
function loadPending(storage) {
  const raw = storage.getItem(DAILY_PENDING_KEY);
  if (!raw) return null;

  let value = null;
  try {
    value = JSON.parse(raw);
  } catch {
    // Reported below with every other kind of bad data.
  }
  const date = value?.date;
  if (isOpenBoard(date) && isDailyReplay(date, value.replay)) return { date, replay: value.replay };

  storage.removeItem(DAILY_PENDING_KEY);
  // A board closing is expected.
  if (!isPlainObject(value) || isOpenBoard(date))
    console.warn('[Daily Conquest] Dropped an unposted result that failed validation.');
  return null;
}

/** @returns {DailyPending | null} */
export function readDailyPending(storage) {
  try {
    return loadPending(storage ?? localStorage);
  } catch (err) {
    console.warn('[Daily Conquest] Could not read the unposted result:', err);
    return null;
  }
}

/** Replaces the entry for any earlier run. Returns whether it was kept. */
export function saveDailyPending({ date, replay }, storage) {
  try {
    (storage ?? localStorage).setItem(DAILY_PENDING_KEY, JSON.stringify({ date, replay }));
    return true;
  } catch (err) {
    console.warn('[Daily Conquest] Could not keep the result for posting later:', err);
    return false;
  }
}

/** Leaves a run from another date alone: it may have been scored during the request. */
export function clearDailyPending(date, storage) {
  try {
    const target = storage ?? localStorage;
    if (loadPending(target)?.date === date) target.removeItem(DAILY_PENDING_KEY);
  } catch (err) {
    console.warn('[Daily Conquest] Could not clear the unposted result:', err);
  }
}
