import { useEffect, useReducer, useRef } from 'preact/hooks';

const MS_PER_MINUTE = 60000;
const MS_PER_DAY = 86400000;
// The server lets a board's games be watched once its own clock reaches midnight, and that
// can be a little after this one does.
const MS_LATE = 5000;

/**
 * How long today's board has left, such as "5 hr 12 min". The component renders again a few
 * seconds into each minute, so a date read while rendering changes together with the count.
 * @param {() => void} [onMinute] - Runs just before that render, for a date kept in state
 */
export function useTimeLeft(onMinute) {
  const [, tick] = useReducer(count => count + 1, 0);
  const latest = useRef(null);
  latest.current = onMinute;

  useEffect(() => {
    let timer;
    function wait() {
      timer = setTimeout(
        () => {
          wait();
          latest.current?.();
          tick();
        },
        MS_PER_MINUTE - (Date.now() % MS_PER_MINUTE) + MS_LATE
      );
    }
    wait();
    return () => clearTimeout(timer);
  }, []);

  // Rounding up agrees with a clock on the wall, and the last minute reads "1 min".
  const minutes = Math.ceil((MS_PER_DAY - (Date.now() % MS_PER_DAY)) / MS_PER_MINUTE);
  const hours = Math.floor(minutes / 60);
  // Not "12m": VoiceOver says "12 meters".
  return hours ? `${hours} hr ${minutes % 60} min` : `${minutes} min`;
}
