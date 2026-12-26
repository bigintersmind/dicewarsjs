import { isLeaderboardEnabled } from '../game/dailyLeaderboard.js';
import { readDailyPending } from './dailyPending.js';

// The leaderboard opened partway through this board. Runs finished before then
// left no replay to post. Delete this file and its uses once the date has passed.
export const RESCORE_DATE = '2026-12-26';

/**
 * Whether the player's next finished run may replace their scored one: only on
 * launch day, and only when that run is neither posted nor saved for posting.
 * @param {string} date
 * @param {import('./dailyRecords.js').DailyRecord | null} record
 */
export function canRescoreDaily(date, record) {
  return (
    date === RESCORE_DATE &&
    isLeaderboardEnabled() &&
    !!record?.official &&
    !record.official.submission &&
    readDailyPending()?.date !== date
  );
}
