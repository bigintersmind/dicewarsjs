import { handleRequest } from '../../server/game-stats/src/index.js';
import { STAT_EVENTS, STAT_MODES } from '../../src/game/gameStats.js';
import { createTestDatabase } from './d1Sqlite.js';

const ORIGIN = 'https://dicewars.cc';
let db, env, limit;

beforeEach(() => {
  db = createTestDatabase('game-stats');
  limit = vi.fn(async () => ({ success: true }));
  env = { DB: db.DB, ALLOWED_ORIGIN: ORIGIN, LIMITER: { limit } };
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-25T23:59:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  db.close();
});

async function send(path, { method = 'POST', origin = ORIGIN, ip = '203.0.113.7' } = {}) {
  const request = new Request(`https://stats.example/${path}`, { method });
  if (origin) request.headers.set('Origin', origin);
  if (ip) request.headers.set('CF-Connecting-IP', ip);
  return (await handleRequest(request, env)).status;
}

const rows = sql => db.sqlite.prepare(sql).all();

describe('game stats Worker', () => {
  it('adds up each event by UTC day', async () => {
    expect(await send('started/hard')).toBe(204);
    expect(await send('started/hard')).toBe(204);
    vi.setSystemTime(new Date('2026-12-26T00:01:00Z'));
    expect(await send('started/hard')).toBe(204);
    expect(rows('SELECT * FROM game_counts ORDER BY day')).toEqual([
      { day: '2026-12-25', event: 'started', mode: 'hard', count: 2 },
      { day: '2026-12-26', event: 'started', mode: 'hard', count: 1 },
    ]);
  });

  it('accepts every event and mode the game can send', async () => {
    for (const event of STAT_EVENTS) {
      for (const mode of STAT_MODES) expect(await send(`${event}/${mode}`)).toBe(204);
    }
    expect(rows('SELECT * FROM game_counts')).toHaveLength(STAT_EVENTS.length * STAT_MODES.length);
  });

  it.each([
    ['an unknown event', 'cheated/hard', {}, 404],
    ['an unknown mode', 'won/impossible', {}, 404],
    ['extra path segments', 'won/hard/again', {}, 404],
    ['the root', '', {}, 404],
    ['a GET', 'won/hard', { method: 'GET' }, 405],
    ['another site', 'won/hard', { origin: 'https://example.com' }, 403],
    ['a missing origin', 'won/hard', { origin: null }, 403],
  ])('stores nothing for %s', async (_, path, options, status) => {
    expect(await send(path, options)).toBe(status);
    expect(rows('SELECT * FROM game_counts')).toEqual([]);
  });

  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['2001:db8:1:2::5', '2001:db8:1:2::/64'],
    [null, 'unknown'],
  ])('limits a caller at %s by %s', async (ip, key) => {
    limit.mockResolvedValue({ success: false });
    expect(await send('won/hard', { ip })).toBe(429);
    expect(limit).toHaveBeenCalledExactlyOnceWith({ key });
    expect(rows('SELECT * FROM game_counts')).toEqual([]);
  });

  it('answers 503 and logs when the database fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.sqlite.exec('DROP VIEW by_day; DROP VIEW by_mode; DROP TABLE game_counts');
    expect(await send('won/hard')).toBe(503);
    expect(log).toHaveBeenCalledOnce();
  });

  it('reports finished games and win rates in the views', async () => {
    const games = ['started', 'started', 'started', 'started', 'won', 'lost', 'drawn', 'quit'];
    for (const event of games) await send(`${event}/hard`);
    await send('watched/epic');
    expect(rows('SELECT * FROM by_mode')).toEqual([
      { mode: 'hard', started: 4, finished: 3, won: 1, won_percent: 33, quit: 1, watched: 0 },
      { mode: 'epic', started: 0, finished: 0, won: 0, won_percent: null, quit: 0, watched: 1 },
    ]);
    expect(rows('SELECT * FROM by_day')).toEqual([
      { day: '2026-12-25', started: 4, finished: 3, won: 1, quit: 1, watched: 1 },
    ]);
  });
});
