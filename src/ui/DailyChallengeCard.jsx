/**
 * The tile opens today's rules and standings. Only the first finished run is
 * scored. The same board stays available for practice after that.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  createDailyChallenge,
  dailyDate,
  dailyIdForDate,
  formatDailyDate,
} from '../game/dailyChallenge.js';
import { DAILY_STORAGE_KEY, readDailyRecord } from '../store/dailyRecords.js';
import { DAILY_PENDING_KEY, readDailyPending } from '../store/dailyPending.js';
import { canRescoreDaily } from '../store/dailyRescore.js';
import { fetchDailyLeaderboard, isLeaderboardEnabled } from '../game/dailyLeaderboard.js';
import { DailyPostForm, DailyStatus } from './DailyPostForm.jsx';
import { DailyStandingsDialog } from './DailyStandingsDialog.jsx';
import { SetupDialog } from './SetupDialog.jsx';
import { TableIcon } from './tabletopIcons.jsx';
import './dailyChallenge.css';

function formatTurns(count) {
  return `${count} ${count === 1 ? 'turn' : 'turns'}`;
}

function tileSubtitle(official, rescore) {
  if (rescore) return 'Play again for the leaderboard';
  if (!official) return 'One map for everyone';
  if (official.won) return `Won in ${formatTurns(official.turns)} · Practice`;
  return official.drew ? 'Draw · Practice' : 'Eliminated · Practice';
}

function describeResult(official) {
  const turns = formatTurns(official.turns);
  if (official.won) return `Today: won in ${turns}.`;
  if (official.drew) return `Today: a draw after ${turns}.`;
  return `Today: eliminated after ${turns}.`;
}

/**
 * Keep the optional leaderboard warm between visits to the dialog. Ignore
 * late responses and warn once per card mount if the service is unavailable.
 * A post for this board fetches it again, leaving the old page up meanwhile.
 */
function useDailyLeaderboard(date, posted) {
  const [page, setPage] = useState(null);
  const warned = useRef(false);
  useEffect(() => {
    if (!isLeaderboardEnabled()) return undefined;
    let live = true;
    fetchDailyLeaderboard(date)
      .then(result => {
        if (live) setPage(result);
      })
      .catch(err => {
        if (live && err?.code !== 'disabled' && !warned.current) {
          warned.current = true;
          console.warn('[Daily Conquest] leaderboard unavailable:', err);
        }
      });
    return () => {
      live = false;
    };
  }, [date, posted]);
  // Never show yesterday's page while today's loads.
  return page?.date === date ? page : null;
}

/** Winners are ranked by turns. Totals still matter on a day with no wins. */
function DailyStandings({ page }) {
  const { entries, totals } = page;
  return (
    <>
      {entries.length > 0 && (
        <ol aria-label="Today’s top three">
          {entries.slice(0, 3).map(entry => (
            <li key={entry.rank}>
              <span>#{entry.rank}</span>
              <span>{entry.name}</span>
              <span>{formatTurns(entry.turns)}</span>
            </li>
          ))}
        </ol>
      )}
      <div>
        {totals.finished === 0
          ? 'Nobody has finished today yet.'
          : `${totals.finished} finished today · ${totals.won} won`}
      </div>
    </>
  );
}

/** The date matters: a run finished before midnight can be posted the next day. */
function DailyPendingPost({ pending, submission, onPost, onPosted }) {
  const [status, setStatus] = useState(null);
  return (
    <section className="daily-post" aria-labelledby="dw-daily-post-title">
      <h3 id="dw-daily-post-title">
        Your <time dateTime={pending.date}>{formatDailyDate(pending.date)}</time> result
      </h3>
      <DailyPostForm
        submission={submission}
        onSubmitScore={name => onPost(pending, name)}
        status={status}
        onStatus={setStatus}
        onPosted={onPosted}
      />
      <DailyStatus status={status} />
    </section>
  );
}

function readBoard(date = dailyDate()) {
  const board = readDailyRecord(createDailyChallenge(date).id);
  return { date, ...board, rescore: canRescoreDaily(date, board.record) };
}

/**
 * @param {Object} props
 * @param {(date: string) => void} props.onStart - Play today's board (scored
 *   the first time it is completed, practice after that)
 * @param {(pending: import('../store/dailyPending.js').DailyPending, name: string) =>
 *   Promise<{name: string, rank: number | null}>} [props.onPost] - Post an earlier run
 */
