import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getMigrations } from 'better-auth/db/migration';
import * as entryModule from '../../server/accounts/src/index.js';
import { authOptions } from '../../server/accounts/src/auth.js';
import {
  MAX_CODES_PER_ADDRESS,
  MAX_CODES_PER_EMAIL,
  MAX_CODES_TOTAL,
  chargeCode,
} from '../../server/accounts/src/db.js';
import * as game from '../../src/game/accounts.js';
import { createTestDatabase } from './d1Sqlite.js';

// Better Auth skips its check of origins in a test run. Change these before it loads, so that the
// tests run what the Worker runs.
vi.hoisted(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('TEST', undefined);
});
afterAll(() => vi.unstubAllEnvs());

const { default: worker, handleRequest } = entryModule;
const ORIGIN = 'https://dicewars.cc';
const API = 'https://api.dicewars.cc';
const GOOGLE = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret' };
let db, env, limit, send;

beforeEach(() => {
  db = createTestDatabase('accounts');
  limit = vi.fn(async () => ({ success: true }));
  send = vi.fn(async () => ({ messageId: 'm' }));
  env = {
    DB: db.DB,
    BASE_URL: API,
    ALLOWED_ORIGINS: ORIGIN,
    EMAIL_FROM: 'signin@dicewars.cc',
    BETTER_AUTH_SECRET: 'Zk3v9Qw7Lx1Rt5Yb8Nc2Mf6Hd4Gs0PaU',
    EMAIL: { send },
    LIMITER: { limit },
  };
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-02T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  db.close();
});

const rows = sql => db.sqlite.prepare(sql).all();
const wait = ms => vi.setSystemTime(Date.now() + ms);
const captureErrors = () => vi.spyOn(console, 'error').mockImplementation(() => {});
const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;

/** One browser: it keeps cookies between requests, as the game page would. */
function browser({ address = '203.0.113.7' } = {}) {
  const jar = new Map();
  return {
    jar,
    async request(method, path, body, headers = {}) {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const request = new Request(`${API}${path}`, { method, body: text });
      const all = {
        Origin: ORIGIN,
        'CF-Connecting-IP': address,
        ...(text && { 'Content-Type': 'application/json', 'Content-Length': String(text.length) }),
        ...(jar.size && { Cookie: [...jar].map(pair => pair.join('=')).join('; ') }),
        ...headers,
      };
      for (const [name, value] of Object.entries(all)) {
        if (value !== null) request.headers.set(name, value);
      }
      const response = await handleRequest(request, env);
      for (const cookie of response.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie);
        if (/max-age=0/i.test(cookie)) jar.delete(name);
        else jar.set(name, value);
      }
      return response;
    },
    async post(path, body = {}, headers) {
      const response = await this.request('POST', path, body, headers);
      return { status: response.status, ...(await response.json()) };
    },
    async session() {
      return (await this.request('GET', '/auth/session')).json();
    },
    async signIn(email) {
      await this.post('/auth/code', { email });
      const reply = await this.post('/auth/sign-in', { email, code: lastCode() });
      this.email = reply.user?.email;
      return reply;
    },
    // With these two, the page sends the address that it shows.
    saveName(name) {
      return this.post('/auth/name', { name, email: this.email });
    },
    deleteAccount() {
      return this.post('/auth/delete', { email: this.email });
    },
  };
}

const lastCode = () => /\b\d{6}\b/.exec(send.mock.lastCall[0].text)[0];
const wrongCode = () => (lastCode() === '000000' ? '111111' : '000000');

