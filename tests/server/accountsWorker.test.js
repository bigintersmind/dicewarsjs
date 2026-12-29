import { getMigrations } from 'better-auth/db/migration';
import { handleRequest, handleScheduled } from '../../server/accounts/src/index.js';
import { authOptions } from '../../server/accounts/src/auth.js';
import { MAX_CODES_PER_ADDRESS, MAX_CODES_PER_EMAIL } from '../../server/accounts/src/db.js';
import { nameKey } from '../../server/accounts/src/names.js';
import { createTestDatabase } from './d1Sqlite.js';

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
      return this.post('/auth/sign-in', { email, code: lastCode() });
    },
  };
}

const lastCode = () => /\d{6}/.exec(send.mock.lastCall[0].subject)[0];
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
    });
    expect(mail.text).toContain(lastCode());

    const user = { name: null, email: 'ann@example.com' };
    expect(
      await player.post('/auth/sign-in', { email: 'ann@example.com', code: lastCode() })
    ).toEqual({ status: 200, user });
    wait(80 * DAY);
    expect((await player.session()).user).toEqual(user);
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
    expect((await player.post('/auth/sign-in', { email, code: lastCode() })).status).toBe(400);
    expect(rows('SELECT * FROM user')).toEqual([]);
  });

  it('refuses an old code and a used one', async () => {
    const player = browser();
    const email = 'ann@example.com';
    await player.post('/auth/code', { email });
    wait(11 * MINUTE);
    expect((await player.post('/auth/sign-in', { email, code: lastCode() })).status).toBe(400);
    await player.signIn(email);
    expect((await browser().post('/auth/sign-in', { email, code: lastCode() })).status).toBe(400);
  });

  it('says so when the email cannot be sent', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    send.mockRejectedValue(Object.assign(new Error('no'), { code: 'E_DELIVERY_FAILED' }));
    expect(await browser().post('/auth/code', { email: 'ann@example.com' })).toMatchObject({
      status: 503,
      error: 'email_failed',
    });
    expect(log).toHaveBeenCalledWith('[accounts] code not sent:', 'E_DELIVERY_FAILED');
  });

  it('caps the codes sent to one email and from one address, by UTC day', async () => {
    const codes = (email, address) => browser({ address }).post('/auth/code', { email });
    for (let i = 0; i < MAX_CODES_PER_EMAIL; i++) {
      expect((await codes('ann@example.com', `198.51.100.${i}`)).status).toBe(200);
    }
    expect(await codes('ann@example.com', '198.51.100.99')).toMatchObject({
      status: 429,
      error: 'too_many_codes',
    });
    for (let i = 0; i < MAX_CODES_PER_ADDRESS; i++) {
      expect((await codes(`p${i}@example.com`, '203.0.113.7')).status).toBe(200);
    }
    expect((await codes('new@example.com', '203.0.113.7')).status).toBe(429);
    expect(send).toHaveBeenCalledTimes(MAX_CODES_PER_EMAIL + MAX_CODES_PER_ADDRESS);
    wait(DAY);
    expect((await codes('ann@example.com', '203.0.113.7')).status).toBe(200);
  });
});

