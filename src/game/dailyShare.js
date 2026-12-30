export const GAME_URL = 'https://dicewars.cc/';

// Shared text is in English even when the UI date uses the reader's locale.
function formatShareDate(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatDailyShare({
  date,
  rating,
  won,
  turns,
  attacks,
  captures,
  streak = 0,
  drew = false,
}) {
  const outcome = won ? 'Won in' : drew ? 'Draw after' : 'Eliminated after';
  const duration = `${turns} turn${turns === 1 ? '' : 's'}`;
  const lines = [
    `Dice Wars Daily · ${formatShareDate(date)}${rating ? ` · Difficulty ${rating}/5` : ''}`,
    `${outcome} ${duration} · ${captures}/${attacks} attacks won`,
  ];
  if (streak >= 2) lines.push(`Streak: ${streak} days`);
  lines.push(GAME_URL);
  return lines.join('\n');
}
