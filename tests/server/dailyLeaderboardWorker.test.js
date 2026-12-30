// Drive real HTTP requests, recorded games and the production schema through the Worker.
import { readFileSync } from 'node:fs';
import * as entryModule from '../../server/daily-leaderboard/src/index.js';
import {
  MAX_REQUESTS_PER_IP,
  MAX_SUBMISSIONS_PER_IP,
  SQL,
  insertResult,
} from '../../server/daily-leaderboard/src/db.js';
import { MAX_BODY_BYTES, MAX_JSON_DEPTH } from '../../server/daily-leaderboard/src/limits.js';
import { isWebAddress } from '../../server/daily-leaderboard/src/names.js';
import { SUBMISSION_VERSION } from '../../src/game/dailySubmission.js';
import { prepareReplay } from '../../src/controller/sharedReplay.js';
import { createTestDatabase } from './d1Sqlite.js';
import { BOARD, playDailyGame, throughTurn } from './dailyReplayFixture.js';

const { default: worker, handleRequest, isOpenBoard, sha256 } = entryModule;
const NOW = new Date(`${BOARD}T12:00:00Z`);
const ORIGIN = 'https://dicewars.cc';
const BASE = 'https://daily.example.workers.dev';
const IP = '203.0.113.7';
const OTHER = '198.51.100.200';
let db, env, limit, fastWin, slowWin, loss, otherLoss;
const switchGames = [];
beforeAll(async () => {
  fastWin = await playDailyGame();
  slowWin = await playDailyGame({ margin: 2 });
  loss = await playDailyGame({ margin: 3 });
  otherLoss = await playDailyGame({ margin: 0 });
  for (const date of ['2026-12-31', '2027-01-01']) {
    switchGames.push({ date, ...(await playDailyGame({ date })) });
  }
});

beforeEach(() => {
  db = createTestDatabase();
  limit = vi.fn(async () => ({ success: true }));
  env = {
    DB: db.DB,
    LIMITER: { limit },
    IP_SALT: 'test-salt',
    ALLOWED_ORIGINS: `${ORIGIN},http://localhost:3000`,
  };
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  db.close();
});

// Node's Request constructor does not set Content-Length. A browser sending the
// client's string body does. Pass null to omit a header entirely.
function request({
  date = BOARD,
  name = 'Ivan',
  replay = fastWin.replay,
  ip = IP,
  origin = ORIGIN,
  contentType = 'application/json',
  body = JSON.stringify({ version: SUBMISSION_VERSION, name, replay }),
  contentLength = String(new TextEncoder().encode(body).length),
  headers,
} = {}) {
  const req = new Request(`${BASE}/daily/${date}/results`, { method: 'POST', body, headers });
  for (const [key, value] of Object.entries({
    'CF-Connecting-IP': ip,
    Origin: origin,
    'Content-Type': contentType,
    'Content-Length': contentLength,
  })) {
    if (value === null) req.headers.delete(key);
    else req.headers.set(key, value);
  }
  return req;
}

const post = options => handleRequest(request(options), env);
const get = (date = BOARD, origin = ORIGIN) =>
  handleRequest(
    new Request(`${BASE}/daily/${date}`, { headers: origin ? { Origin: origin } : {} }),
    env
  );
const board = async () => (await get()).json();
const rowCount = (table = 'results') =>
  db.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const hashFor = (ip, date) => sha256(`${env.IP_SALT}:${date}:${ip}`);
async function ipCount(table, ip, date) {
  const query = db.sqlite.prepare(`SELECT count FROM ${table} WHERE date = ? AND ip_hash = ?`);
  return query.get(date, await hashFor(ip, date))?.count ?? 0;
}
const attempts = (ip = IP, date = BOARD) => ipCount('requests_per_ip', ip, date);
const submissions = () => ipCount('submissions_per_ip', IP, BOARD);
const captureErrors = () => vi.spyOn(console, 'error').mockImplementation(() => {});

async function expectError(pending, status, error) {
  const response = await pending;
  expect(response.status).toBe(status);
  const body = await response.json();
  expect(body).toMatchObject({ error, message: expect.any(String) });
  return body.message;
}

