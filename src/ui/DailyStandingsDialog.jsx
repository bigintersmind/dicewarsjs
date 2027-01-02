/** The ranked wins on any daily board, and the best games of past boards to watch. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { prepareReplay } from '../controller/sharedReplay.js';
import { createDailyChallenge, dailyDate, formatDailyDate } from '../game/dailyChallenge.js';
import { FIRST_BOARD, fetchDailyLeaderboard, fetchDailyReplay } from '../game/dailyLeaderboard.js';
import { readDailyRecord } from '../store/dailyRecords.js';
import { SetupDialog } from './SetupDialog.jsx';
import { TableIcon } from './tabletopIcons.jsx';
import { useTimeLeft } from './hooks/useTimeLeft.js';
import './dailyStandings.css';

const MS_PER_DAY = 86400000;
const TOP_GAMES = 3;

/** The server sends no replayId until the board's UTC day is over, or if it has no recording. */
function isWatchable({ rank, replayId }) {
  return rank <= TOP_GAMES && replayId != null;
}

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

/**
 * Keep each board that has loaded, so switching days shows it while it refreshes. The end of
 * a day loads the board again, because its games can be watched from then on.
 */
function useBoards(date, today) {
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
  }, [date, today, attempt]);
  return [boards[date] ?? {}, () => setAttempt(n => n + 1)];
}

// Later posts push a win down. If removing a row moved it up instead, the last
// match above the posted rank is the closest one in this rank-ordered list.
function findOwnEntry(entries, { submission, turns }) {
  if (!submission?.rank) return null;
  let above = null;
  for (const entry of entries) {
    if (entry.name !== submission.name || entry.turns !== turns) continue;
    if (entry.rank >= submission.rank) return entry;
    above = entry;
  }
  return above;
}

function summarize({ entries, totals }, isToday) {
  if (totals.finished === 0) return isToday ? 'No results yet.' : 'No results.';
  const parts = [`${totals.finished} finished`, `${totals.won} won`];
  if (totals.won > entries.length) parts.push(`Top ${entries.length} shown`);
  return parts.join(' · ');
}

/**
 * The date shows which way the arrow goes. CSS hides it in a narrow dialog.
 * At either end the arrow does nothing. A disabled button would lose keyboard focus there.
 */
function StepButton({ label, to, onPick }) {
  const date = to && formatDailyDate(to);
  const name = date ? `${label}, ${date}` : label;
  return (
    <button
      type="button"
      className="tt-button"
      aria-label={name}
      title={name}
      aria-disabled={to ? undefined : 'true'}
      onClick={() => to && onPick(to)}
    >
      <TableIcon name="chevron" />
      {date && <span>{date}</span>}
    </button>
  );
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
 * @param {string} [props.initialDate] - The board to open on. Today's if there is no such board
 * @param {boolean} [props.open] - False while a game opened from here is on screen
 * @param {(replay: Object) => void} props.onWatch
 * @param {() => void} props.onClose
 */
export function DailyStandingsDialog({ initialDate, open = true, onWatch, onClose }) {
  const today = dailyDate();
  const timeLeft = useTimeLeft();
  // Hold a date, not a position, so the board on screen stays put if midnight passes.
  const [picked, setPicked] = useState(initialDate ?? today);
  const [notice, setNotice] = useState(null);
  const latest = useRef(0);
  const watched = useRef(null);
  const dayMenu = useRef(null);
  const boards = useMemo(() => listBoards(today), [today]);
  const date = boards.some(({ day }) => day === picked) ? picked : today;
  const age = boards.findIndex(({ day }) => day === date);
  const [{ page, error }, retry] = useBoards(date, today);
  // Beside Retry, the count could pass for the time until the next try.
  const counting = date === today && !error;

  const { id, rating } = createDailyChallenge(date);
  const official = readDailyRecord(id).record?.official;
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

  function pick(day) {
    dropNotice();
    setPicked(day);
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
        <div className="standings-day">
          <StepButton label="Previous day" to={boards[age + 1]?.day} onPick={pick} />
          <select
            ref={dayMenu}
            aria-label="Day"
            value={date}
            onChange={event => pick(event.currentTarget.value)}
          >
            {boards.map(({ day, label }) => (
              <option key={day} value={day}>
                {label}
              </option>
            ))}
          </select>
          <TableIcon name="chevron" />
          <StepButton label="Next day" to={boards[age - 1]?.day} onPick={pick} />
        </div>
        <div className="standings-status">
          {rating && <strong>Difficulty {rating}/5</strong>}
          {/* Not in the live region, which would announce every minute. */}
          {counting && <p>{timeLeft} left</p>}
        </div>
        {/* Name the day a press led to. Two boards can have the same totals. */}
        <p className="standings-status" aria-live="polite" aria-atomic="true">
          <span className="sr-only">{boards[age].label}: </span>
          {notice ?? error?.message ?? (page ? summarize(page, date === today) : 'Loading…')}
        </p>
        {counting && page?.entries.length > 0 && (
          <p className="standings-status">Watch the top three when time runs out.</p>
        )}
        {beyondList && <p>You were #{official.submission.rank} when you posted.</p>}
        {error && (
          <button
            type="button"
            className="tt-button tt-small"
            onClick={() => {
              dropNotice();
              dayMenu.current?.focus();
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