describe('email codes', () => {
  it('creates an account from a code and keeps the player signed in', async () => {
    const player = browser();
    expect(await player.session()).toEqual({ user: null, google: false });
    expect(await player.post('/auth/code', { email: ' Ann@Example.com ' })).toEqual({
      status: 200,
      ok: true,
    });
    const [mail] = send.mock.lastCall;
    expect(mail).toMatchObject({
      to: 'ann@example.com',
      from: { email: 'signin@dicewars.cc', name: 'Dice Wars' },
      subject: 'Your Dice Wars sign-in code',
    });

    const user = { name: null, email: 'ann@example.com' };
    // Typed as "123 456".
    const typed = lastCode().replace(/^.../, '$& ');
    expect(await player.post('/auth/sign-in', { email: 'ann@example.com', code: typed })).toEqual({
      status: 200,
      user,
    });
    wait(80 * DAY);
    expect(await player.session()).toEqual({ user, google: false });
  });

  it('renews the cookie daily, because Safari keeps one for only a week', async () => {
    const player = browser();
    await player.signIn('ann@example.com');
    const visit = async () =>
      (await player.request('GET', '/auth/session')).headers.getSetCookie().join();
    expect(await visit()).toBe('');
    wait(DAY);
    expect(await visit()).toMatch(/session_token=.+Max-Age=7776000/);
    expect(await visit()).toBe('');
  });

  it('signs a returning player in to the same account', async () => {
    await browser().signIn('ann@example.com');
    await browser().signIn('ANN@example.com');
    expect(rows('SELECT id FROM user')).toHaveLength(1);
  });

  it('stores no address, browser or readable code', async () => {
    const player = browser();
    await player.post('/auth/code', { email: 'ann@example.com' });
    const stored = JSON.stringify([
      rows('SELECT * FROM verification'),
      rows('SELECT * FROM code_counts'),
    ]);
    expect(stored).not.toContain(lastCode());
    // Anyone can hash all million codes and look this one up.
    const plainHash = createHash('sha256').update(lastCode()).digest('base64url');
    expect(stored).not.toContain(plainHash);
    expect(stored).not.toContain('203.0.113.7');
    expect(JSON.stringify(rows('SELECT * FROM code_counts'))).not.toContain('ann@');
    await player.post(
      '/auth/sign-in',
      { email: 'ann@example.com', code: lastCode() },
      { 'User-Agent': 'Browser/1' }
    );
    expect(rows('SELECT ipAddress, userAgent FROM session')).toEqual([
      { ipAddress: null, userAgent: null },
    ]);
  });

  it('keeps the session token out of the reply and out of reach of scripts', async () => {
    const player = browser();
    await player.post('/auth/code', { email: 'ann@example.com' });
    const response = await player.request('POST', '/auth/sign-in', {
      email: 'ann@example.com',
      code: lastCode(),
    });
    const [{ token }] = rows('SELECT token FROM session');
    expect(await response.text()).not.toContain(token);
    const [cookie] = response.headers.getSetCookie();
    expect(cookie).toContain(token);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).not.toMatch(/Domain=/i);
  });

  it('refuses a wrong code, and even the right one after three tries', async () => {
    const player = browser();
    const email = 'ann@example.com';
    await player.post('/auth/code', { email });
    for (let i = 0; i < 3; i++) {
      expect(await player.post('/auth/sign-in', { email, code: wrongCode() })).toMatchObject({
        status: 400,
        error: 'code_wrong',
      });
    }
    expect(await player.post('/auth/sign-in', { email, code: lastCode() })).toMatchObject({
      status: 400,
      error: 'code_expired',
    });
    expect(rows('SELECT * FROM user')).toEqual([]);
  });

  it('accepts a code once, for as long as the email says', async () => {
    const email = 'ann@example.com';
    const tryCode = () => browser().post('/auth/sign-in', { email, code: lastCode() });
    await browser().post('/auth/code', { email });
    const [, minutes] = /within (\d+) minutes/.exec(send.mock.lastCall[0].text);
    wait(minutes * MINUTE + 1);
    expect(await tryCode()).toMatchObject({ status: 400, error: 'code_expired' });
    await browser().post('/auth/code', { email });
    wait(minutes * MINUTE - 1);
    expect((await tryCode()).status).toBe(200);
    expect(await tryCode()).toMatchObject({
      status: 400,
      error: 'code_wrong',
      message: expect.stringContaining('ask for a new one'),
    });
  });

  it.each([
    ['E_DELIVERY_FAILED', 503, 'email_failed'],
    ['E_RECIPIENT_SUPPRESSED', 400, 'email_refused'],
  ])('says so when the mail service answers %s', async (code, status, error) => {
    const log = captureErrors();
    send.mockRejectedValue(Object.assign(new Error('no'), { code }));
    const reply = await browser().post('/auth/code', { email: 'ann@example.com' });
    expect(reply).toMatchObject({ status, error });
    expect(log).toHaveBeenCalledWith('[accounts] code not sent:', code);
  });

  it('caps the codes sent to one mailbox and from one address, by UTC day', async () => {
    const log = captureErrors();
    const codes = (email, address) => browser({ address }).post('/auth/code', { email });
    for (let i = 0; i < MAX_CODES_PER_EMAIL; i++) {
      expect((await codes(`ann+${i}@example.com`, `198.51.100.${i}`)).status).toBe(200);
      expect(send.mock.lastCall[0].to).toBe(`ann+${i}@example.com`);
    }
    expect(await codes('ann@example.com', '198.51.100.99')).toMatchObject({
      status: 429,
      error: 'too_many_codes',
    });
    for (let i = 0; i < MAX_CODES_PER_ADDRESS; i++) {
      expect((await codes(`p${i}@example.com`, '203.0.113.7')).status).toBe(200);
    }
    expect((await codes('new@example.com', '203.0.113.7')).status).toBe(429);
    const sent = MAX_CODES_PER_EMAIL + MAX_CODES_PER_ADDRESS;
    expect(send).toHaveBeenCalledTimes(sent);
    // A refused request uses up nothing that belongs to other players.
    expect(rows("SELECT count FROM code_counts WHERE key = 'total'")).toEqual([{ count: sent }]);
    expect(rows("SELECT * FROM code_counts WHERE key LIKE 'email:%'")).toHaveLength(
      1 + MAX_CODES_PER_ADDRESS
    );
    expect(log).not.toHaveBeenCalled();
    wait(DAY);
    expect((await codes('ann@example.com', '203.0.113.7')).status).toBe(200);
  });

  it('sends nobody a code once the codes for the day are used up, and logs it', async () => {
    const log = captureErrors();
    db.sqlite
      .prepare("INSERT INTO code_counts VALUES ('2027-01-02', 'total', ?)")
      .run(MAX_CODES_TOTAL - 1);
    expect((await browser().post('/auth/code', { email: 'ann@example.com' })).status).toBe(200);
    expect(log).not.toHaveBeenCalled();
    expect(await browser().post('/auth/code', { email: 'bob@example.com' })).toMatchObject({
      status: 429,
      error: 'too_many_codes',
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/2027-01-02 are used up/));
  });

  it('keeps to a cap when codes are asked for at the same moment', async () => {
    const charges = Array.from({ length: 2 * MAX_CODES_PER_EMAIL }, (_, i) =>
      chargeCode(db.DB, '2027-01-02', { emailHash: 'ann', addressHash: String(i) })
    );
    expect((await Promise.all(charges)).filter(Boolean)).toHaveLength(MAX_CODES_PER_EMAIL);
  });

  it('counts under keys that change with the day and the secret', async () => {
    const ask = () => browser().post('/auth/code', { email: 'ann@example.com' });
    await ask();
    wait(DAY);
    await ask();
    env.BETTER_AUTH_SECRET = 'Pa0sG4dH6fM2cN8bY5tR1xL7wQ9v3kZu';
    await ask();
    const keys = rows("SELECT key FROM code_counts WHERE key <> 'total'").map(row => row.key);
    expect(new Set(keys).size).toBe(6);
  });
});

