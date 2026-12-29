/** The ranked wins on any daily board, for the home screen and the result card. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { dailyDate, dailyIdForDate, formatDailyDate } from '../game/dailyChallenge.js';
import { FIRST_BOARD, fetchDailyLeaderboard } from '../game/dailyLeaderboard.js';
import { readDailyRecord } from '../store/dailyRecords.js';
import { SetupDialog } from './SetupDialog.jsx';
import { TableIcon } from './tabletopIcons.jsx';
import { useTimeLeft } from './hooks/useTimeLeft.js';
import './dailyStandings.css';

const MS_PER_DAY = 86400000;

function dateFormat(part) {
  return new Intl.DateTimeFormat(undefined, {
    ...part,
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** Every board, newest first. Today is there even if the clock is set before the first one. */
function listBoards(today) {
  const days = [today];
  while (days.at(-1) > FIRST_BOARD) {
    days.push(dailyDate(new Date(Date.parse(`${days.at(-1)}T00:00:00Z`) - MS_PER_DAY)));
  }
  // The menu has to fit a 320px screen, so a date gets a weekday or a year, never both.
  // The list grows every day, and a new formatter for each date would be slow on a phone.
  const withWeekday = dateFormat({ weekday: 'short' });
  const withYear = dateFormat({ year: 'numeric' });
  const label = (day, age) => {
    if (age < 2) return `${age ? 'Yesterday' : 'Today'}, ${formatDailyDate(day)}`;
    return (age < 365 ? withWeekday : withYear).format(new Date(`${day}T00:00:00Z`));
  };
  return days.map((day, age) => ({ day, label: label(day, age) }));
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

/** At either end the arrow does nothing. A disabled button would lose keyboard focus there. */
function StepButton({ label, to, onPick }) {
  return (
    <button
      type="button"
      className="tt-button"
      aria-label={label}
      title={label}
      aria-disabled={to ? undefined : 'true'}
      onClick={() => to && onPick(to)}
    >
      <TableIcon name="chevron" />
    </button>
  );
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
 * @param {string} [props.initialDate] - The board to open on. Today's if there is no such board
 * @param {() => void} props.onClose
 */
export function DailyStandingsDialog({ initialDate, onClose }) {
  const today = dailyDate();
  const timeLeft = useTimeLeft();
  // Hold a date, not a position, so the board on screen stays put if midnight passes.
  const [picked, setPicked] = useState(initialDate ?? today);
  const boards = useMemo(() => listBoards(today), [today]);
  const date = boards.some(({ day }) => day === picked) ? picked : today;
  const age = boards.findIndex(({ day }) => day === date);
  const [{ page, error }, retry] = useBoards(date);

  const official = readDailyRecord(dailyIdForDate(date)).record?.official;
  const own = page && official ? findOwnEntry(page.entries, official) : null;
  const beyondList = page && !own && official?.submission?.rank > page.entries.length;

  return (
    <SetupDialog title="Daily standings" onClose={onClose}>
      <div className="daily-standings">
        <div className="standings-day">
          <StepButton label="Previous day" to={boards[age + 1]?.day} onPick={setPicked} />
          <select
            aria-label="Day"
            value={date}
            onChange={event => setPicked(event.currentTarget.value)}
          >
            {boards.map(({ day, label }) => (
              <option key={day} value={day}>
                {label}
              </option>
            ))}
          </select>
          <TableIcon name="chevron" />
          <StepButton label="Next day" to={boards[age - 1]?.day} onPick={setPicked} />
        </div>
        <div className="standings-status">
          {/* The arrows don't say where they lead, and two boards can have the same totals. */}
          <p aria-live="polite" aria-atomic="true">
            <span className="sr-only">{boards[age].label}: </span>
            {error ? error.message : page ? summarize(page, date === today) : 'Loading…'}
          </p>
          {/* Not in the live region, which would announce every minute, and never beside Retry. */}
          {date === today && !error && <p>{timeLeft} left</p>}
        </div>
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