describe('names', () => {
  it('saves a normalized name', async () => {
    const player = browser();
    await player.signIn('ann@example.com');
    expect((await player.post('/auth/name', { name: '  Ann   B ' })).status).toBe(200);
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
    expect(await player.post('/auth/name', { name })).toMatchObject({ status: 400, error });
  });

  it('gives a name to one account, however it is spelled', async () => {
    const [ann, bob] = [browser(), browser()];
    await ann.signIn('ann@example.com');
    await bob.signIn('bob@example.com');
    await ann.post('/auth/name', { name: 'Dice King' });
    for (const name of ['Dice King', 'dice_king', 'DICE-KING', 'Ｄice King']) {
      expect(await bob.post('/auth/name', { name })).toMatchObject({
        status: 409,
        error: 'name_taken',
      });
    }
    expect((await ann.post('/auth/name', { name: 'DiceKing' })).status).toBe(200);
    expect(nameKey('Dice_King')).toBe('diceking');
  });

  it('gives a contested name to one of two players who ask at once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const players = [browser(), browser()];
    await players[0].signIn('ann@example.com');
    await players[1].signIn('bob@example.com');
    const replies = await Promise.all(players.map(p => p.post('/auth/name', { name: 'Ace' })));
    expect(replies.map(r => r.status).sort()).toEqual([200, 409]);
  });

  it('needs a session', async () => {
    expect(await browser().post('/auth/name', { name: 'Ann' })).toMatchObject({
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
    expect((await phone.post('/auth/sign-out')).status).toBe(200);
    expect((await phone.session()).user).toBeNull();
    expect((await laptop.session()).user).not.toBeNull();
  });

  it('deletes everything about the player', async () => {
    const player = browser();
    await player.signIn('ann@example.com');
    await player.post('/auth/name', { name: 'Ann' });
    expect((await player.post('/auth/delete')).status).toBe(200);
    for (const table of ['user', 'session', 'account', 'verification']) {
      expect(rows(`SELECT * FROM ${table}`)).toEqual([]);
    }
    expect((await player.session()).user).toBeNull();
  });

  it('asks for a new sign-in before deleting from an old session', async () => {
    const player = browser();
    await player.signIn('ann@example.com');
    wait(2 * DAY);
    expect(await player.post('/auth/delete')).toMatchObject({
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

  /** Stand in for Google: it answers the code exchange with this profile. */
  async function viaGoogle(player, claims = profile) {
    const { url } = await player.post('/auth/google');
    const asked = new URL(url);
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
    const response = await player.request(
      'GET',
      `/auth/callback/google?code=abc&state=${encodeURIComponent(state)}`,
      undefined,
      { Origin: null }
    );
    return { asked, response };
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
    await player.post('/auth/name', { name: 'Ace' });
    const other = browser();
    await viaGoogle(other);
    expect((await other.session()).user).toEqual({ name: 'Ace', email: 'ann@example.com' });
    expect(rows('SELECT id FROM user')).toHaveLength(1);
    expect(JSON.stringify(rows('SELECT * FROM account'))).not.toMatch(/google-(access|refresh)/);
  });

  it('does not join on an email that Google has not verified', async () => {
    Object.assign(env, GOOGLE);
    await browser().signIn('ann@example.com');
    const stranger = browser();
    const { response } = await viaGoogle(stranger, { ...profile, email_verified: false });
    expect(response.headers.get('Location')).toMatch(`${ORIGIN}/?account=failed`);
    expect((await stranger.session()).user).toBeNull();
  });

  it('refuses a callback that this browser did not start', async () => {
    Object.assign(env, GOOGLE);
    const { url } = await browser().post('/auth/google');
    const state = new URL(url).searchParams.get('state');
    const other = browser();
    const response = await other.request('GET', `/auth/callback/google?code=abc&state=${state}`);
    expect(response.headers.get('Location')).toMatch(`${ORIGIN}/?account=failed`);
    expect(other.jar.size).toBe(0);
  });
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
    expect(own.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(own.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    const other = await browser().request('GET', '/auth/session', undefined, {
      Origin: 'https://example.com',
    });
    expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const preflight = await browser().request('OPTIONS', '/auth/code');
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
  });

  it('limits an address', async () => {
    limit.mockResolvedValue({ success: false });
    expect(await browser().post('/auth/code', { email: 'ann@example.com' })).toMatchObject({
      status: 429,
      error: 'rate_limited',
    });
    expect(limit).toHaveBeenCalledWith({ key: '203.0.113.7' });
  });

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

  it('answers 503 without its secret or its database', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    delete env.BETTER_AUTH_SECRET;
    expect((await browser().request('GET', '/auth/session')).status).toBe(503);
    env.BETTER_AUTH_SECRET = 'Zk3v9Qw7Lx1Rt5Yb8Nc2Mf6Hd4Gs0PaU';
    db.sqlite.exec('DROP TABLE code_counts');
    expect((await browser().post('/auth/code', { email: 'ann@example.com' })).status).toBe(503);
    expect(log).toHaveBeenCalled();
  });
});

describe('upkeep', () => {
  it('has every table and column this version of Better Auth expects', async () => {
    const { toBeCreated, toBeAdded } = await getMigrations(
      authOptions({ ...env, ...GOOGLE }, { origins: [ORIGIN], sendCode: async () => {} })
    );
    expect({ toBeCreated, toBeAdded }).toEqual({ toBeCreated: [], toBeAdded: [] });
  });

  it('clears expired sessions, codes and counters, and nothing else', async () => {
    const old = browser();
    await old.signIn('ann@example.com');
    await old.post('/auth/code', { email: 'bob@example.com' });
    wait(91 * DAY);
    const current = browser();
    await current.signIn('cat@example.com');
    await handleScheduled(null, env);
    expect(rows('SELECT email FROM user')).toHaveLength(2);
    expect(rows('SELECT * FROM session')).toHaveLength(1);
    expect(rows('SELECT * FROM verification')).toEqual([]);
    expect(new Set(rows('SELECT day FROM code_counts').map(r => r.day)).size).toBe(1);
    expect((await current.session()).user.email).toBe('cat@example.com');
  });
});
