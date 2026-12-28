import {
  LEADERBOARD_MESSAGES,
  NAME_PATTERN,
  fetchDailyLeaderboard,
  isFinalRejection,
  isLeaderboardEnabled,
  normalizeName,
  submitDailyResult,
} from '../../src/game/dailyLeaderboard.js';
import { SUBMISSION_VERSION } from '../../src/game/dailySubmission.js';

const url = 'https://leaderboard.example/api/';
const date = '2026-09-07';
const replay = { version: 2, actions: [] };
const submission = { date, name: '  Ada  ', replay };
const totals = { finished: 12, won: 4 };
const page = { date, entries: [{ rank: 1, name: 'Ada', turns: 7 }], totals };
const accepted = { accepted: true, won: true, turns: 9, rank: 3, totals };

function respondWith(body, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return vi.fn(async () => new Response(text, { status }));
}

const get = fetch => fetchDailyLeaderboard(date, { url, fetch });
const post = fetch => submitDailyResult(submission, { url, fetch });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('shared leaderboard name rules', () => {
  it('normalizes whitespace and NFC before counting up to 16 Unicode code points', () => {
    expect(normalizeName('  E\u0301va \t\n Ó-Neil_2 ')).toBe('Éva Ó-Neil_2');
    expect(normalizeName(`${'a'.repeat(15)}e\u0301`)).toBe(`${'a'.repeat(15)}é`);
    for (const name of ['a', 'a-', '日本語の名前', '0123456789', '𐐀'.repeat(16)]) {
      expect(normalizeName(name)).toBe(name);
    }
  });

  it('rejects markup, bad types, control characters and blank names', () => {
    for (const raw of [
      '',
      '  ',
      '-',
      '___',
      '- _ -',
      'x'.repeat(17),
      '𐐀'.repeat(17),
      'a.b',
      "O'Neil",
      '🔥',
      '<b>tags</b>',
      'semi;colon',
      'nul\u0000byte',
      'rtl\u202Eoverride',
      'a\u200Db',
      'a\u00ADb',
      null,
      undefined,
      42,
      {},
    ])
      expect(normalizeName(raw)).toBeNull();
  });

  it('rejects Hangul fillers even though they count as letters', () => {
    for (const filler of ['\u3164', '\u115F', '\u1160', '\uFFA0']) {
      expect(NAME_PATTERN.test(filler)).toBe(true);
      expect(normalizeName(filler)).toBeNull();
      expect(normalizeName(`Iv${filler}an`)).toBeNull();
    }
  });

  it('rejects web addresses, including those with a letter or digit drawn as a dot', () => {
    const addresses = [
      'https://evil.com',
      'www.evil.com',
      'evil.io/x',
      'evil\uFF0Ecom', // Fullwidth full stop
      'evil\uA4F8com', // Lisu tone
      'discord\uA4F8gg',
      'evil\u0660com', // Arabic zero
      'evil\u06F0com', // Persian zero
      'evil\u1427com', // Cree final
      'evil\u1C79com', // Santali vowel dot
      'evil\u318Dcom', // Korean araea
      'evil\uA78Fcom', // Sinological dot
      'https\u02D0evil', // Phonetic colon
      'caf\u00E9\uA4F8com',
      '\u{1D41E}\u{1D42F}\uA4F8\u{1D41C}\u{1D428}', // Bold letters
      'evil\uA4F8\u0441\u043E\u043C', // Cyrillic "com"
      '\u2488\u2488\u2488\u2488', // The digit "1." four times
    ];
    expect(addresses.filter(name => normalizeName(name) !== null)).toEqual([]);
  });

  it('keeps those letters and digits in the scripts that need them', () => {
    const names = [
      '\u0639\u0644\u064A\u0662\u0660\u0662\u0660', // Ali 2020 in Arabic
      'Ali\u0660\u0660\u0667', // Ali 007 with Arabic digits
      '\u0662\u0660Ali', // The same before a name
      '\u06F1\u06F4\u06F0\u06F0', // 1400 in Persian digits
      '\uA4E1\uA4F2\uA4F8\uA4E2\uA4F4', // Lisu
      '\u1405\u140B\u1427\u1401', // Cree
      '\u1C5C\u1C5F\u1C79\u1C68', // Santali
      '\uAC00\u318D\uB098', // Korean
    ];
    expect(names.map(normalizeName)).toEqual(names);
  });
});

it('skips the network for disabled builds and invalid submissions', async () => {
  const fetch = vi.fn();
  for (const disabled of [null, '']) {
    expect(isLeaderboardEnabled(disabled)).toBe(false);
    const options = { url: disabled, fetch };
    await expect(fetchDailyLeaderboard(date, options)).rejects.toMatchObject({ code: 'disabled' });
    await expect(submitDailyResult(submission, options)).rejects.toMatchObject({
      code: 'disabled',
    });
  }
  for (const [invalid, code] of [
    [{ name: '  ' }, 'name_rejected'],
    [{ replay: null }, 'not_submittable'],
  ]) {
    await expect(
      submitDailyResult({ ...submission, ...invalid }, { url, fetch })
    ).rejects.toMatchObject({ code });
  }
  expect(fetch).not.toHaveBeenCalled();
});