describe('results and ranking', () => {
  it('accepts controller recordings on both sides of the daily board switch', async () => {
    // A tab can finish the old board after midnight. Both dates are open for posts.
    vi.setSystemTime(new Date('2027-01-01T00:10:00Z'));
    expect(switchGames.map(game => game.replay.config.seed)).toEqual([2556853022, 176997931]);
    for (const { date, replay, journal } of switchGames) {
      const response = await post({ date, replay });
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({
        accepted: true,
        won: journal.won,
        turns: journal.turns,
      });
    }
  });

  it('serves empty and historical boards, closing submissions outside the two-day window', async () => {
    for (const date of [BOARD, '2020-01-01']) {
      const response = await get(date);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ date, entries: [], totals: { finished: 0, won: 0 } });
    }
    for (const date of ['2026-09-13', '2026-09-17']) {
      await expectError(post({ date }), 400, 'date_closed');
    }
    await expectError(get('yesterday'), 400, 'invalid_body');
    expect(isOpenBoard('2026-09-15', new Date('2026-09-16T23:59:59Z'))).toBe(true);
    expect(isOpenBoard('2026-09-15', new Date('2026-09-17T00:00:01Z'))).toBe(false);
    expect(isOpenBoard('2026-09-17', new Date('2026-09-17T00:00:01Z'))).toBe(true);
  });

  it('stores only verified statistics and digests, ignoring claims in replay metadata', async () => {
    const replay = { ...fastWin.replay, metadata: { turnCount: 1, winner: 3 } };
    const response = await post({ replay });
    expect(response.status).toBe(201);
    const { turns, attacks, captures } = fastWin.journal;
    expect(await response.json()).toEqual({
      accepted: true,
      won: true,
      turns,
      rank: 1,
      totals: { finished: 1, won: 1 },
    });
    expect(db.sqlite.prepare('SELECT * FROM results').get()).toEqual({
      id: 1,
      name: 'Ivan',
      date: BOARD,
      won: 1,
      drew: 0,
      turns,
      attacks,
      captures,
      created_at: NOW.toISOString(),
      ip_hash: await hashFor(IP, BOARD),
      replay_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it('ranks faster wins first, counts losses separately and re-ranks earlier submissions', async () => {
    const first = await post({ name: 'Slowpoke', replay: slowWin.replay });
    expect((await first.json()).rank).toBe(1);
    const second = await post({ name: 'Speedy' });
    expect(await second.json()).toMatchObject({ rank: 1, turns: fastWin.journal.turns });
    const third = await post({ name: 'Unlucky', replay: loss.replay });
    expect(third.status).toBe(201);
    const totals = { finished: 3, won: 2 };
    expect(await third.json()).toEqual({
      accepted: true,
      won: false,
      turns: loss.journal.turns,
      rank: null,
      totals,
    });
    const at = NOW.toISOString();
    expect(await board()).toEqual({
      date: BOARD,
      totals,
      entries: [
        { rank: 1, name: 'Speedy', turns: fastWin.journal.turns, at, replayId: null },
        { rank: 2, name: 'Slowpoke', turns: slowWin.journal.turns, at, replayId: null },
      ],
    });
  });

  it('lists the fifty fastest wins while the totals count every result', async () => {
    for (let turns = 51; turns > 0; turns--) {
      await insertResult(db.DB, {
        date: BOARD,
        name: `P${turns}`,
        won: true,
        drew: false,
        turns,
        attacks: 1,
        captures: 1,
        ipHash: `ip-${turns}`,
        replayHash: `replay-${turns}`,
      });
    }
    const { entries, totals } = await board();
    expect(totals).toEqual({ finished: 51, won: 51 });
    expect(entries.map(entry => entry.turns)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it('retains turn-cap draws separately from eliminations and leaves them unranked', async () => {
    await insertResult(db.DB, {
      date: BOARD,
      name: 'Ada',
      won: false,
      drew: true,
      turns: 75,
      attacks: 1,
      captures: 0,
      ipHash: await hashFor(IP, BOARD),
      replayHash: 'draw',
    });
    expect(db.sqlite.prepare('SELECT won, drew FROM results').get()).toEqual({ won: 0, drew: 1 });
    expect(await board()).toEqual({ date: BOARD, entries: [], totals: { finished: 1, won: 0 } });
  });

  it('allows identical games from different addresses and breaks timestamp ties by insertion order', async () => {
    expect((await post({ name: 'First' })).status).toBe(201);
    const second = await post({ name: 'Second', ip: OTHER });
    expect(second.status).toBe(201);
    expect((await second.json()).rank).toBe(2);
    expect((await board()).entries.map(e => e.name)).toEqual(['First', 'Second']);
  });

  it('recognizes retries despite changed metadata, key order or extra fields but rejects a different name', async () => {
    const first = await post();
    expect(first.status).toBe(201);
    const result = await first.json();
    const reverse = object => Object.fromEntries(Object.entries(object).reverse());
    const withActions = change => ({
      ...fastWin.replay,
      actions: fastWin.replay.actions.map(change),
    });
    const reordered = [
      reverse(fastWin.replay),
      { ...fastWin.replay, config: reverse(fastWin.replay.config) },
      withActions(reverse),
      // The verifier never reads these, so they cannot make a different game.
      withActions(action => ({ ...action, note: 'x' })),
      withActions(action => (action.type === 'END_TURN' ? { ...action, from: 1, to: 2 } : action)),
    ];
    for (const replay of [
      fastWin.replay,
      { ...fastWin.replay, metadata: { changed: true } },
      ...reordered,
    ]) {
      const retry = await post({ name: '  Ivan ', replay });
      expect(retry.status).toBe(200);
      expect(await retry.json()).toEqual(result);
    }
    await expectError(post({ name: 'Someone' }), 400, 'duplicate');
    await expectError(post({ name: 'Someone', replay: withActions(reverse) }), 400, 'duplicate');
    expect(rowCount()).toBe(1);
    expect(await submissions()).toBe(1);
    expect(await attempts()).toBe(10);
  });
});

describe('watching a win', () => {
  const getReplay = (id, date = BOARD) =>
    handleRequest(
      new Request(`${BASE}/daily/${date}/replays/${id}`, { headers: { Origin: ORIGIN } }),
      env
    );
  const replayIds = async () => (await board()).entries.map(entry => entry.replayId);
  const midnight = new Date('2026-09-17T00:00:00Z');
  beforeEach(() => vi.setSystemTime(midnight));

  it('holds every recording back until the day of its board is over', async () => {
    vi.setSystemTime(midnight.getTime() - 1);
    await post();
    expect(rowCount('replays')).toBe(1);
    expect(await replayIds()).toEqual([null]);
    await expectError(getReplay(1), 404, 'replay_not_found');

    vi.setSystemTime(midnight);
    expect(await replayIds()).toEqual([1]);
    expect((await getReplay(1)).status).toBe(200);
  });

  it('publishes the verified moves and nothing else from the post', async () => {
    const { version, config, actions } = fastWin.replay;
    const response = await post({
      replay: {
        ...fastWin.replay,
        version: 1,
        config: { ...config, note: 'x' },
        actions: actions.map(action => ({ ...action, note: 'x' })),
        metadata: { bots: ['x'] },
        note: 'x',
      },
    });
    expect(response.status).toBe(201);
    const [id] = await replayIds();
    const watched = await getReplay(id);
    expect(watched.status).toBe(200);
    expect(watched.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    const recording = await watched.json();
    expect(recording).toEqual({ version, config, actions });

    // The game runs this check before it opens a recording.
    const metadata = { bots: ['Ivan'], winner: null, turnCount: fastWin.journal.turns };
    expect(prepareReplay({ ...recording, metadata }).metadata.winner).toBe(0);
  });

  it('keeps wins only, and lists a win from before recordings without one', async () => {
    await post({ replay: loss.replay });
    expect(rowCount('replays')).toBe(0);
    await insertResult(db.DB, {
      date: BOARD,
      name: 'Early',
      won: true,
      drew: false,
      turns: 1,
      attacks: 1,
      captures: 1,
      ipHash: 'early',
      replayHash: 'early',
    });
    await post();
    expect(await replayIds()).toEqual([null, 3]);
    await expectError(getReplay(2), 404, 'replay_not_found');
  });

  it('finds a recording only on its own board and by a plain id', async () => {
    await post();
    const [id] = await replayIds();
    await expectError(getReplay(id, '2026-09-15'), 404, 'replay_not_found');
    await expectError(getReplay(id + 1), 404, 'replay_not_found');
    for (const bad of ['abc', '-1', '1.5', '1'.repeat(16)]) {
      await expectError(getReplay(bad), 404, 'not_found');
    }
    const wrongMethod = new Request(`${BASE}/daily/${BOARD}/replays/${id}`, { method: 'DELETE' });
    await expectError(handleRequest(wrongMethod, env), 405, 'method_not_allowed');
  });

  it('deletes the recording with its result', async () => {
    await post();
    const [id] = await replayIds();
    db.sqlite.prepare('DELETE FROM results WHERE id = ?').run(id);
    expect(rowCount('replays')).toBe(0);
    await expectError(getReplay(id), 404, 'replay_not_found');
  });

  it('stores no recording for a retry or a post over the cap', async () => {
    await post();
    await post();
    expect(rowCount('replays')).toBe(1);

    const entry = {
      date: '2026-09-15',
      name: 'Ada',
      won: true,
      drew: false,
      turns: 9,
      attacks: 1,
      captures: 1,
      ipHash: 'ada',
      replayHash: 'first',
      replay: fastWin.replay,
    };
    expect(await insertResult(db.DB, entry, 1)).toBe(true);
    expect(await insertResult(db.DB, { ...entry, replayHash: 'second' }, 1)).toBe(false);
    // A twin of the accepted post, sent at the same moment, meets the cap and not an error.
    expect(await insertResult(db.DB, entry, 1)).toBe(false);
    expect(rowCount('replays')).toBe(2);
  });
});

describe('submission validation', () => {
  it('checks name syntax and invisible characters on the server before charging', async () => {
    for (const name of ['', '   ', 'x'.repeat(17), '<b>hi</b>', '🔥', 42, 'Iv\u3164an', '- _ -']) {
      await expectError(post({ name }), 400, 'name_rejected');
    }
    expect(await attempts()).toBe(0);
    expect(rowCount()).toBe(0);
  });

  it('moderates well-formed names, including reserved words in compatibility alphabets', async () => {
    for (const name of ['admin', 'M O D', 'Dicewars', 'sh1t', '𝐚dmin', 'ａｄｍｉｎ']) {
      expect(await expectError(post({ name }), 400, 'name_blocked')).toMatch(/not available/i);
    }
    expect((await post({ name: '  E\u0301va   Ó-Neil_2 ' })).status).toBe(201);
    expect((await board()).entries[0].name).toBe('Éva Ó-Neil_2');
    expect(await attempts()).toBe(1);
    expect(await submissions()).toBe(1);
  });

  it('refuses web addresses, with or without their dots, before charging', async () => {
    for (const name of ['https://evil.com', 'www.evil.com', 'evil.com', 'evil\uA4F8com']) {
      await expectError(post({ name }), 400, 'name_rejected');
    }
    for (const name of [
      'evil com',
      'Evil-Com',
      'evil - com',
      '_evil_org_',
      'vk com',
      '888 com',
      'evíl com',
      'EVİL COM', // Lower-casing this I adds a mark, which must not break the word
      'evil c0m',
      'ｅｖｉｌ ｃｏｍ',
      'evil\u4E36com', // A CJK stroke as the dot
      'evil dot net',
      'evildotcom',
      'evildotorg',
      'evildotio',
      'evildotgg',
      'www evil',
      '_WWW - Evil_',
      '_wwwevilcom_',
      'http evil',
      'httpsevilcom',
      'http\u02D0evil', // A phonetic length mark as the colon
    ]) {
      expect(await expectError(post({ name }), 400, 'name_url')).toMatch(/web address/i);
    }
    expect(await attempts()).toBe(0);
    expect(rowCount()).toBe(0);
  });

  it('leaves names alone that only resemble part of an address', () => {
    const names = [
      'X-COM',
      'XCOM 2',
      'Malcom',
      'Télécom',
      'TELΞCOM', // A Greek capital as a letter, not a gap
      'UNİCOM', // The same for a Turkish one
      'Bé Cốm', // Vietnamese. Without its accents it ends in "com"
      'Arroz com Feijão', // "com" is Portuguese for "with"
      'João com 愛',
      'beat me',
      'sky_net',
      'ez gg',
      'Kim Dotcom',
      'Peridot gg',
      'Antidote',
      'Red Dot Iota',
      'Red Dot 10', // With the blocklist's digits as letters, this ends in "dot io"
      'David0710', // And this in "dotio"
      'HTTP 404',
      'wwwlena',
      'Ewww Malcom',
      'www 草www', // "www" is laughter in Japanese
      '笑www Ken',
    ];
    expect(names.filter(isWebAddress)).toEqual([]);
  });

  it('checks the actual replay against the right board and the production turn cap', async () => {
    const { replay } = fastWin;
    const actions = [...replay.actions];
    actions[actions.length - 2] = { type: 'END_TURN' };
    await expectError(post({ replay: { ...replay, actions } }), 400, 'unverifiable');
    await expectError(post({ replay: wrongBoard() }), 400, 'wrong_board');
    // At a test cap of 12 this would be a draw.
    await expectError(post({ replay: throughTurn(replay, 12) }), 400, 'not_finished');
    for (const malformed of [null, {}, { version: 2, config: {}, actions: [] }]) {
      const code = malformed === null ? 'unverifiable' : 'wrong_board';
      await expectError(post({ replay: malformed }), 400, code);
    }
    expect(rowCount()).toBe(0);
  });

  it('refuses malformed JSON, non-object envelopes and unknown versions', async () => {
    for (const body of ['{ not json', '[]', '"hello"', '{"version":2,"name":"Ivan","replay":{}}']) {
      await expectError(post({ body }), 400, 'invalid_body');
    }
    const consumed = request();
    await consumed.text();
    expect(await expectError(handleRequest(consumed, env), 400, 'invalid_body')).toMatch(
      /could not be read/
    );
    expect(await attempts()).toBe(0);
  });

  it('rejects absent, invalid and oversized length declarations before reading the body', async () => {
    for (const contentLength of [null, 'lots', '', '0', '-1', String(MAX_BODY_BYTES + 1)]) {
      const req = request({ contentLength });
      const message = await expectError(handleRequest(req, env), 400, 'invalid_body');
      expect(message).toMatch(/Content-Length|too large/i);
      expect(req.bodyUsed).toBe(false);
    }
    expect(await attempts()).toBe(0);
  });

  it('checks actual UTF-8 bytes even when the declared size and string length are below the cap', async () => {
    const body = JSON.stringify({ pad: 'あ'.repeat(MAX_BODY_BYTES / 2) });
    expect(body.length).toBeLessThan(MAX_BODY_BYTES);
    expect(await expectError(post({ body, contentLength: '20' }), 400, 'invalid_body')).toMatch(
      /too large/i
    );
    expect(await attempts()).toBe(0);
  });

  it('bounds JSON depth before serializing hostile inputs', async () => {
    const nested = depth =>
      `{"version":1,"name":"Ivan","replay":${'['.repeat(depth)}${']'.repeat(depth)}}`;
    for (const depth of [MAX_JSON_DEPTH, 15000]) {
      const message = await expectError(post({ body: nested(depth) }), 400, 'invalid_body');
      expect(message).toMatch(/nested too deeply/);
    }
    // The outer object occupies one level. A nested array at the cap reaches verification.
    await expectError(post({ body: nested(MAX_JSON_DEPTH - 1) }), 400, 'unverifiable');
  });

  it('fails closed if IP_SALT is missing', async () => {
    const log = captureErrors();
    delete env.IP_SALT;
    await expectError(post(), 503, 'unavailable');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('IP_SALT'));
    expect(rowCount()).toBe(0);
  });
});

function wrongBoard() {
  const { replay } = fastWin;
  return { ...replay, config: { ...replay.config, seed: 424242 } };
}

describe('rate limiting', () => {
  it('charges failed verification and refuses even a valid game once attempts are spent', async () => {
    const replay = wrongBoard();
    for (let i = 0; i < MAX_REQUESTS_PER_IP; i++) {
      await expectError(post({ replay }), 400, 'wrong_board');
    }
    await expectError(post(), 429, 'rate_limited');
    expect(await submissions()).toBe(0);
    expect((await post({ ip: OTHER })).status).toBe(201);
  });

  it('allows three distinct results per address per board', async () => {
    expect(MAX_SUBMISSIONS_PER_IP).toBe(3);
    for (const { replay } of [fastWin, slowWin, loss]) {
      expect((await post({ replay })).status).toBe(201);
    }
    await expectError(post({ replay: otherLoss.replay }), 429, 'rate_limited');
    expect(rowCount()).toBe(3);
    expect((await post({ ip: OTHER })).status).toBe(201);
  });

  it('counts an IPv6 network as one address in every limit', async () => {
    const network = '2001:db8:1:2';
    for (const [i, { replay }] of [fastWin, slowWin, loss].entries()) {
      expect((await post({ replay, ip: `${network}::${i}` })).status).toBe(201);
    }
    // The same game from a new address there is a retry, not another result.
    expect((await post({ ip: `${network}:a:b:c:d` })).status).toBe(200);
    await expectError(post({ replay: otherLoss.replay, ip: `${network}::f` }), 429, 'rate_limited');
    expect(rowCount()).toBe(3);
    expect(await attempts(`${network}::/64`)).toBe(5);
    expect(limit.mock.calls).toEqual(Array(5).fill([{ key: `${network}::/64` }]));

    expect((await post({ ip: '2001:db8:1:3::1' })).status).toBe(201);
  });

  it('applies the conditional SQL request cap when attempts arrive together', async () => {
    const replay = wrongBoard();
    const codes = await Promise.all(
      Array.from(
        { length: MAX_REQUESTS_PER_IP * 2 },
        async () => (await (await post({ replay })).json()).error
      )
    );
    expect(codes.filter(code => code === 'wrong_board')).toHaveLength(MAX_REQUESTS_PER_IP);
    expect(codes.filter(code => code === 'rate_limited')).toHaveLength(MAX_REQUESTS_PER_IP);
    expect(await attempts()).toBe(MAX_REQUESTS_PER_IP);
  });

  it('admits exactly the allowed results when verified submissions arrive together', async () => {
    const games = [fastWin, slowWin, loss, otherLoss];
    const responses = await Promise.all(games.map(({ replay }) => post({ replay })));
    expect(responses.map(r => r.status).sort()).toEqual([201, 201, 201, 429]);
    expect(rowCount()).toBe(MAX_SUBMISSIONS_PER_IP);
    expect(await submissions()).toBe(MAX_SUBMISSIONS_PER_IP);
  });

  it.each([false, true])('trusts forwarded addresses only on opt-in (enabled %s)', async trust => {
    if (trust) env.TRUST_FORWARDED_FOR = '1';
    const headers = { 'X-Forwarded-For': `${OTHER}, 10.0.0.1` };
    await post({ ip: null, headers });
    await post({ headers });
    expect(await attempts(OTHER)).toBe(trust ? 1 : 0);
    expect(await attempts('unknown')).toBe(trust ? 0 : 1);
    expect(await attempts()).toBe(1);
  });

  it('scopes the address digest to the UTC board date', async () => {
    await post();
    await expectError(post({ date: '2026-09-15' }), 400, 'wrong_board');
    expect(await attempts()).toBe(1);
    expect(await attempts(IP, '2026-09-15')).toBe(1);
  });
});

describe('per-minute flood limit', () => {
  it('refuses a limited post before reading the body or charging a daily attempt', async () => {
    limit.mockResolvedValue({ success: false });
    const req = request();
    const response = await handleRequest(req, env);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(await expectError(response, 429, 'rate_limited')).toMatch(/wait a minute/i);
    expect(limit).toHaveBeenCalledExactlyOnceWith({ key: IP });
    expect(req.bodyUsed).toBe(false);
    expect(await attempts()).toBe(0);
    expect(rowCount()).toBe(0);
  });

  it('counts malformed posts, which cost no daily attempt', async () => {
    let left = 2;
    limit.mockImplementation(async () => ({ success: left-- > 0 }));
    await expectError(post({ body: '{ not json' }), 400, 'invalid_body');
    await expectError(post({ contentLength: null }), 400, 'invalid_body');
    await expectError(post({ body: '{ not json' }), 429, 'rate_limited');
    expect(await attempts()).toBe(0);
  });

  it('leaves reads, preflights and posts from other sites out of the count', async () => {
    limit.mockResolvedValue({ success: false });
    expect((await get()).status).toBe(200);
    const preflight = new Request(`${BASE}/daily/${BOARD}/results`, { method: 'OPTIONS' });
    expect((await handleRequest(preflight, env)).status).toBe(204);
    await expectError(post({ origin: 'https://evil.example' }), 403, 'forbidden');
    expect(limit).not.toHaveBeenCalled();
  });

  it('accepts the post, logs and still charges the daily attempt if the limiter breaks', async () => {
    const log = captureErrors();
    limit.mockRejectedValue(new Error('limiter down'));
    expect((await post()).status).toBe(201);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('rate limiter failed'),
      expect.stringContaining('limiter down')
    );
    expect(await attempts()).toBe(1);
  });
});

describe('daily cron', () => {
  const DATES = ['2026-09-12', '2026-09-13', '2026-09-14', '2026-09-15', BOARD];
  const seed = () => {
    for (const date of DATES) {
      for (const table of ['requests_per_ip', 'submissions_per_ip']) {
        db.sqlite.prepare(`INSERT INTO ${table} VALUES (?, 'someone', 1)`).run(date);
      }
      db.sqlite
        .prepare(
          `INSERT INTO results
            (date, name, won, turns, attacks, captures, ip_hash, replay_hash, created_at)
          VALUES (?, 'Ada', 1, 9, 1, 1, 'someone', 'game', ?)`
        )
        .run(date, NOW.toISOString());
    }
  };
  const dates = table =>
    db.sqlite
      .prepare(`SELECT date FROM ${table} ORDER BY date`)
      .all()
      .map(row => row.date);

  it.each(['T00:00:00Z', 'T03:17:00Z', 'T23:59:59Z'])(
    'at %s deletes old counters but keeps the open boards, a spare day and every result',
    async time => {
      seed();
      vi.setSystemTime(new Date(`${BOARD}${time}`));
      await worker.scheduled({ cron: '17 3 * * *' }, env);
      expect(dates('requests_per_ip')).toEqual(DATES.slice(2));
      expect(dates('submissions_per_ip')).toEqual(DATES.slice(2));
      expect(dates('results')).toEqual(DATES);
    }
  );

  it('fails the run if either delete fails', async () => {
    seed();
    db.sqlite.exec('DROP TABLE submissions_per_ip');
    await expect(worker.scheduled({ cron: '17 3 * * *' }, env)).rejects.toThrow(/no such table/);
  });

  it('is scheduled in wrangler.toml, with a rate limit namespace of its own', () => {
    const config = name =>
      readFileSync(new URL(`../../server/${name}/wrangler.toml`, import.meta.url), 'utf8');
    const namespace = name => config(name).match(/^namespace_id = "(\d+)"$/m)[1];
    expect(config('daily-leaderboard')).toMatch(/^\[triggers\]\ncrons = \["17 3 \* \* \*"\]$/m);
    expect(namespace('daily-leaderboard')).not.toBe(namespace('game-stats'));
  });
});

// Replace one D1 statement while letting all the others run in SQLite.
function intercept(statement, replacement) {
  env.DB = {
    ...db.DB,
    prepare: sql => (sql === statement ? { bind: replacement } : db.DB.prepare(sql)),
  };
}

describe('transaction failures and retries', () => {
  it.each(['batch', 'counter', 'replay'])(
    'rolls back the result, its recording and the submission count on a %s failure',
    async stage => {
      const log = captureErrors();
      const reject = () => Promise.reject(new Error('D1_ERROR: write failed'));
      if (stage === 'batch') env.DB = { ...db.DB, batch: reject };
      else {
        const statement = stage === 'counter' ? SQL.bumpIpCount : SQL.insertReplay;
        intercept(statement, () => ({ run: reject }));
      }
      await expectError(post(), 503, 'unavailable');
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining('request failed'),
        expect.stringContaining('write failed')
      );
      expect(rowCount()).toBe(0);
      expect(rowCount('replays')).toBe(0);
      expect(await submissions()).toBe(0);
      expect(await attempts()).toBe(1);
    }
  );

  it('keeps the result accepted if the board cannot be read after commit', async () => {
    const log = captureErrors();
    intercept(SQL.betterThan, () => {
      throw new Error('D1_ERROR: read failed');
    });
    const response = await post();
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      accepted: true,
      won: true,
      turns: fastWin.journal.turns,
      rank: null,
      totals: { finished: 0, won: 0 },
    });
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('result stored'),
      expect.stringContaining('read failed')
    );
    expect(rowCount()).toBe(1);
  });

  it.each([undefined, 0, 1, 999])(
    'ranks an exact tie by the stored row when the batch reports last_row_id %s',
    async reported => {
      env.DB = {
        ...db.DB,
        batch: async statements => {
          const results = await db.DB.batch(statements);
          for (const { meta } of results) meta.last_row_id = reported;
          return results;
        },
      };
      const ranks = [];
      for (const ip of [IP, OTHER, '192.0.2.1']) {
        ranks.push((await (await post({ ip })).json()).rank);
      }
      expect(ranks).toEqual([1, 2, 3]);
    }
  );

  it.each(['fails', 'finds nothing'])(
    'keeps the result accepted if the lookup after commit %s',
    async outcome => {
      const log = captureErrors();
      let lookups = 0;
      intercept(SQL.findReplay, () => ({
        first: async () => {
          if (++lookups > 1 && outcome === 'fails') throw new Error('D1_ERROR: read failed');
          return null;
        },
      }));
      const response = await post();
      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({
        accepted: true,
        won: true,
        turns: fastWin.journal.turns,
        rank: null,
        totals: { finished: 0, won: 0 },
      });
      expect(lookups).toBe(2);
      expect(log).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('result stored'),
        expect.stringMatching(outcome === 'fails' ? /read failed/ : /not found/)
      );
      expect(rowCount()).toBe(1);
      expect(await submissions()).toBe(1);
    }
  );

  it('recognizes both direct and wrapped D1 unique violations', async () => {
    const duplicate = new Error('D1_ERROR: UNIQUE constraint failed: results.replay_hash');
    for (const error of [duplicate, new Error('D1_ERROR: DB operation', { cause: duplicate })]) {
      env.DB = { ...db.DB, batch: () => Promise.reject(error) };
      await expectError(post(), 400, 'duplicate');
    }
  });

  it.each([false, true])(
    'handles a raced insert when the recovery lookup finds the row (%s)',
    async found => {
      const first = await post();
      // Simulate a concurrent insert by hiding the committed row on the initial lookup.
      let lookups = 0;
      intercept(SQL.findReplay, (...args) => {
        if (++lookups === 1 || !found) return { first: async () => null };
        return db.DB.prepare(SQL.findReplay).bind(...args);
      });
      const retry = await post();
      if (found) {
        expect(retry.status).toBe(200);
        expect(await retry.json()).toEqual(await first.json());
      } else await expectError(retry, 400, 'duplicate');
      expect(lookups).toBe(2);
      expect(rowCount()).toBe(1);
      expect(await submissions()).toBe(1);
    }
  );
});

