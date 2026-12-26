/** Every ranked win on today's and yesterday's boards, for the home dialog and the result card. */
import { useEffect, useState } from 'preact/hooks';
import { dailyDate, dailyIdForDate, formatDailyDate } from '../game/dailyChallenge.js';
import { fetchDailyLeaderboard } from '../game/dailyLeaderboard.js';
import { readDailyRecord } from '../store/dailyRecords.js';
import { SetupDialog } from './SetupDialog.jsx';
import { TableIcon } from './tabletopIcons.jsx';
import './dailyStandings.css';

const MS_PER_DAY = 86400000;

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

function StandingsTable({ date, entries, own }) {
  return (
    <table>
      <caption className="sr-only">Wins on {formatDailyDate(date)}, fewest turns first</caption>
      <thead>
        <tr>
          <th scope="col">Rank</th>
          <th scope="col">Name</th>
          <th scope="col">Turns</th>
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
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * @param {Object} props
 * @param {string} [props.initialDate] - The board to open on, if it is today's or yesterday's
 * @param {() => void} props.onClose
 */
export function DailyStandingsDialog({ initialDate, onClose }) {
  const [picked, setPicked] = useState(initialDate);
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

  return (
    <SetupDialog title="Daily standings" onClose={onClose}>
      <div className="daily-standings">
        <div className="standings-days" role="group" aria-label="Board">
          {days.map(([day, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={day === date}
              onClick={() => setPicked(day)}
            >
              {label} <time dateTime={day}>{formatDailyDate(day)}</time>
            </button>
          ))}
        </div>
        <p className="standings-status" aria-live="polite">
          {error ? error.message : page ? summarize(page, date === today) : 'Loading…'}
        </p>
        {beyondList && <p>You were #{official.submission.rank} when you posted.</p>}
        {error && (
          <button type="button" className="tt-button tt-small" onClick={retry}>
            <TableIcon name="refresh" />
            Retry
          </button>
        )}
        {page?.entries.length > 0 && (
          <StandingsTable date={date} entries={page.entries} own={own} />
        )}
      </div>
    </SetupDialog>
  );
}