describe('names', () => {
  it('saves a normalized name and replies with it', async () => {
    const player = browser();
    await player.signIn('ann@example.com');
    expect(await player.saveName('  Ann   B ')).toEqual({ status: 200, name: 'Ann B' });
    expect((await player.session()).user.name).toBe('Ann B');
  });

  it.each([
    ['too long', 'a'.repeat(17), 'name_rejected'],
    ['not a string', 7, 'name_rejected'],
    ['reserved', 'Admin', 'name_blocked'],
    ['a web address', 'evil com', 'name_url'],
  ])('refuses a name that is %s', async (_, name, error) => {
    const player = browser();
    await player.signIn('ann@example.com');
    expect(await player.saveName(name)).toMatchObject({ status: 400, error });
  });

  it.each([
    ['diceking', 'Dice King', 'dice_king', 'DICE-KING', 'Ｄice King'],
    ['νικος', 'ΝΙΚΟΣ', 'νικος', 'νικοσ'],
    ['νικοσα', 'ΝΙΚΟΣ Α', 'ΝΙΚΟΣΑ', 'νικος-α'],
    ['strasse', 'STRASSE', 'straße', 'STRAẞE'],
  ])('gives the name %s to one account, however it is spelled', async (key, ...spellings) => {
    const [ann, bob] = [browser(), browser()];
    await ann.signIn('ann@example.com');
    await bob.signIn('bob@example.com');
    for (const name of spellings) {
      expect((await ann.saveName(name)).status).toBe(200);
      expect(rows("SELECT nameKey FROM user WHERE email LIKE 'ann@%'")).toEqual([{ nameKey: key }]);
    }
    for (const name of spellings) {
      expect(await bob.saveName(name)).toMatchObject({ status: 409, error: 'name_taken' });
    }
  });

  it('gives a contested name to one of two players who ask at once', async () => {
    captureErrors();
    const players = [browser(), browser()];
    await players[0].signIn('ann@example.com');
    await players[1].signIn('bob@example.com');
    const replies = await Promise.all(players.map(player => player.saveName('Ace')));
    expect(replies.map(r => r.status).sort()).toEqual([200, 409]);
  });

  it('needs a session', async () => {
    expect(await browser().saveName('Ann')).toMatchObject({
      status: 401,
      error: 'signed_out',
    });
  });
});

