/** Every ranked win on today's and yesterday's boards, and the best games to watch. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { prepareReplay } from '../controller/sharedReplay.js';
import { dailyDate, dailyIdForDate, formatDailyDate } from '../game/dailyChallenge.js';
import { fetchDailyLeaderboard, fetchDailyReplay } from '../game/dailyLeaderboard.js';
import { readDailyRecord } from '../store/dailyRecords.js';
import { SetupDialog } from './SetupDialog.jsx';
import { TableIcon } from './tabletopIcons.jsx';
import './dailyStandings.css';

const MS_PER_DAY = 86400000;
const TOP_GAMES = 3;

/** The server sends no replayId until the board's UTC day is over, or if it has no recording. */
function isWatchable({ rank, replayId }) {
  return rank <= TOP_GAMES && replayId != null;
}

/** Keep each board that has loaded, so switching days shows it while it refreshes. */
function useBoards(date) {
  const [boards, setBoards] = useState({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const update = patch => {
      if (live) setBoards(all => ({ ...all, [date]: { ...all[date], ...patch } }));
    };
    update({ error: null });
    fetchDailyLeaderboard(date).then(
      page => update({ page }),
      err => {
        console.warn('[Daily Conquest] standings unavailable:', err);
        update({ error: err });
      }
    );
    return () => {
      live = false;
    };
  }, [date, attempt]);
  return [boards[date] ?? {}, () => setAttempt(n => n + 1)];
}

// Names aren't unique and the server never says whose row is whose. Later posts can
// only push a win down, so take the first match at or below its rank when posted.
function findOwnEntry(entries, { submission, turns }) {
  if (!submission?.rank) return null;
  return (
    entries.find(
      entry =>
        entry.name === submission.name && entry.turns === turns && entry.rank >= submission.rank
    ) ?? null
  );
}

function summarize({ entries, totals }, isToday) {
  if (totals.finished === 0) return isToday ? 'No results yet.' : 'No results.';
  const parts = [`${totals.finished} finished`, `${totals.won} won`];
  if (totals.won > entries.length) parts.push(`Top ${entries.length} shown`);
  return parts.join(' · ');
}

function StandingsTable({ date, entries, own, onWatch }) {
  return (
    <table>
      <caption className="sr-only">Wins on {formatDailyDate(date)}, fewest turns first</caption>
      <thead>
        <tr>
          <th scope="col">Rank</th>
          <th scope="col">Name</th>
          <th scope="col">Turns</th>
          {onWatch && (
            <th scope="col">
              <span className="sr-only">Replay</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {entries.map(entry => (
          <tr key={entry.rank} data-own={entry === own || undefined}>
            <td>{entry.rank}</td>
            <th scope="row">
              {entry.name}
              {entry === own && <span className="standings-you"> You</span>}
            </th>
            <td>{entry.turns}</td>
            {onWatch && (
              <td>
                {isWatchable(entry) && (
                  <button
                    type="button"
                    className="tt-button tt-small"
                    aria-label={`Watch #${entry.rank}, ${entry.name}`}
                    onClick={event => onWatch(entry, event.currentTarget)}
                  >
                    <TableIcon name="eye" />
                    Watch
                  </button>
                )}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * @param {Object} props
 * @param {string} [props.initialDate] - The board to open on, if it is today's or yesterday's
 * @param {boolean} [props.open] - False while a game opened from here is on screen
 * @param {(replay: Object) => void} props.onWatch
 * @param {() => void} props.onClose
 */
export function DailyStandingsDialog({ initialDate, open = true, onWatch, onClose }) {
  const [picked, setPicked] = useState(initialDate);
  const [notice, setNotice] = useState(null);
  const latest = useRef(0);
  const watched = useRef(null);
  // Hold a date, not a tab, so the board on screen stays put if midnight passes.
  const today = dailyDate();
  const days = [
    [today, 'Today'],
    [dailyDate(new Date(Date.parse(`${today}T00:00:00Z`) - MS_PER_DAY)), 'Yesterday'],
  ];
  const date = days.some(([day]) => day === picked) ? picked : today;
  const [{ page, error }, retry] = useBoards(date);

  const official = readDailyRecord(dailyIdForDate(date)).record?.official;
  const own = page && official ? findOwnEntry(page.entries, official) : null;
  const beyondList = page && !own && official?.submission?.rank > page.entries.length;

  useEffect(
    () => () => {
      latest.current++;
    },
    []
  );
  // SetupDialog has just shown the list again. Return to the game that was watched.
  useLayoutEffect(() => {
    if (open) watched.current?.focus();
  }, [open]);

  function dropNotice() {
    latest.current++;
    setNotice(null);
  }

  /** A late answer is dropped after another press, a change of day or a close. */
  async function watch(entry, button) {
    const request = ++latest.current;
    setNotice('Loading the game…');
    try {
      const replay = prepareReplay(await fetchDailyReplay(date, entry));
      if (request !== latest.current) return;
      setNotice(null);
      watched.current = button;
      onWatch(replay);
    } catch (err) {
      console.warn('[Daily Conquest] Could not play back a game:', err);
      // Only coded leaderboard errors carry a player-facing message.
      if (request === latest.current)
        setNotice(err.code ? err.message : 'That game can’t be played back.');
    }
  }

  return (
    <SetupDialog title="Daily standings" open={open} onClose={onClose}>
      <div className="daily-standings">
        <div className="standings-days" role="group" aria-label="Board">
          {days.map(([day, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={day === date}
              onClick={() => {
                dropNotice();
                setPicked(day);
              }}
            >
              {label} <time dateTime={day}>{formatDailyDate(day)}</time>
            </button>
          ))}
        </div>
        <p className="standings-status" aria-live="polite">
          {notice ?? error?.message ?? (page ? summarize(page, date === today) : 'Loading…')}
        </p>
        {date === today && page?.entries.length > 0 && (
          <p className="standings-status">Watch today’s top three from 00:00 UTC.</p>
        )}
        {beyondList && <p>You were #{official.submission.rank} when you posted.</p>}
        {error && (
          <button
            type="button"
            className="tt-button tt-small"
            onClick={() => {
              dropNotice();
              retry();
            }}
          >
            <TableIcon name="refresh" />
            Retry
          </button>
        )}
        {page?.entries.length > 0 && (
          <StandingsTable
            date={date}
            entries={page.entries}
            own={own}
            onWatch={page.entries.some(isWatchable) ? watch : null}
          />
        )}
      </div>
    </SetupDialog>
  );
}