export function DailyChallengeCard({ onStart, onPost }) {
  const [open, setOpen] = useState(false);
  const [standings, setStandings] = useState(false);
  const [pending, setPending] = useState(null);
  const [{ date, record, available, streak, rescore }, setBoard] = useState(readBoard);

  // A timer tick only checks the date. Focus and storage events can mean
  // another tab completed the same board, so they also refresh the record.
  const currentBoard = (reload = false) => {
    const today = dailyDate();
    if (reload || today !== date) {
      setBoard(readBoard(today));
      // Posting clears the stored entry. Keep the form up to confirm it.
      setPending(shown => shown ?? readPending());
    }
    return today;
  };
  const readPending = () => (onPost && isLeaderboardEnabled() ? readDailyPending() : null);

  useEffect(() => {
    const refresh = () => currentBoard(true);
    const onStorage = event => {
      // A null key signals that another tab cleared all storage.
      if ([null, DAILY_STORAGE_KEY, DAILY_PENDING_KEY].includes(event.key)) refresh();
    };
    const timer = setInterval(currentBoard, 60000);
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, [date]);

  // Midnight can fall between ticks, including while the dialog is open.
  const showDetails = () => {
    currentBoard();
    setPending(readPending());
    setOpen(true);
  };
  const start = () => {
    setOpen(false);
    onStart(currentBoard());
  };

  const official = record?.official ?? null;
  const submission = official?.submission ?? null;
  const page = useDailyLeaderboard(date, Boolean(submission));

  return (
    <section className="home-daily" aria-labelledby="dw-daily-title">
      {/* The button and its label share one grid cell. The h2 remains a
          navigable heading outside the button's presentational subtree. */}
      <button
        className="daily-tile"
        type="button"
        aria-labelledby="dw-daily-title"
        aria-describedby="dw-daily-subtitle"
        aria-haspopup="dialog"
        onClick={showDetails}
      />
      <div className="daily-label">
        <span className="daily-badge">
          <TableIcon name="calendar" />
        </span>
        <div>
          <h2 id="dw-daily-title">Daily Conquest</h2>
          <span id="dw-daily-subtitle">{tileSubtitle(official, rescore)}</span>
        </div>
        <TableIcon name="chevron" />
      </div>
      {open && (
        <SetupDialog
          title="Daily Conquest"
          onClose={() => setOpen(false)}
          actions={
            <button type="button" className="home-primary" onClick={start}>
              {official && !rescore ? 'Practice' : 'Play daily'}
            </button>
          }
        >
          <div className="daily-details">
            <p className="daily-date">
              <time dateTime={date}>{formatDailyDate(date)}</time> · New board at 00:00 UTC
            </p>
            <p>4 players · Small · Hard · Fair dice</p>
            {official ? (
              <>
                <strong>{describeResult(official)}</strong>
                {submission && pending?.date !== date && (
                  <p>
                    Posted as {submission.name}
                    {submission.rank ? ` · #${submission.rank}` : ''}
                  </p>
                )}
                <p>
                  {rescore
                    ? 'The leaderboard opened after you finished. Play again: your next finished run replaces this one, and you can post it.'
                    : 'Practice runs don’t count.'}
                </p>
              </>
            ) : (
              <>
                <p>
                  Everyone gets the same board and the same dice. Win in as few turns as you can.
                </p>
                <p>
                  <strong>Your first finished run is the scored one.</strong> Practice runs don’t
                  count.
                </p>
                {!available && <p>Personal results can’t be saved in this browser.</p>}
              </>
            )}
            {streak >= 2 && <p>Streak: {streak} days</p>}
            {pending && (
              <DailyPendingPost
                key={pending.date}
                pending={pending}
                submission={
                  readDailyRecord(dailyIdForDate(pending.date)).record?.official?.submission
                }
                onPost={onPost}
                onPosted={() => currentBoard(true)}
              />
            )}
            {/* Reserve the leaderboard slot so the action stays put while loading. */}
            {isLeaderboardEnabled() && (
              <>
                <div className="dw-daily-board">{page && <DailyStandings page={page} />}</div>
                <button
                  type="button"
                  className="tt-button tt-small daily-all"
                  aria-haspopup="dialog"
                  onClick={() => setStandings(true)}
                >
                  <TableIcon name="podium" />
                  Full standings
                </button>
              </>
            )}
          </div>
        </SetupDialog>
      )}
      {/* A second modal above the first. Closing it returns focus to its button. */}
      {standings && <DailyStandingsDialog onClose={() => setStandings(false)} />}
    </section>
  );
}