describe('leaving', () => {
  it('signs out on this browser only', async () => {
    const [phone, laptop] = [browser(), browser()];
    await phone.signIn('ann@example.com');
    await laptop.signIn('ann@example.com');
    const copy = browser();
    for (const cookie of phone.jar) copy.jar.set(...cookie);
    expect((await phone.post('/auth/sign-out')).status).toBe(200);
    expect((await phone.session()).user).toBeNull();
    expect(await phone.deleteAccount()).toMatchObject({ status: 401, error: 'signed_out' });
    expect((await laptop.session()).user).not.toBeNull();
    // A copy of the cookie is worthless too.
    expect((await copy.session()).user).toBeNull();
  });

  it('deletes everything about the player', async () => {
    const player = browser();
    await player.signIn('ann@example.com');
    await player.saveName('Ann');
    expect(await player.deleteAccount()).toEqual({ status: 200, ok: true });
    for (const table of ['user', 'session', 'account', 'verification']) {
      expect(rows(`SELECT * FROM ${table}`)).toEqual([]);
    }
    expect((await player.session()).user).toBeNull();
  });

  it('deletes all of an account or none of it when the database fails', async () => {
    captureErrors();
    const count = table => rows(`SELECT id FROM ${table}`).length;
    let status;
    // Fail the first statement of one deletion, the second of the next, until none is left to fail.
    for (let failing = 1; status !== 200; failing++) {
      const player = browser();
      await player.signIn(`p${failing}@example.com`);
      let statements = 0;
      const prepare = sql => {
        if (++statements === failing) throw new Error('D1_ERROR: Network connection lost.');
        return db.DB.prepare(sql);
      };
      env.DB = { ...db.DB, prepare };
      status = (await player.deleteAccount()).status;
      env.DB = db.DB;
      expect(status).toBe(statements < failing ? 200 : 503);
      expect(count('session')).toBe(count('user'));
    }
  });

  it('changes nothing for a page that still shows another account', async () => {
    const tabs = browser();
    await tabs.signIn('ann@example.com');
    await tabs.signIn('bob@example.com');
    const before = rows('SELECT * FROM user');
    for (const path of ['/auth/name', '/auth/delete']) {
      for (const email of ['ann@example.com', undefined]) {
        expect(await tabs.post(path, { name: 'Ann', email })).toMatchObject({
          status: 409,
          error: 'other_account',
        });
      }
    }
    expect(rows('SELECT * FROM user')).toEqual(before);
    expect((await tabs.session()).user.email).toBe('bob@example.com');
  });

  it('asks for a new sign-in before deleting from an old session', async () => {
    const player = browser();
    await player.signIn('ann@example.com');
    wait(2 * DAY);
    expect(await player.deleteAccount()).toMatchObject({
      status: 403,
      error: 'sign_in_again',
    });
    expect(rows('SELECT id FROM user')).toHaveLength(1);
  });
});

