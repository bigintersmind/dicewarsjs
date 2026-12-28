import {
  ACCOUNT_KEY,
  deleteAccount,
  fetchSession,
  googleSignInUrl,
  isAccountsEnabled,
  readRememberedAccount,
  rememberAccount,
  requestCode,
  saveName,
  signInWithCode,
  signOut,
  takeSignInReturn,
} from '../../src/game/accounts.js';

const url = 'https://api.example';
const reply = (body, status = 200) => vi.fn(async () => Response.json(body, { status }));

function memory(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: key => map.delete(key),
  };
}
const blocked = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
};

it('is off without an address', () => {
  expect(isAccountsEnabled()).toBe(false);
  expect(isAccountsEnabled(url)).toBe(true);
});

it('reads the session with the cookie and nothing else', async () => {
  const session = { user: null, google: true };
  const fetch = reply(session);
  expect(await fetchSession({ url, fetch })).toEqual(session);
  expect(fetch).toHaveBeenCalledWith(
    `${url}/auth/session`,
    expect.objectContaining({ method: 'GET', credentials: 'include' })
  );
});

it.each([
  ['code', options => requestCode('a@b.c', options), { email: 'a@b.c' }],
  ['sign-in', o => signInWithCode('a@b.c', '123456', o), { email: 'a@b.c', code: '123456' }],
  ['name', options => saveName('Ann', options), { name: 'Ann' }],
  ['sign-out', signOut, {}],
  ['delete', deleteAccount, {}],
])('posts %s', async (path, call, body) => {
  const fetch = reply({ ok: true });
  await call({ url, fetch });
  const [address, init] = fetch.mock.lastCall;
  expect(address).toBe(`${url}/auth/${path}`);
  expect(init).toMatchObject({ method: 'POST', credentials: 'include' });
  expect(init.headers['Content-Type']).toBe('application/json');
  expect(JSON.parse(init.body)).toEqual(body);
});

it('returns the address of the Google sign-in', async () => {
  const fetch = reply({ url: 'https://accounts.google.com/x' });
  expect(await googleSignInUrl({ url, fetch })).toBe('https://accounts.google.com/x');
});

it.each([
  [
    'the server’s refusal',
    reply({ error: 'name_taken', message: 'Taken.' }, 409),
    'name_taken',
    'Taken.',
  ],
  ['a reply with no code', reply({}, 500), 'unavailable', /temporarily/],
  [
    'a page instead of JSON',
    vi.fn(async () => new Response('<html>')),
    'unavailable',
    /temporarily/,
  ],
  [
    'a lost connection',
    vi.fn().mockRejectedValue(new TypeError('failed')),
    'network',
    /connection/,
  ],
  [
    'a slow server',
    vi.fn().mockRejectedValue(new DOMException('slow', 'TimeoutError')),
    'timeout',
    /too long/,
  ],
])('explains %s', async (_, fetch, code, message) => {
  const err = await fetchSession({ url, fetch }).catch(e => e);
  expect(err.code).toBe(code);
  expect(err.message).toMatch(message);
});

it('remembers the name, a missing name and a sign-out', () => {
  const storage = memory();
  expect(readRememberedAccount(storage)).toBeNull();
  rememberAccount({ name: 'Ann', email: 'a@b.c' }, storage);
  expect(readRememberedAccount(storage)).toBe('Ann');
  rememberAccount({ name: null, email: 'a@b.c' }, storage);
  expect(storage.getItem(ACCOUNT_KEY)).toBe('');
  rememberAccount(null, storage);
  expect(readRememberedAccount(storage)).toBeNull();
});

it('copes with blocked storage', () => {
  expect(readRememberedAccount(blocked)).toBeNull();
  expect(() => rememberAccount({ name: 'Ann' }, blocked)).not.toThrow();
});

describe('coming back from Google', () => {
  function back(search, hash = '') {
    const history = { state: null, replaceState: vi.fn() };
    const outcome = takeSignInReturn({ location: { pathname: '/', search, hash }, history });
    return [outcome, history.replaceState.mock.lastCall?.[2]];
  }

  it('reads the outcome and tidies the address', () => {
    expect(back('?account=open')).toEqual(['open', '/']);
    expect(back('?x=1&account=failed&error=access_denied', '#h')).toEqual(['failed', '/?x=1#h']);
    expect(back('?account=other')).toEqual([null, '/']);
  });

  it('leaves any other address alone', () => {
    expect(back('?error=1')).toEqual([null, undefined]);
  });
});
