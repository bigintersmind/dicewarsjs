// The browser posts a replay for verification. Server codes map to stable UI copy.
import { getAIById } from '../ai/aiConfig.js';
import { createDailyChallenge, FIRST_RATED_BOARD } from './dailyChallenge.js';
import { SUBMISSION_VERSION, normalizeName, isPlainObject } from './dailySubmission.js';
export { NAME_PATTERN, normalizeName } from './dailySubmission.js';

export const DAILY_LEADERBOARD_URL =
  (import.meta.env?.VITE_DAILY_LEADERBOARD_URL || '').replace(/\/$/, '') || null;

// The standings start on the leaderboard's opening day. A fork can open later.
export const FIRST_BOARD = FIRST_RATED_BOARD;

const REQUEST_TIMEOUT_MS = 8000;

export const LEADERBOARD_MESSAGES = {
  disabled: 'The daily leaderboard is not available in this build.',
  not_submittable: 'There is no scored daily result to submit.',
  invalid_body: "The leaderboard couldn't read that result.",
  name_rejected: 'Pick a name of 1-16 letters, numbers, spaces, hyphens or underscores.',
  name_blocked: 'That name is not available. Pick another.',
  name_url: "Names can't be web addresses. Pick another.",
  wrong_board: "That result isn't from this daily board.",
  unverifiable: "That result couldn't be verified against today's board.",
  not_finished: 'That game has not finished yet.',
  date_closed: 'That board is closed to new results.',
  duplicate: 'You already posted this result today.',
  forbidden: 'This build is not allowed to post to the leaderboard.',
  rate_limited:
    'Too many submissions from your network. Wait a minute and try again. Each board also has a limit.',
  not_found: "The leaderboard isn't where this build expects it to be.",
  replay_not_found: 'That game is not available.',
  method_not_allowed: "The leaderboard didn't understand that request.",
  unavailable: 'The leaderboard is temporarily unavailable. Try again later.',
  network: "Couldn't reach the leaderboard. Check your connection and try again.",
  timeout: 'The leaderboard took too long to answer. Try again.',
  bad_response: 'The leaderboard sent an unexpected response.',
  server_error: 'The leaderboard is having trouble. Try again later.',
};

export function leaderboardError(code, message, cause) {
  const err = new Error(message || knownMessage(code) || LEADERBOARD_MESSAGES.bad_response, {
    cause,
  });
  err.code = code;
  return err;
}

// Sending the same replay again gets the same answer, whatever the name. After any
// other error a later post can still work: with another name, a connection, a new
// day's allowance or a repaired deployment.
const FINAL_REJECTIONS = new Set([
  'not_submittable',
  'invalid_body',
  'wrong_board',
  'unverifiable',
  'not_finished',
  'date_closed',
  // This run is on the board already, under a name that this browser didn't save.
  'duplicate',
]);

export function isFinalRejection(err) {
  return FINAL_REJECTIONS.has(err?.code);
}

// A server string such as "toString" is not a published error code.
function knownMessage(code) {
  return typeof code === 'string' && Object.hasOwn(LEADERBOARD_MESSAGES, code)
    ? LEADERBOARD_MESSAGES[code]
    : null;
}

export function isLeaderboardEnabled(url = DAILY_LEADERBOARD_URL) {
  return typeof url === 'string' && url.length > 0;
}

async function request(fetch, url, init) {
  if (typeof fetch !== 'function') throw leaderboardError('network');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller && setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response;
  let body = null;
  try {
    response = await fetch(url, { ...init, ...(controller && { signal: controller.signal }) });
    // The timeout covers both connecting and reading the response body.
    body = await response.json();
  } catch (err) {
    if (err?.name === 'AbortError') throw leaderboardError('timeout', undefined, err);
    if (!response) throw leaderboardError('network', undefined, err);
    if (response.ok) throw leaderboardError('bad_response', undefined, err);
    // An HTTP error with a non-JSON body still carries a meaningful status.
  } finally {
    clearTimeout(timer);
  }
  const valid = isPlainObject(body);
  if (response.status < 200 || response.status >= 300) {
    throw responseError(response.status, valid ? body : null);
  }
  if (!valid) throw leaderboardError('bad_response');
  return body;
}

function responseError(status, body) {
  const code = typeof body?.error === 'string' ? body.error : null;
  if (code && knownMessage(code)) return leaderboardError(code);
  if (status === 429) return leaderboardError('rate_limited');
  if (status >= 500) return leaderboardError('server_error');
  const message =
    typeof body?.message === 'string' ? body.message.slice(0, 200).replace(/\s+/g, ' ') : undefined;
  return leaderboardError(code ?? 'bad_response', message);
}

function boardUrl(url, date) {
  return `${url.replace(/\/+$/, '')}/daily/${encodeURIComponent(date)}`;
}

const GET_JSON = { method: 'GET', headers: { Accept: 'application/json' } };

function readTotals(totals) {
  return { finished: Number(totals?.finished) || 0, won: Number(totals?.won) || 0 };
}

export async function fetchDailyLeaderboard(
  date,
  { url = DAILY_LEADERBOARD_URL, fetch = globalThis.fetch } = {}
) {
  if (!isLeaderboardEnabled(url)) throw leaderboardError('disabled');
  const body = await request(fetch, boardUrl(url, date), GET_JSON);
  if (!Array.isArray(body.entries) || !isPlainObject(body.totals))
    throw leaderboardError('bad_response');
  return {
    date: typeof body.date === 'string' ? body.date : date,
    entries: body.entries,
    totals: readTotals(body.totals),
  };
}

/**
 * Fetch a win from the standings, for prepareReplay to check. The server keeps only the
 * board and the moves, so the seats get their names here.
 * @param {string} date
 * @param {{ replayId: number, name: string, turns: number }} entry - Its row on that board
 */
export async function fetchDailyReplay(
  date,
  { replayId, name, turns },
  { url = DAILY_LEADERBOARD_URL, fetch = globalThis.fetch } = {}
) {
  if (!isLeaderboardEnabled(url)) throw leaderboardError('disabled');
  const recording = await request(fetch, `${boardUrl(url, date)}/replays/${replayId}`, GET_JSON);
  const bots = createDailyChallenge(date).aiAssignments.map(id => (id ? getAIById(id).name : name));
  return { ...recording, metadata: { bots, turnCount: turns, winner: null } };
}

export async function submitDailyResult(
  { date, name, replay },
  { url = DAILY_LEADERBOARD_URL, fetch = globalThis.fetch } = {}
) {
  if (!isLeaderboardEnabled(url)) throw leaderboardError('disabled');
  const normalized = normalizeName(name);
  if (!normalized) throw leaderboardError('name_rejected');
  if (!isPlainObject(replay)) throw leaderboardError('not_submittable');
  const body = await request(fetch, `${boardUrl(url, date)}/results`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ version: SUBMISSION_VERSION, name: normalized, replay }),
  });
  if (body.accepted !== true) throw leaderboardError('bad_response');
  return {
    accepted: true,
    won: !!body.won,
    turns: Number(body.turns) || 0,
    rank: Number.isSafeInteger(body.rank) ? body.rank : null,
    totals: readTotals(body.totals),
  };
}