describe('Google', () => {
  const profile = {
    sub: 'g-1',
    email: 'ann@example.com',
    email_verified: true,
    name: 'Ann Realname',
    picture: 'https://example.com/ann.jpg',
  };

  const toGoogle = async player => new URL((await player.post('/auth/google')).url);

  /** Stand in for Google: it answers the code exchange with this profile. */
  function fromGoogle(player, asked, claims = profile) {
    const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const token = {
      access_token: 'google-access',
      refresh_token: 'google-refresh',
      token_type: 'Bearer',
      expires_in: 3600,
      id_token: `${part({ alg: 'none' })}.${part({ ...claims, nonce: asked.searchParams.get('nonce') ?? undefined })}.x`,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(token))
    );
    const state = asked.searchParams.get('state');
    return player.request(
      'GET',
      `/auth/callback/google?code=abc&state=${encodeURIComponent(state)}`,
      undefined,
      { Origin: null }
    );
  }

  async function viaGoogle(player, claims) {
    const asked = await toGoogle(player);
    return { asked, response: await fromGoogle(player, asked, claims) };
  }

  it('is off until both credentials are set', async () => {
    expect((await browser().post('/auth/google')).status).toBe(404);
    Object.assign(env, GOOGLE);
    expect((await browser().session()).google).toBe(true);
  });

  it('asks Google for the email alone and returns to the game', async () => {
    Object.assign(env, GOOGLE);
    const player = browser();
    const { asked, response } = await viaGoogle(player);
    expect(asked.origin).toBe('https://accounts.google.com');
    expect(asked.searchParams.get('scope').split(' ').sort()).toEqual(['email', 'openid']);
    expect(asked.searchParams.get('redirect_uri')).toBe(`${API}/auth/callback/google`);
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe(`${ORIGIN}/?account=open`);
    expect((await player.session()).user).toEqual({ name: null, email: 'ann@example.com' });
  });

  it('keeps no real name, photo or token', async () => {
    Object.assign(env, GOOGLE);
    await viaGoogle(browser());
    await viaGoogle(browser());
    const stored = JSON.stringify([rows('SELECT * FROM user'), rows('SELECT * FROM account')]);
    expect(stored).toContain('g-1');
    expect(stored).not.toMatch(/Realname|ann\.jpg|google-(access|refresh)/);
    expect(rows('SELECT idToken FROM account')).toEqual([{ idToken: null }]);
  });

  it('joins the account that already uses the email, and keeps its name', async () => {
    Object.assign(env, GOOGLE);
    const player = browser();
    await player.signIn('ann@example.com');
    await player.saveName('Ace');
    const other = browser();
    await viaGoogle(other);
    expect((await other.session()).user).toEqual({ name: 'Ace', email: 'ann@example.com' });
    expect(rows('SELECT id FROM user')).toHaveLength(1);
    expect(JSON.stringify(rows('SELECT * FROM account'))).not.toMatch(/google-(access|refresh)/);
  });

  it('neither makes nor joins an account on an email that Google has not verified', async () => {
    captureErrors();
    Object.assign(env, GOOGLE);
    const stranger = browser();
    const refusal = async () => {
      const { response } = await viaGoogle(stranger, { ...profile, email_verified: false });
      return response.headers.get('Location');
    };
    expect(await refusal()).toBe(`${ORIGIN}/?account=failed&error=unable_to_create_user`);
    expect(rows('SELECT * FROM user')).toEqual([]);
    await browser().signIn('ann@example.com');
    expect(await refusal()).toBe(`${ORIGIN}/?account=failed&error=account_not_linked`);
    expect((await stranger.session()).user).toBeNull();
  });

  it('refuses a callback that this browser did not start', async () => {
    captureErrors();
    Object.assign(env, GOOGLE);
    const asked = await toGoogle(browser());
    const other = browser();
    const response = await fromGoogle(other, asked);
    expect(response.headers.get('Location')).toBe(`${ORIGIN}/?account=failed&error=state_mismatch`);
    expect(other.jar.size).toBe(0);
    expect(rows('SELECT * FROM session')).toEqual([]);
  });

  it.each([
    ['its address is over the limit', () => limit.mockResolvedValue({ success: false })],
    ['the secret is missing', () => delete env.BETTER_AUTH_SECRET, 'BETTER_AUTH_SECRET is not set'],
    ['its session cannot be saved', () => db.sqlite.exec('DROP TABLE session'), 'answered 500'],
  ])('brings the browser back to the game when %s', async (_, breakIt, problem) => {
    const log = captureErrors();
    Object.assign(env, GOOGLE);
    const player = browser();
    const asked = await toGoogle(player);
    breakIt();
    const response = await fromGoogle(player, asked);
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe(`${ORIGIN}/?account=failed`);
    if (problem) {
      expect(log).toHaveBeenLastCalledWith(
        '[accounts] request failed:',
        expect.stringContaining(problem)
      );
    } else expect(log).not.toHaveBeenCalled();
  });

  it('still works after two devices come back from Google at the same moment', async () => {
    captureErrors();
    Object.assign(env, GOOGLE);
    await browser().signIn('ann@example.com');
    const link = `INSERT INTO account (id, accountId, providerId, userId, createdAt, updatedAt)
      SELECT 'other', 'g-1', 'google', id, createdAt, updatedAt FROM user`;
    const prepare = sql => {
      // The other device saves its link just before this one does.
      if (sql.startsWith('insert into "account"')) db.sqlite.exec(link);
      return db.DB.prepare(sql);
    };
    env.DB = { ...db.DB, prepare };
    await viaGoogle(browser());
    env.DB = db.DB;
    expect(rows('SELECT id FROM account')).toEqual([{ id: 'other' }]);
    const { response } = await viaGoogle(browser());
    expect(response.headers.get('Location')).toBe(`${ORIGIN}/?account=open`);
  });

  it('forgets the Google account of a player who leaves', async () => {
    Object.assign(env, GOOGLE);
    const player = browser();
    await viaGoogle(player);
    expect(rows('SELECT accountId FROM account')).toEqual([{ accountId: 'g-1' }]);
    expect((await player.post('/auth/delete', { email: profile.email })).status).toBe(200);
    expect(rows('SELECT * FROM account')).toEqual([]);
  });
});