it('exports only what the Workers runtime accepts from an entry module', () => {
  // A plain value, such as an exported constant, stops the Worker from starting.
  const { default: handlers, ...named } = entryModule;
  expect(handlers).toEqual({ fetch: expect.any(Function), scheduled: expect.any(Function) });
  expect(Object.entries(named).filter(([, value]) => typeof value !== 'function')).toEqual([]);
});

describe('routing and browser access', () => {
  it('requires a listed origin and JSON to post, before reading or charging', async () => {
    for (const origin of [null, 'https://evil.example']) {
      const response = await post({ origin });
      await expectError(response, 403, 'forbidden');
      expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    }
    for (const contentType of [
      null,
      'text/plain;charset=UTF-8',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
    ]) {
      const req = request({ contentType });
      await expectError(handleRequest(req, env), 415, 'invalid_body');
      expect(req.bodyUsed).toBe(false);
    }
    expect(await attempts()).toBe(0);
    expect(await submissions()).toBe(0);
    expect(rowCount()).toBe(0);
    expect((await post({ contentType: 'application/json; charset=utf-8' })).status).toBe(201);
  });

  it('allows preflight for configured origins and JSON headers', async () => {
    const req = new Request(`${BASE}/daily/${BOARD}/results`, {
      method: 'OPTIONS',
      headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' },
    });
    const response = await handleRequest(req, env);
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('POST');
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('Content-Type');
  });

  it('keeps GET public with CORS only for configured or default origins', async () => {
    for (const origin of ['http://localhost:3000', 'https://evil.example', null]) {
      const response = await get(BOARD, origin);
      expect(response.status).toBe(200);
      expect(response.headers.get('Vary')).toBe('Origin');
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
        origin === 'http://localhost:3000' ? origin : null
      );
    }
    delete env.ALLOWED_ORIGINS;
    for (const origin of [ORIGIN, 'http://localhost:4173']) {
      const response = await get(BOARD, origin);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    }
  });

  it('returns uncached JSON without content sniffing on both success and failure', async () => {
    for (const response of [await get(), await post(), await post({ origin: null })]) {
      expect(response.headers.get('Content-Type')).toMatch(/^application\/json/);
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
  });

  it('distinguishes unknown endpoints from wrong methods under a path prefix', async () => {
    const route = (path, method) => handleRequest(new Request(`${BASE}${path}`, { method }), env);
    await expectError(route('/nope'), 404, 'not_found');
    await expectError(route(`/daily/${BOARD}/unknown`), 404, 'not_found');
    await expectError(route(`/daily/${BOARD}`, 'DELETE'), 405, 'method_not_allowed');
    const response = await route(`/api/v1/daily/${BOARD}`);
    expect(response.status).toBe(200);
    expect((await response.json()).date).toBe(BOARD);
  });

  it('reports database outages without exposing database errors', async () => {
    const log = captureErrors();
    intercept(SQL.topWins, () => {
      throw new Error('D1_ERROR: no such table');
    });
    expect(await expectError(get(), 503, 'unavailable')).not.toContain('D1_ERROR');
    expect(log).toHaveBeenCalledOnce();
  });
});
