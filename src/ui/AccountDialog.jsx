/** Optional accounts: the home-screen button and the dialog behind it. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  CODE_MINUTES,
  deleteAccount,
  fetchSession,
  googleSignInUrl,
  isAccountsEnabled,
  readCodeAddress,
  readRememberedAccount,
  rememberAccount,
  rememberCodeAddress,
  requestCode,
  saveName,
  signInWithCode,
  signOut,
  takeSignInReturn,
} from '../game/accounts.js';
import { NAME_MAX_LENGTH } from '../game/dailySubmission.js';
import { SetupDialog } from './SetupDialog.jsx';
import { TableIcon } from './tabletopIcons.jsx';
import './account.css';

const PRIVACY_URL = '/privacy.html';

/** Google's own mark, in the colors its sign-in guidelines ask for. */
function GoogleMark() {
  return (
    <svg className="account-google" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/** One field and its button. A step that replaces another takes the focus with it. */
function FieldForm({ label, action, initial = '', busy, invalid, autoFocus, onSubmit, input }) {
  const [value, setValue] = useState(initial);
  const ref = useRef(null);
  useLayoutEffect(() => {
    if (autoFocus) ref.current.focus();
  }, []);
  // A saved name can come back tidied.
  useLayoutEffect(() => setValue(initial), [initial]);
  return (
    <form
      noValidate
      className="account-form"
      onSubmit={event => {
        event.preventDefault();
        if (!busy) onSubmit(value);
      }}
    >
      <label htmlFor="dw-account-field">{label}</label>
      <div>
        <input
          ref={ref}
          id="dw-account-field"
          className="account-field"
          value={value}
          aria-describedby="dw-account-status"
          aria-invalid={invalid ? 'true' : undefined}
          onInput={event => setValue(event.currentTarget.value)}
          {...input}
        />
        <button type="submit" className="tt-button tt-gold" aria-disabled={busy || undefined}>
          {action}
        </button>
      </div>
    </form>
  );
}

function SignIn({ google, busy, invalid, email, returning, onEmail, onGoogle }) {
  return (
    <>
      <p>Pick a player name that no other account can use. You can always play as a guest.</p>
      <FieldForm
        label="Email"
        action="Email me a code"
        busy={busy}
        invalid={invalid}
        autoFocus={returning}
        onSubmit={onEmail}
        input={{ type: 'email', autoComplete: 'email', maxLength: 254 }}
        initial={email}
      />
      {google && (
        <button
          type="button"
          className="tt-button"
          aria-disabled={busy || undefined}
          onClick={() => !busy && onGoogle()}
        >
          <GoogleMark />
          Continue with Google
        </button>
      )}
    </>
  );
}

function EnterCode({ email, busy, invalid, onCode, onResend, onBack }) {
  return (
    <>
      <p>
        We sent a six-digit code to <strong>{email}</strong>. It works for {CODE_MINUTES} minutes.
      </p>
      <FieldForm
        label="Code"
        action="Sign in"
        busy={busy}
        invalid={invalid}
        autoFocus
        onSubmit={onCode}
        input={{ type: 'text', inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 12 }}
      />
      <div className="account-more">
        <button
          type="button"
          className="tt-button tt-small"
          aria-disabled={busy || undefined}
          onClick={() => !busy && onResend()}
        >
          Send a new code
        </button>
        <button
          type="button"
          className="tt-button tt-small"
          aria-disabled={busy || undefined}
          onClick={() => !busy && onBack()}
        >
          Use another email
        </button>
      </div>
    </>
  );
}

function SignedIn({ user, busy, invalid, autoFocus, onName, onSignOut, onDelete }) {
  const [confirming, setConfirming] = useState(false);
  const keepRef = useRef(null);
  const deleteRef = useRef(null);
  const moved = useRef(false);
  // Each of these buttons unmounts when pressed, so hand the focus on.
  useLayoutEffect(() => {
    if (moved.current) (confirming ? keepRef : deleteRef).current?.focus();
    moved.current = true;
  }, [confirming]);

  return (
    <>
      <p>
        Signed in as <strong>{user.email}</strong>.
      </p>
      <FieldForm
        label="Player name"
        action={user.name ? 'Change name' : 'Save name'}
        busy={busy}
        invalid={invalid}
        autoFocus={autoFocus}
        onSubmit={onName}
        input={{
          type: 'text',
          autoComplete: 'nickname',
          maxLength: NAME_MAX_LENGTH,
        }}
        initial={user.name ?? ''}
      />
      {confirming ? (
        <div className="account-confirm" role="group" aria-label="Delete account">
          <p>
            Delete your account? Your email and player name are erased for good. Results already on
            the daily leaderboard stay there.
          </p>
          <div className="account-more">
            <button
              ref={keepRef}
              type="button"
              className="tt-button tt-small"
              aria-disabled={busy || undefined}
              onClick={() => !busy && setConfirming(false)}
            >
              Keep it
            </button>
            {/* A refusal can say to sign out first, so bring that button back. */}
            <button
              type="button"
              className="tt-button tt-small account-danger"
              aria-disabled={busy || undefined}
              onClick={() => !busy && onDelete().then(() => setConfirming(false))}
            >
              Delete for good
            </button>
          </div>
        </div>
      ) : (
        <div className="account-more">
          <button
            type="button"
            className="tt-button tt-small"
            aria-disabled={busy || undefined}
            onClick={() => !busy && onSignOut()}
          >
            Sign out
          </button>
          <button
            ref={deleteRef}
            type="button"
            className="tt-button tt-small"
            onClick={() => setConfirming(true)}
          >
            Delete account
          </button>
        </div>
      )}
    </>
  );
}

/**
 * @param {Object} props
 * @param {boolean} [props.failed] - A Google sign-in has just come back without succeeding
 * @param {boolean} [props.known] - The player seems to be signed in. The first reply settles it.
 * @param {(user: import('../game/accounts.js').AccountUser | null) => void} props.onUser
 * @param {() => void} props.onClose
 */
export function AccountDialog({ failed, known, onUser, onClose }) {
  const [session, setSession] = useState(null);
  const [email, setEmail] = useState(() => readCodeAddress() ?? '');
  const [codeSent, setCodeSent] = useState(email !== '');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  // False until the player does something here, so opening the dialog doesn't grab a field.
  const [stepped, setStepped] = useState(false);
  const live = useRef(true);
  useEffect(() => () => (live.current = false), []);
  const statusRef = useRef(null);
  // On a small screen the line can be out of view, and then a refusal looks like a dead button.
  useEffect(() => {
    if (status) statusRef.current.scrollIntoView?.({ block: 'nearest' });
  }, [status]);

  function setUser(user) {
    setSession(now => ({ ...now, user }));
    onUser(user);
  }

  /** @param {string | null} to - The address a code went to, or null to stop waiting for it. */
  function waitForCode(to) {
    rememberCodeAddress(to);
    setCodeSent(to !== null);
  }

  /** Run one request at a time. Its error message goes in the live line below the form. */
  async function run(task, working) {
    setBusy(true);
    setStatus(working ? { text: working } : null);
    try {
      const done = await task();
      if (live.current) setStatus(done ? { text: done } : null);
    } catch (err) {
      if (!err?.code) console.error('[Accounts] request failed:', err);
      if (!live.current) return;
      if (err?.code === 'signed_out') {
        setStepped(true);
        setUser(null);
      }
      setStatus({
        text: err?.code ? err.message : 'Something went wrong. Try again.',
        error: true,
        code: err?.code,
      });
    } finally {
      if (live.current) setBusy(false);
    }
  }

  function load() {
    return run(async () => {
      const found = await fetchSession();
      if (!live.current) return;
      setSession(found);
      onUser(found.user);
      if (found.user) waitForCode(null);
    }, 'Loading…');
  }
  useEffect(() => {
    load();
  }, []);

  const sendCode = (to, message) =>
    run(async () => {
      await requestCode(to);
      setEmail(to);
      waitForCode(to);
      setStepped(true);
      return message;
    }, 'Sending…');

  const enterCode = code =>
    run(async () => {
      const { user } = await signInWithCode(email, code);
      setStepped(true);
      waitForCode(null);
      setUser(user);
      return user.name ? `Welcome back, ${user.name}.` : 'You’re in. Pick a player name.';
    }, 'Checking…');

  const withGoogle = () =>
    run(async () => {
      window.location.assign(await googleSignInUrl());
      return 'Opening Google…';
    }, 'Opening Google…');

  const changeName = name =>
    run(async () => {
      // The server tidies the spacing, so show what it kept.
      const { name: saved } = await saveName(name, user.email);
      setUser({ ...user, name: saved });
      return `Saved. You’re ${saved}.`;
    }, 'Saving…');

  const leave = (request, message) =>
    run(async () => {
      await request();
      setStepped(true);
      setUser(null);
      return message;
    }, 'Working…');

  const user = session?.user;
  // Mark the field only when the refusal is about what is in it.
  const about = user ? /^name_/ : codeSent ? /^code_/ : /^email_(invalid|refused)$/;
  const shared = { busy, invalid: about.test(status?.code ?? '') };
  return (
    <SetupDialog title={(session ? user : known) ? 'Your account' : 'Sign in'} onClose={onClose}>
      <div className="account">
        {failed && !user && !stepped && (
          <p>Google sign-in didn’t finish. Try again, or use an email code.</p>
        )}
        {!session && (stepped || status?.error) && (
          <button
            type="button"
            className="tt-button tt-small"
            aria-disabled={busy || undefined}
            onClick={() => {
              if (busy) return;
              setStepped(true);
              load();
            }}
          >
            <TableIcon name="refresh" />
            Retry
          </button>
        )}
        {session && !user && !codeSent && (
          <SignIn
            {...shared}
            google={session.google}
            email={email}
            returning={stepped}
            onEmail={to => sendCode(to.trim())}
            onGoogle={withGoogle}
          />
        )}
        {session && !user && codeSent && (
          <EnterCode
            {...shared}
            email={email}
            onCode={enterCode}
            onResend={() => sendCode(email, 'New code sent. The old one no longer works.')}
            onBack={() => {
              waitForCode(null);
              setStatus(null);
              setStepped(true);
            }}
          />
        )}
        {user && (
          <SignedIn
            {...shared}
            user={user}
            autoFocus={stepped || !user.name}
            onName={changeName}
            onSignOut={() => leave(signOut, 'You’re signed out.')}
            onDelete={() => leave(() => deleteAccount(user.email), 'Your account is deleted.')}
          />
        )}
        <p
          ref={statusRef}
          id="dw-account-status"
          className={status?.error ? 'account-status account-error' : 'account-status'}
          aria-live="polite"
        >
          {status?.text ?? ''}
        </p>
        {session && (user || !codeSent) && (
          <p className="account-note">
            We use your email only to sign you in. <a href={PRIVACY_URL}>Privacy</a>
          </p>
        )}
      </div>
    </SetupDialog>
  );
}

/** Opens by itself when Google sends the player back. */
export function AccountButton() {
  // How Google sent the player back, until they open the dialog themselves.
  const [returned, setReturned] = useState(() => (isAccountsEnabled() ? takeSignInReturn() : null));
  const [open, setOpen] = useState(returned !== null);
  const [name, setName] = useState(() => {
    const remembered = readRememberedAccount();
    if (returned !== 'open' || remembered !== null) return remembered;
    // Remember a Google sign-in at once. The player can close the dialog and start a game before
    // the server answers, and then no later visit would ask for the session.
    rememberAccount({ name: null });
    return '';
  });
  const enabled = isAccountsEnabled();
  const buttonRef = useRef(null);
  const check = useRef(null);

  function update(user) {
    // This is newer than the answer to a check that is still running.
    check.current = null;
    rememberAccount(user);
    setName(user && (user.name ?? ''));
  }

  // The server renews the sign-in when it is asked for the session, so ask on every visit, not
  // only when the player opens the dialog. Ask once more when the dialog closes, because that can
  // be before its own request is answered. A guest has no session to ask about.
  useEffect(() => {
    if (!enabled || open || name === null) return undefined;
    const mine = {};
    check.current = mine;
    fetchSession().then(
      ({ user }) => check.current === mine && update(user),
      err => console.warn('[Accounts] could not check the session:', err)
    );
    return () => (check.current = null);
  }, [open]);

  // Closing returns the focus to whatever opened the dialog. After Google, that is nothing.
  useEffect(() => {
    if (returned && !open) buttonRef.current.focus();
  }, [open]);

  if (!enabled) return null;

  const label = name === null ? 'Sign in' : name || 'Your account';
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="home-help home-account"
        aria-haspopup="dialog"
        aria-label={name ? `Your account: ${name}` : label}
        onClick={() => {
          setReturned(null);
          setOpen(true);
        }}
      >
        <TableIcon name="person" />
        <span>{label}</span>
      </button>
      {open && (
        <AccountDialog
          failed={returned === 'failed'}
          known={name !== null}
          onUser={update}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