it('gives the game’s own client what it expects', async () => {
  Object.assign(env, GOOGLE);
  const player = browser();
  const fetch = (url, { method, body }) =>
    player.request(method, url.slice(API.length), body ? JSON.parse(body) : undefined);
  const options = { url: API, fetch };
  const email = 'ann@example.com';
  expect(await game.googleSignInUrl(options)).toMatch('https://accounts.google.com/');
  await game.requestCode(email, options);
  expect(await game.signInWithCode(email, lastCode(), options)).toEqual({
    user: { name: null, email },
  });
  expect(await game.saveName('Ann  B', email, options)).toEqual({ name: 'Ann B' });
  expect(await game.fetchSession(options)).toEqual({
    user: { name: 'Ann B', email },
    google: true,
  });
  const wrongAccount = game.deleteAccount('bob@example.com', options);
  await expect(wrongAccount).rejects.toMatchObject({ code: 'other_account' });
  await game.deleteAccount(email, options);
  await game.signOut(options);
  await expect(game.saveName('Ann', email, options)).rejects.toMatchObject({ code: 'signed_out' });
});

describe('requests', () => {
  it('reaches none of Better Auth’s other endpoints', async () => {
    const player = browser();
    await player.signIn('ann@example.com');
    for (const path of [
      '/auth/get-session',
      '/auth/list-sessions',
      '/auth/ok',
      '/auth/error',
      '/auth/session/',
    ]) {
      expect((await player.request('GET', path)).status).toBe(404);
    }
    for (const path of ['/auth/sign-up/email', '/auth/update-user', '/auth/change-email', '/']) {
      expect((await player.post(path)).status).toBe(404);
    }
  });

  it.each([
    ['another site', { Origin: 'https://example.com' }, 403, 'forbidden'],
    ['no origin', { Origin: null }, 403, 'forbidden'],
    ['a form', { 'Content-Type': 'text/plain' }, 400, 'invalid_body'],
    ['no length', { 'Content-Length': null }, 400, 'invalid_body'],
    ['a long body', { 'Content-Length': '99999' }, 400, 'invalid_body'],
  ])('refuses a post from %s', async (_, headers, status, error) => {
    const reply = await browser().post('/auth/code', { email: 'ann@example.com' }, headers);
    expect(reply).toMatchObject({ status, error });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([null, 'ann', 'ann@', 'a b@example.com', 7])('refuses %s as an email', async email => {
    expect(await browser().post('/auth/code', { email })).toMatchObject({
      status: 400,
      error: 'email_invalid',
    });
  });

  it('lets only the game read replies', async () => {
    const own = await browser().request('GET', '/auth/session');
    const refusal = await browser().request('POST', '/auth/code', { email: 'ann' });
    const preflight = await browser().request('OPTIONS', '/auth/code');
    expect([own.status, refusal.status, preflight.status]).toEqual([200, 400, 204]);
    for (const { headers } of [own, refusal, preflight]) {
      expect(headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
      expect(headers.get('Access-Control-Allow-Credentials')).toBe('true');
    }
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('Content-Type');
    const other = await browser().request('GET', '/auth/session', undefined, {
      Origin: 'https://example.com',
    });
    expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it.each(['code', 'sign-in', 'google', 'name', 'sign-out', 'delete'])(
    'limits an address that posts to /auth/%s',
    async path => {
      limit.mockResolvedValue({ success: false });
      expect(await browser().post(`/auth/${path}`)).toMatchObject({
        status: 429,
        error: 'rate_limited',
      });
      expect(limit).toHaveBeenCalledWith({ key: '203.0.113.7' });
    }
  );

  it('counts an IPv6 network as one address', async () => {
    const codes = (email, address) => browser({ address }).post('/auth/code', { email });
    for (let i = 0; i < MAX_CODES_PER_ADDRESS; i++) {
      expect((await codes(`p${i}@example.com`, `2001:db8:1:2::${i + 1}`)).status).toBe(200);
    }
    expect(new Set(limit.mock.calls.map(([{ key }]) => key))).toEqual(
      new Set(['2001:db8:1:2::/64'])
    );
    expect(await codes('new@example.com', '2001:db8:1:2:ffff::1')).toMatchObject({
      status: 429,
      error: 'too_many_codes',
    });
    expect((await codes('new@example.com', '2001:db8:1:3::1')).status).toBe(200);
  });

  it('asks the database nothing for a visitor without a cookie', async () => {
    const prepare = vi.spyOn(db.DB, 'prepare');
    expect((await browser().session()).user).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('answers 503 without its secret, its own address or its database, and logs which', async () => {
    const log = captureErrors();
    const expectFailure = async (reason, ...request) => {
      expect((await browser().request(...request)).status).toBe(503);
      const logged = ['[accounts] request failed:', expect.stringContaining(reason)];
      expect(log).toHaveBeenLastCalledWith(...logged);
    };
    delete env.BETTER_AUTH_SECRET;
    await expectFailure('BETTER_AUTH_SECRET is not set', 'GET', '/auth/session');
    env.BETTER_AUTH_SECRET = 'Zk3v9Qw7Lx1Rt5Yb8Nc2Mf6Hd4Gs0PaU';
    env.BASE_URL = 'api.dicewars.cc';
    await expectFailure('Invalid base URL', 'GET', '/auth/session');
    env.BASE_URL = API;
    db.sqlite.exec('DROP TABLE code_counts');
    await expectFailure('no such table', 'POST', '/auth/code', { email: 'ann@example.com' });
  });
});

describe('upkeep', () => {
  it('has every table and column this version of Better Auth expects', async () => {
    const report = await getMigrations(
      authOptions({ ...env, ...GOOGLE }, { origins: [ORIGIN], sendCode: async () => {} })
    );
    // The last one lists columns that Better Auth never fills in but that may not stay empty.
    expect(report).toMatchObject({ toBeCreated: [], toBeAdded: [], schemaProblems: [] });
  });

  it('clears expired sessions, codes and counters daily, and nothing else', async () => {
    await browser().signIn('ann@example.com');
    wait(5 * DAY);
    const current = browser();
    await current.signIn('cat@example.com');
    await browser().post('/auth/code', { email: 'bob@example.com' });
    wait(86 * DAY);
    await browser().post('/auth/code', { email: 'dan@example.com' });
    await worker.scheduled(null, env);
    expect(rows('SELECT email FROM user')).toHaveLength(2);
    expect(rows('SELECT * FROM session')).toHaveLength(1);
    expect(rows('SELECT * FROM verification')).toHaveLength(1);
    expect(new Set(rows('SELECT day FROM code_counts').map(r => r.day)).size).toBe(1);
    expect((await current.session()).user.email).toBe('cat@example.com');
    const code = lastCode();
    const reply = await browser().post('/auth/sign-in', { email: 'dan@example.com', code });
    expect(reply.status).toBe(200);
  });

  it('fails the daily run when a delete fails', async () => {
    db.sqlite.exec('DROP TABLE code_counts');
    await expect(worker.scheduled(null, env)).rejects.toThrow(/no such table/);
  });

  it('is set up to run daily, log no addresses and share no rate limit', () => {
    const config = name =>
      readFileSync(new URL(`../../server/${name}/wrangler.toml`, import.meta.url), 'utf8');
    const namespace = name => config(name).match(/^namespace_id = "(\d+)"$/m)[1];
    expect(config('accounts')).toMatch(/^\[triggers\]\ncrons = \["37 3 \* \* \*"\]$/m);
    // public/privacy.html relies on this.
    expect(config('accounts')).toContain(`
[observability]
enabled = true
redact_query_string = true

[observability.logs]
enabled = true
invocation_logs = false
`);
    const namespaces = ['accounts', 'daily-leaderboard', 'game-stats'].map(namespace);
    expect(new Set(namespaces).size).toBe(3);
  });

  it('exports only what the Workers runtime accepts from an entry module', () => {
    // A plain value, such as an exported constant, stops the Worker from starting.
    const { default: handlers, ...named } = entryModule;
    expect(handlers).toEqual({ fetch: expect.any(Function), scheduled: expect.any(Function) });
    expect(Object.entries(named).filter(([, value]) => typeof value !== 'function')).toEqual([]);
  });
});
