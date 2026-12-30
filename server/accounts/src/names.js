// The leaderboard's name rules and blocklist, so an account can't hold a name it would refuse.
export { isBlockedName, isWebAddress, normalizeName } from '../../daily-leaderboard/src/names.js';

/**
 * One key for the spellings of a name that differ only in case, in spaces, hyphens and
 * underscores, or in the style of a letter, such as full width: "Ivan L", "ivan_l" and "IVAN-L".
 * Letters that merely look alike, such as l and I, still make two names.
 */
export function nameKey(name) {
  const letters = name.normalize('NFKC').replace(/[\s_-]/g, '');
  // Down, up and down again: ẞ reaches SS only by way of ß, and Σ has two small forms, σ and ς.
  return letters.toLowerCase().toUpperCase().toLowerCase();
}