it('loads a board and uses the requested date if the server omits it', async () => {
  const fetch = respondWith(page);
  await expect(get(fetch)).resolves.toEqual(page);
  expect(fetch).toHaveBeenCalledWith(
    `${url}daily/${date}`,
    expect.objectContaining({ method: 'GET' })
  );
  await expect(get(respondWith({ ...page, date: 42 }))).resolves.toEqual(page);
  for (const body of [null, [], { entries: [] }, { entries: {}, totals: {} }, 'not JSON']) {
    await expect(get(respondWith(body))).rejects.toMatchObject({ code: 'bad_response' });
  }
  await expect(get(respondWith({ error: 'unavailable' }, 503))).rejects.toMatchObject({
    code: 'unavailable',
    message: LEADERBOARD_MESSAGES.unavailable,
  });
});

it('posts only the normalized name and versioned replay, and returns the verified score', async () => {
  const fetch = respondWith(accepted, 201);
  await expect(post(fetch)).resolves.toEqual(accepted);
  const [target, init] = fetch.mock.calls[0];
  expect(target).toBe(`${url}daily/${date}/results`);
  expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } });
  expect(JSON.parse(init.body)).toEqual({ version: SUBMISSION_VERSION, name: 'Ada', replay });
});

it('keeps an acknowledged result when the board could not be read after saving', async () => {
  vi.stubGlobal('AbortController', undefined);
  await expect(post(respondWith({ accepted: true }))).resolves.toEqual({
    accepted: true,
    won: false,
    turns: 0,
    rank: null,
    totals: { finished: 0, won: 0 },
  });
});

it('uses client copy for every documented Worker code', async () => {
  for (const [status, codes] of [
    [
      400,
      [
        'invalid_body',
        'name_rejected',
        'name_blocked',
        'name_url',
        'wrong_board',
        'unverifiable',
        'not_finished',
        'duplicate',
        'date_closed',
      ],
    ],
    [403, ['forbidden']],
    [404, ['not_found']],
    [405, ['method_not_allowed']],
    [429, ['rate_limited']],
    [503, ['unavailable']],
  ]) {
    for (const code of codes) {
      const message = LEADERBOARD_MESSAGES[code];
      expect(message.length).toBeGreaterThan(10);
      const fetch = respondWith({ error: code, message: 'server copy' }, status);
      await expect(post(fetch)).rejects.toMatchObject({ code, message });
    }
  }
  // One code covers the per-minute limit and the daily caps, so the copy must fit both.
  expect(LEADERBOARD_MESSAGES.rate_limited).toMatch(/wait a minute.*also has a limit/i);
});

it('separates refusals that the same replay can never get past from ones worth a retry', () => {
  const final = Object.keys(LEADERBOARD_MESSAGES).filter(code => isFinalRejection({ code }));
  expect(final.sort()).toEqual([
    'date_closed',
    'duplicate',
    'invalid_body',
    'not_finished',
    'not_submittable',
    'unverifiable',
    'wrong_board',
  ]);
  for (const err of [{ code: 'from_the_future' }, new TypeError('bug'), undefined])
    expect(isFinalRejection(err)).toBe(false);
});

it('clamps unknown server copy and never treats an inherited key as a published message', async () => {
  const message = `a\n\n b${'!'.repeat(500)}`;
  const error = await post(respondWith({ error: 'from_the_future', message }, 400)).catch(e => e);
  expect(error.code).toBe('from_the_future');
  expect(error.message).toMatch(/^a b!+$/);
  expect(error.message.length).toBeLessThanOrEqual(200);
  for (const code of ['toString', 'constructor', 'hasOwnProperty', '__proto__']) {
    await expect(post(respondWith({ error: code }, 400))).rejects.toMatchObject({
      code,
      message: LEADERBOARD_MESSAGES.bad_response,
    });
  }
});

it('uses the HTTP status when a refusal has no usable body and rejects invalid successes', async () => {
  for (const [status, body, code] of [
    [500, 'not JSON', 'server_error'],
    [429, null, 'rate_limited'],
    [400, {}, 'bad_response'],
    [201, 'not JSON', 'bad_response'],
    [201, { accepted: false }, 'bad_response'],
  ])
    await expect(post(respondWith(body, status))).rejects.toMatchObject({ code });
});

it('reports missing or failed fetch as a network error', async () => {
  for (const fetch of [null, vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))]) {
    await expect(get(fetch)).rejects.toMatchObject({
      code: 'network',
      message: LEADERBOARD_MESSAGES.network,
    });
    await expect(post(fetch)).rejects.toMatchObject({ code: 'network' });
  }
});

it.each(['connection', 'body'])('times out a stalled %s after eight seconds', async stage => {
  vi.useFakeTimers();
  const fetch = async (_, { signal }) => {
    const stall = () =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      });
    return stage === 'connection' ? stall() : { status: 200, ok: true, json: stall };
  };
  const pending = post(fetch).catch(error => error);
  await vi.advanceTimersByTimeAsync(8000);
  expect(await pending).toMatchObject({ code: 'timeout', message: /too long/i });
  expect(vi.getTimerCount()).toBe(0);
});
