// The browser side of optional accounts. The Worker is in server/accounts/. A build without
// VITE_ACCOUNTS_URL has no accounts, and guests never send it a request.
import { isPlainObject } from './dailySubmission.js';

export const ACCOUNTS_URL = (import.meta.env?.VITE_ACCOUNTS_URL || '').replace(/\/+$/, '') || null;

/** The signed-in player's name, or '' before they pick one. Absent for a guest. */
export const ACCOUNT_KEY = 'dicewars_account';

const REQUEST_TIMEOUT_MS = 10000;

const ACCOUNT_MESSAGES = {
  forbidden: "This build can't use accounts.",
  network: "Couldn't reach the server. Check your connection and try again.",
  timeout: 'The server took too long to answer. Try again.',
  unavailable: 'Accounts are temporarily unavailable. Try again later.',
};

function accountError(code, message, cause) {
  const err = new Error(message || ACCOUNT_MESSAGES[code], { cause });
  err.code = code;
  return err;
}

export function isAccountsEnabled(url = ACCOUNTS_URL) {
  return Boolean(url);
}

async function request(path, body, { url = ACCOUNTS_URL, fetch = globalThis.fetch } = {}) {
  let response;
  let reply;
  try {
    response = await fetch(`${url}/auth/${path}`, {
      method: body ? 'POST' : 'GET',
      // The session is a cookie on the accounts address, which page scripts can't read.
      credentials: 'include',
      headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    reply = await response.json();
  } catch (err) {
    if (err?.name === 'TimeoutError') throw accountError('timeout', null, err);
    throw accountError(response ? 'unavailable' : 'network', null, err);
  }
  if (response.ok && isPlainObject(reply)) return reply;
  const { error, message } = isPlainObject(reply) ? reply : {};
  if (typeof error !== 'string' || typeof message !== 'string') throw accountError('unavailable');
  throw accountError(error, ACCOUNT_MESSAGES[error] ?? message.slice(0, 200));
}

/**
 * @typedef {{name: string | null, email: string}} AccountUser
 * @returns {Promise<{user: AccountUser | null, google: boolean}>} google: whether that button works
 */
export const fetchSession = options => request('session', null, options);
export const requestCode = (email, options) => request('code', { email }, options);
export const signInWithCode = (email, code, options) =>
  request('sign-in', { email, code }, options);
export const saveName = (name, options) => request('name', { name }, options);
export const signOut = options => request('sign-out', {}, options);
export const deleteAccount = options => request('delete', {}, options);
/** Where to send the page. Google returns the player to the game with ?account= set. */
export const googleSignInUrl = async options => (await request('google', {}, options)).url;

/** Lets the home screen name the player without asking the server on every visit. */
export function readRememberedAccount(storage) {
  try {
    return (storage ?? localStorage).getItem(ACCOUNT_KEY);
  } catch {
    return null;
  }
}

/** @param {AccountUser | null} user */
export function rememberAccount(user, storage) {
  try {
    const target = storage ?? localStorage;
    if (user) target.setItem(ACCOUNT_KEY, user.name ?? '');
    else target.removeItem(ACCOUNT_KEY);
  } catch {
    // Storage can be blocked. The session cookie still works.
  }
}

/**
 * Read how a Google sign-in ended, and clear it from the address so a reload or a shared
 * link doesn't open the dialog again.
 * @returns {'open' | 'failed' | null}
 */
export function takeSignInReturn({ location, history } = window) {
  const params = new URLSearchParams(location.search);
  const outcome = params.get('account');
  if (outcome === null) return null;
  // Better Auth adds the last two when a sign-in fails.
  for (const key of ['account', 'error', 'error_description']) params.delete(key);
  const rest = params.toString();
  history.replaceState(
    history.state,
    '',
    `${location.pathname}${rest && `?${rest}`}${location.hash}`
  );
  return outcome === 'open' || outcome === 'failed' ? outcome : null;
}
