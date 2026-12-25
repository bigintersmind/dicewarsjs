// Anonymous game counts. server/game-stats/ imports the names below, so both sides agree on them.
export const STAT_EVENTS = ['started', 'won', 'lost', 'drawn', 'quit', 'watched'];
export const STAT_MODES = ['standard', 'hard', 'epic', 'custom', 'daily'];

/**
 * Name the count a store update calls for, or null. A game started from the map preview counts
 * once. Watching the bots finish after an elimination isn't a new game, and a match ended by an
 * error isn't a quit.
 */
export function statEvent(next, prev) {
  if (next.screen === prev.screen) return null;
  const played = prev.humanPlayerIndex !== null;
  if (prev.screen === 'mapPreview' && next.screen === 'playing') {
    return played ? 'started' : 'watched';
  }
  if (prev.screen !== 'playing' || !played) return null;
  if (next.screen !== 'gameOver') return next.error ? null : 'quit';
  if (next.gameState?.winner === prev.humanPlayerIndex) return 'won';
  return next.gameOverReason ? 'drawn' : 'lost';
}

/**
 * Report each game to the stats Worker. Without a URL this does nothing.
 * @param {{ subscribe: Function }} store
 * @param {string | undefined} url
 */
export function reportGameStats(store, url, fetch = globalThis.fetch) {
  if (!url) return () => {};
  const base = url.replace(/\/+$/, '');
  return store.subscribe((next, prev) => {
    const event = statEvent(next, prev);
    if (!event) return;
    // Quitting clears the challenge, so read the mode from the match that was on screen.
    const mode = prev.dailyChallenge ? 'daily' : prev.config.difficulty;
    // Ad blockers and lost connections are expected here, and a missed count never matters
    // to the player, so a failure is dropped without a message.
    fetch(`${base}/${event}/${mode}`, {
      method: 'POST',
      mode: 'no-cors',
      credentials: 'omit',
      keepalive: true,
    }).catch(() => {});
  });
}
