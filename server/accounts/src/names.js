// Accounts and guests share one leaderboard, so they share its name rules and blocklist.
export { isBlockedName, isWebAddress, normalizeName } from '../../daily-leaderboard/src/names.js';

/** One key for every spelling that reads as the same name: "Ivan L", "ivan_l" and "IVAN-L". */
export function nameKey(name) {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_-]/g, '');
}
