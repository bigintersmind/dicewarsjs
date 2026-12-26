/** The leaderboard post, shared by the result card and the Daily Conquest dialog. */
import { useState } from 'preact/hooks';
import { isFinalRejection, normalizeName } from '../game/dailyLeaderboard.js';
import './results.css';

const NAME_STORAGE_KEY = 'dicewars_daily_name';

function readRememberedName() {
  try {
    return localStorage.getItem(NAME_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function rememberName(name) {
  try {
    localStorage.setItem(NAME_STORAGE_KEY, name);
  } catch {
    // Storage can be blocked. The post itself doesn't need it.
  }
}

function confirmationFor(posting) {
  if (!posting) return null;
  return `Posted as ${posting.name}${posting.rank ? ` · #${posting.rank}` : ''}`;
}

/**
 * Keep one live line mounted across messages, including confirmations
 * already shown on the button and spoken via the visually hidden span.
 * @param {{status: {text: string, tone: 'info' | 'quiet' | 'error'} | null}} props
 */
export function DailyStatus({ status }) {
  const liveClass =
    status?.tone === 'error' ? 'dw-daily-live dw-daily-live-error' : 'dw-daily-live';
  return (
    <p id="dw-daily-status" className={liveClass} aria-live="polite">
      <span className={status?.tone === 'quiet' ? 'sr-only' : undefined}>{status?.text ?? ''}</span>
    </p>
  );
}

/**
 * Keep the form mounted after a post so focus stays on the submit button or the
 * name field, whichever triggered it. The caller renders a DailyStatus nearby.
 * @param {Object} props
 * @param {{name: string, rank: number | null} | null} [props.submission] - The saved post
 * @param {(name: string) => Promise<{name: string, rank: number | null}>} props.onSubmitScore
 * @param {Object | null} props.status
 * @param {(status: Object | null) => void} props.onStatus
 * @param {() => void} [props.onPosted]
 */
export function DailyPostForm({ submission, onSubmitScore, status, onStatus, onPosted }) {
  const [name, setName] = useState(readRememberedName);
  const [pending, setPending] = useState(false);
  const [posted, setPosted] = useState(null);
  // The label once the leaderboard has turned this run down for good.
  const [refused, setRefused] = useState(null);

  const alreadyPosted = submission ?? posted;
  const settled = Boolean(alreadyPosted || refused);
  async function submit(event) {
    event.preventDefault();
    if (pending || settled || !onSubmitScore) return;
    setPending(true);
    onStatus(null);
    // Remember the name before the reply. If that reply is lost, the server
    // recognizes a later retry only under the same name.
    const normalized = normalizeName(name);
    if (normalized) rememberName(normalized);
    try {
      const posting = await onSubmitScore(name);
      setPosted(posting);
      onStatus({ text: confirmationFor(posting), tone: 'quiet' });
      onPosted?.();
    } catch (err) {
      // Only coded leaderboard errors carry a player-facing message.
      if (!err?.code) console.error('[Daily Conquest] Submission failed:', err);
      if (isFinalRejection(err)) {
        setRefused(err.code === 'duplicate' ? 'Already posted' : 'Not posted');
      }
      onStatus({
        text: (err?.code && err.message) || 'Could not post your result.',
        tone: 'error',
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="dw-daily-row" onSubmit={submit}>
      <label htmlFor="dw-daily-name">Name</label>
      <input
        id="dw-daily-name"
        className="dw-daily-name"
        type="text"
        maxLength={16}
        value={alreadyPosted ? alreadyPosted.name : name}
        readOnly={settled}
        aria-describedby="dw-daily-status"
        aria-invalid={status?.tone === 'error' && !refused ? 'true' : undefined}
        onInput={event => setName(event.target.value)}
      />
      {/* aria-disabled preserves focus. submit() guards repeated submits. */}
      <button
        type="submit"
        className="tt-button dw-share-btn"
        aria-disabled={pending || settled ? 'true' : undefined}
      >
        {confirmationFor(alreadyPosted) ?? refused ?? (pending ? 'Posting…' : 'Post')}
      </button>
    </form>
  );
}
