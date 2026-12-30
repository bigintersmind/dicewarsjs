// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { mockDialogs } from '../helpers/dialog.js';
import { click, uiHost } from './fixtures.js';
import { AccountButton } from '../../src/ui/AccountDialog.jsx';
import * as accounts from '../../src/game/accounts.js';

vi.mock('../../src/game/accounts.js', async original => {
  const actual = await original();
  const calls = ['fetchSession', 'requestCode', 'signInWithCode', 'saveName', 'signOut'];
  return {
    ...actual,
    ...Object.fromEntries(
      [...calls, 'deleteAccount', 'googleSignInUrl'].map(name => [name, vi.fn()])
    ),
    isAccountsEnabled: vi.fn(() => true),
  };
});
mockDialogs();

const host = uiHost();
const email = 'ann@example.com';
const find = selector => host.querySelector(selector);
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent === text);
const field = () => find('#dw-account-field');
const status = () => find('#dw-account-status').textContent;
const opener = () => find('.home-account');
// A step can await several replies, so wait for a whole turn of the event loop.
const turn = () => new Promise(resolve => setTimeout(resolve));
const settle = () => act(turn);
const refusal = (code, message) => Object.assign(new Error(message), { code });

async function press(text) {
  click(button(text));
  await settle();
}

async function submit(value) {
  act(() => {
    field().value = value;
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    find('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await turn();
  });
}

function mount() {
  act(() => render(h(AccountButton), host));
}

async function open(session = { user: null, google: false }) {
  accounts.fetchSession.mockResolvedValue(session);
  mount();
  click(opener());
  await settle();
}

async function close() {
  click(find('.home-close'));
  await settle();
}

beforeEach(() => {
  vi.resetAllMocks();
  accounts.isAccountsEnabled.mockReturnValue(true);
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});

it('shows nothing in a build without accounts', () => {
  accounts.isAccountsEnabled.mockReturnValue(false);
  mount();
  expect(host.innerHTML).toBe('');
});

it('asks the server nothing for a guest until they open it', async () => {
  mount();
  await settle();
  expect(opener().textContent).toBe('Sign in');
  expect(accounts.fetchSession).not.toHaveBeenCalled();
});

describe('a visit by a player who signed in before', () => {
  beforeEach(() => localStorage.setItem(accounts.ACCOUNT_KEY, 'Ann'));

  it('checks the session, which renews it, and shows the name as it is now', async () => {
    accounts.fetchSession.mockResolvedValue({ user: { name: 'Anna', email }, google: false });
    mount();
    expect(opener().textContent).toBe('Ann');
    await settle();
    expect(accounts.fetchSession).toHaveBeenCalledOnce();
    expect(opener().textContent).toBe('Anna');
    expect(find('dialog')).toBeNull();
  });

  it('checks it for a player without a name too', async () => {
    localStorage.setItem(accounts.ACCOUNT_KEY, '');
    accounts.fetchSession.mockResolvedValue({ user: { name: null, email }, google: false });
    mount();
    await settle();
    expect(accounts.fetchSession).toHaveBeenCalledOnce();
    expect(opener().textContent).toBe('Your account');
  });

  it('opens “Your account” without waiting for the server', () => {
    accounts.fetchSession.mockReturnValue(new Promise(() => {}));
    mount();
    click(opener());
    expect(find('h2').textContent).toBe('Your account');
  });

  it('offers to sign in again when the session has ended', async () => {
    accounts.fetchSession.mockResolvedValue({ user: null, google: false });
    mount();
    await settle();
    expect(opener().textContent).toBe('Sign in');
    expect(localStorage.getItem(accounts.ACCOUNT_KEY)).toBeNull();
  });

  it('keeps the name when the server is unreachable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    accounts.fetchSession.mockRejectedValue(refusal('network', 'Couldn’t reach the server.'));
    mount();
    await settle();
    expect(opener().textContent).toBe('Ann');
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('ignores an answer that arrives after the player signs out', async () => {
    let answer;
    const user = { name: 'Ann', email };
    accounts.fetchSession.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
    await open({ user, google: false });
    await press('Sign out');
    await act(async () => answer({ user, google: false }));
    expect(opener().textContent).toBe('Sign in');
  });

  it('asks nothing in a build without accounts', async () => {
    accounts.isAccountsEnabled.mockReturnValue(false);
    mount();
    await settle();
    expect(accounts.fetchSession).not.toHaveBeenCalled();
  });
});

it('takes a new player from email to code to name', async () => {
  await open();
  expect(document.activeElement).not.toBe(field());
  await submit(` ${email} `);
  expect(accounts.requestCode).toHaveBeenCalledWith(email);
  expect(find('.account').textContent).toContain(`code to ${email}`);
  expect(document.activeElement).toBe(field());
  expect(field().getAttribute('autocomplete')).toBe('one-time-code');

  accounts.signInWithCode.mockResolvedValue({ user: { name: null, email } });
  await submit('123456');
  expect(accounts.signInWithCode).toHaveBeenCalledWith(email, '123456');
  expect(status()).toMatch(/Pick a player name/);
  expect(document.activeElement).toBe(field());
  expect(opener().textContent).toBe('Your account');

  accounts.saveName.mockResolvedValue({ name: 'Dice King' });
  await submit('Dice  King');
  expect(accounts.saveName).toHaveBeenCalledWith('Dice  King', email);
  expect(accounts.fetchSession).toHaveBeenCalledOnce();
  expect(status()).toBe('Saved. You’re Dice King.');
  expect(field().value).toBe('Dice King');
  expect(find('.account').textContent).toContain(`Signed in as ${email}`);
  expect(opener().getAttribute('aria-label')).toBe('Your account: Dice King');
  expect(localStorage.getItem(accounts.ACCOUNT_KEY)).toBe('Dice King');
});

it('keeps the step and the text after a refusal', async () => {
  await open();
  await submit(email);
  accounts.signInWithCode.mockRejectedValue(refusal('code_wrong', 'That code isn’t right.'));
  await submit('000000');
  expect(status()).toBe('That code isn’t right.');
  expect(field().value).toBe('000000');
  expect(field().getAttribute('aria-invalid')).toBe('true');

  // This one is about the address, not about the code in the field.
  accounts.requestCode.mockRejectedValue(refusal('email_refused', 'We can’t send email there.'));
  await press('Send a new code');
  expect(status()).toBe('We can’t send email there.');
  expect(field().getAttribute('aria-invalid')).toBeNull();
});

it.each([
  ['email_refused', 'true'],
  ['too_many_codes', null],
])('stays on the email step when no code was sent: %s', async (code, invalid) => {
  await open();
  accounts.requestCode.mockRejectedValue(refusal(code, 'No code was sent.'));
  await submit(email);
  expect(status()).toBe('No code was sent.');
  expect(field().getAttribute('type')).toBe('email');
  expect(field().getAttribute('aria-invalid')).toBe(invalid);
  expect(sessionStorage).toHaveLength(0);
});

it('announces what happens, and brings it into view', async () => {
  await open();
  const line = find('#dw-account-status');
  expect(line.getAttribute('aria-live')).toBe('polite');
  line.scrollIntoView = vi.fn(() => line.textContent);
  const reply = Promise.withResolvers();
  accounts.requestCode.mockReturnValue(reply.promise);
  await submit('ann');
  expect(line.scrollIntoView).toHaveLastReturnedWith('Sending…');
  reply.reject(refusal('email_invalid', 'Check the email address.'));
  await settle();
  expect(line.scrollIntoView).toHaveLastReturnedWith('Check the email address.');
  expect(line.scrollIntoView).toHaveBeenLastCalledWith({ block: 'nearest' });
});

it('sends one request at a time', async () => {
  await open();
  let finish;
  accounts.requestCode.mockReturnValue(new Promise(resolve => (finish = resolve)));
  await submit(email);
  await submit(email);
  expect(accounts.requestCode).toHaveBeenCalledOnce();
  await act(async () => finish());

  accounts.signInWithCode.mockReturnValue(new Promise(() => {}));
  await submit('123456');
  for (const text of ['Send a new code', 'Use another email']) {
    await press(text);
    expect(button(text)?.getAttribute('aria-disabled')).toBe('true');
  }
  expect(accounts.requestCode).toHaveBeenCalledOnce();
});

it('sends a new code or takes another email', async () => {
  await open();
  await submit(email);
  await press('Send a new code');
  expect(accounts.requestCode).toHaveBeenCalledTimes(2);
  expect(status()).toMatch(/New code sent/);
  await press('Use another email');
  expect(field().value).toBe(email);
  expect(document.activeElement).toBe(field());
});

it('ignores an older answer when a sign-out finishes after the dialog closes', async () => {
  const session = { user: { name: 'Ann', email }, google: false };
  await open(session);
  const leaving = Promise.withResolvers();
  const check = Promise.withResolvers();
  accounts.signOut.mockReturnValue(leaving.promise);
  accounts.fetchSession.mockReturnValue(check.promise);
  await press('Sign out');
  await close();
  leaving.resolve({ ok: true });
  await settle();
  check.resolve(session);
  await settle();
  expect(accounts.fetchSession).toHaveBeenCalledTimes(2);
  expect(opener().textContent).toBe('Sign in');
});

describe('a player who leaves to read the email', () => {
  const reopen = async session => {
    act(() => render(null, host));
    await open(session);
  };

  it('comes back to the code, and starts over once it is used', async () => {
    await open();
    await submit(email);
    // Only this tab keeps the address.
    expect(localStorage).toHaveLength(0);
    await reopen();
    expect(find('.account').textContent).toContain(`code to ${email}`);
    expect(document.activeElement).toBe(field());
    accounts.signInWithCode.mockResolvedValue({ user: { name: 'Ann', email } });
    await submit('123456');
    expect(accounts.signInWithCode).toHaveBeenCalledWith(email, '123456');
    await reopen();
    expect(field().getAttribute('type')).toBe('email');
  });

  it('starts over after picking another email or signing in another way', async () => {
    await open();
    await submit(email);
    await reopen();
    await press('Use another email');
    expect(document.activeElement).toBe(field());
    await reopen();
    expect(field().getAttribute('type')).toBe('email');

    await submit(email);
    await reopen({ user: { name: 'Ann', email }, google: true });
    await press('Sign out');
    expect(field().getAttribute('type')).toBe('email');
  });
});

it('offers Google only when the server has it, and goes there', async () => {
  await open();
  expect(button('Continue with Google')).toBeUndefined();
  act(() => render(null, host));
  await open({ user: null, google: true });
  accounts.googleSignInUrl.mockResolvedValue('#google');
  await press('Continue with Google');
  expect(window.location.hash).toBe('#google');
});

describe('a player whom Google sends back', () => {
  const failure = 'Google sign-in didn’t finish';

  it('sees who is signed in, and lands on the button when the dialog closes', async () => {
    history.replaceState(null, '', '/?account=open');
    accounts.fetchSession.mockResolvedValue({ user: { name: 'Ann', email }, google: true });
    mount();
    expect(find('dialog').textContent).not.toContain(failure);
    await settle();
    expect(find('.account').textContent).toContain(`Signed in as ${email}`);
    expect(opener().textContent).toBe('Ann');
    expect(localStorage.getItem(accounts.ACCOUNT_KEY)).toBe('Ann');
    expect(window.location.search).toBe('');
    await close();
    expect(document.activeElement).toBe(opener());
  });

  it('is asked about again when they leave before the server answers', async () => {
    history.replaceState(null, '', '/?account=open');
    accounts.fetchSession.mockReturnValue(new Promise(() => {}));
    mount();
    await close();
    act(() => render(null, host));

    accounts.fetchSession.mockResolvedValue({ user: { name: 'Ann', email }, google: true });
    mount();
    expect(opener().textContent).toBe('Your account');
    await settle();
    expect(opener().textContent).toBe('Ann');
  });

  it('sees “Sign in” as the title only after the server says so', async () => {
    const session = Promise.withResolvers();
    history.replaceState(null, '', '/?account=open');
    accounts.fetchSession.mockReturnValue(session.promise);
    mount();
    expect(find('h2').textContent).toBe('Your account');
    session.resolve({ user: null, google: true });
    await settle();
    expect(find('h2').textContent).toBe('Sign in');
  });

  it('is told only once that it failed', async () => {
    history.replaceState(null, '', '/?account=failed&error=access_denied');
    accounts.fetchSession.mockResolvedValue({ user: null, google: true });
    mount();
    await settle();
    expect(find('dialog').textContent).toContain(failure);
    expect(window.location.search).toBe('');
    await close();
    await open({ user: null, google: true });
    expect(find('dialog').textContent).not.toContain(failure);
  });
});

it('signs out, unless the request fails', async () => {
  localStorage.setItem(accounts.ACCOUNT_KEY, 'Ann');
  await open({ user: { name: 'Ann', email }, google: false });
  accounts.signOut.mockRejectedValueOnce(refusal('network', 'Couldn’t reach the server.'));
  await press('Sign out');
  expect(status()).toBe('Couldn’t reach the server.');
  expect(opener().textContent).toBe('Ann');
  await press('Sign out');
  expect(status()).toBe('You’re signed out.');
  expect(opener().textContent).toBe('Sign in');
  expect(localStorage.getItem(accounts.ACCOUNT_KEY)).toBeNull();
});

it('deletes only after a second press, and keeps the focus in the dialog', async () => {
  await open({ user: { name: 'Ann', email }, google: false });
  await press('Delete account');
  expect(accounts.deleteAccount).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button('Keep it'));
  await press('Keep it');
  expect(document.activeElement).toBe(button('Delete account'));
  await press('Delete account');
  await press('Delete for good');
  expect(accounts.deleteAccount).toHaveBeenCalledExactlyOnceWith(email);
  expect(status()).toBe('Your account is deleted.');
});

it('says why a deletion is refused, beside the buttons that help', async () => {
  await open({ user: { name: 'Ann', email }, google: false });
  const message = 'Sign out and in again first.';
  accounts.deleteAccount.mockRejectedValue(refusal('sign_in_again', message));
  await press('Delete account');
  await press('Delete for good');
  expect(status()).toBe(message);
  expect(button('Sign out')).toBeTruthy();
  expect(document.activeElement).toBe(button('Delete account'));
  expect(field().getAttribute('aria-invalid')).toBeNull();
  expect(opener().textContent).toBe('Ann');
});

it('can’t take back a deletion that is running', async () => {
  await open({ user: { name: 'Ann', email }, google: false });
  accounts.deleteAccount.mockReturnValue(new Promise(() => {}));
  await press('Delete account');
  await press('Delete for good');
  await press('Keep it');
  expect(button('Keep it')?.getAttribute('aria-disabled')).toBe('true');
});

it.each([
  ['name_taken', 'true'],
  ['other_account', null],
])('keeps the old name when the server refuses: %s', async (code, invalid) => {
  await open({ user: { name: 'Ann', email }, google: false });
  accounts.saveName.mockRejectedValue(refusal(code, 'Nothing was changed.'));
  await submit('Bob');
  expect(status()).toBe('Nothing was changed.');
  expect(field().getAttribute('aria-invalid')).toBe(invalid);
  expect(opener().textContent).toBe('Ann');
});

it('returns to sign-in when the session has ended', async () => {
  await open({ user: { name: 'Ann', email }, google: false });
  accounts.saveName.mockRejectedValue(refusal('signed_out', 'You are signed out.'));
  await submit('Bob');
  expect(status()).toBe('You are signed out.');
  expect(field().getAttribute('type')).toBe('email');
  expect(document.activeElement).toBe(field());
  expect(opener().textContent).toBe('Sign in');
});

it('can retry when the server is unreachable, without losing the focus', async () => {
  accounts.fetchSession.mockRejectedValue(refusal('network', 'Couldn’t reach the server.'));
  mount();
  click(opener());
  await settle();
  expect(status()).toBe('Couldn’t reach the server.');
  const session = Promise.withResolvers();
  accounts.fetchSession.mockReturnValue(session.promise);
  button('Retry').focus();
  await press('Retry');
  expect(document.activeElement).toBe(button('Retry'));
  expect(button('Retry').getAttribute('aria-disabled')).toBe('true');
  session.resolve({ user: null, google: false });
  await settle();
  expect(document.activeElement).toBe(field());
});
