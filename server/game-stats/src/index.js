import { STAT_EVENTS, STAT_MODES } from '../../../src/game/gameStats.js';
import { networkOf } from '../../network.js';

const COUNT_GAME = `
  INSERT INTO game_counts (day, event, mode, count) VALUES (?, ?, ?, 1)
  ON CONFLICT (day, event, mode) DO UPDATE SET count = count + 1`;

export default { fetch: handleRequest };

/** Count one game: POST /{event}/{mode}. The page never reads the response. */
export async function handleRequest(request, env) {
  const [event, mode, ...rest] = new URL(request.url).pathname.split('/').filter(Boolean);
  if (rest.length || !STAT_EVENTS.includes(event) || !STAT_MODES.includes(mode)) return reply(404);
  if (request.method !== 'POST') return reply(405);
  // Browsers set Origin themselves, so other sites can't add to the counts. Scripts can fake it.
  if (request.headers.get('Origin') !== env.ALLOWED_ORIGIN) return reply(403);

  try {
    // The address is only a rate limit key. It is never stored.
    const key = networkOf(request.headers.get('CF-Connecting-IP') ?? 'unknown');
    const { success } = await env.LIMITER.limit({ key });
    if (!success) return reply(429);

    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare(COUNT_GAME).bind(day, event, mode).run();
  } catch (err) {
    console.error('[game-stats] count failed:', err?.stack ?? err);
    return reply(503);
  }
  return reply(204);
}

function reply(status) {
  return new Response(null, { status });
}
