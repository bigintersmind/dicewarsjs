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
    ...Object.fromEntries([...calls, 'deleteAccount'].map(name => [name, vi.fn()])),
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

  accounts.fetchSession.mockResolvedValue({ user: { name: 'Dice King', email }, google: false });
  await submit('Dice  King');
  expect(status()).toBe('Saved. You’re Dice King.');
  expect(field().value).toBe('Dice King');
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
});

it('sends one request at a time', async () => {
  await open();
  let finish;
  accounts.requestCode.mockReturnValue(new Promise(resolve => (finish = resolve)));
  await submit(email);
  await submit(email);
  expect(accounts.requestCode).toHaveBeenCalledOnce();
  await act(async () => finish());
  expect(button('Sign in')).toBeTruthy();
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

describe('a player who leaves to read the email', () => {
  const reopen = async session => {
    act(() => render(null, host));
    await open(session);
  };

  it('comes back to the code, and starts over once it is used', async () => {
    await open();
    await submit(email);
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
    await press('Use another email');
    await reopen();
    expect(field().getAttribute('type')).toBe('email');

    await submit(email);
    await reopen({ user: { name: 'Ann', email }, google: true });
    await press('Sign out');
    expect(field().getAttribute('type')).toBe('email');
  });
});

it('offers Google only when the server has it', async () => {
  await open();
  expect(button('Continue with Google')).toBeUndefined();
  act(() => render(null, host));
  await open({ user: null, google: true });
  expect(button('Continue with Google')).toBeTruthy();
});

it('opens by itself after Google, and says when that failed', async () => {
  history.replaceState(null, '', '/?account=failed&error=access_denied');
  accounts.fetchSession.mockResolvedValue({ user: null, google: true });
  mount();
  await settle();
  expect(find('dialog').textContent).toContain('Google sign-in didn’t finish');
  expect(window.location.search).toBe('');
});

it('signs out', async () => {
  localStorage.setItem(accounts.ACCOUNT_KEY, 'Ann');
  await open({ user: { name: 'Ann', email }, google: false });
  expect(opener().textContent).toBe('Ann');
  await press('Sign out');
  expect(accounts.signOut).toHaveBeenCalledOnce();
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
  expect(accounts.deleteAccount).toHaveBeenCalledOnce();
  expect(status()).toBe('Your account is deleted.');
});

it('returns to sign-in when the session has ended', async () => {
  await open({ user: { name: 'Ann', email }, google: false });
  accounts.saveName.mockRejectedValue(refusal('signed_out', 'You are signed out.'));
  await submit('Bob');
  expect(status()).toBe('You are signed out.');
  expect(field().getAttribute('type')).toBe('email');
  expect(opener().textContent).toBe('Sign in');
});

it('can retry when the server is unreachable', async () => {
  accounts.fetchSession.mockRejectedValue(refusal('network', 'Couldn’t reach the server.'));
  mount();
  click(opener());
  await settle();
  expect(status()).toBe('Couldn’t reach the server.');
  accounts.fetchSession.mockResolvedValue({ user: null, google: false });
  await press('Retry');
  expect(field()).toBeTruthy();
});
