import {
  DAILY_PENDING_KEY,
  clearDailyPending,
  readDailyPending,
  saveDailyPending,
} from '../../src/store/dailyPending.js';
import { createDailyChallenge } from '../../src/game/dailyChallenge.js';

const date = '2026-09-07';
const makeReplay = (day, turns = 1) => ({
  version: 2,
  config: { seed: createDailyChallenge(day).seed },
  actions: Array.from({ length: turns }, () => ({ type: 'END_TURN' })),
});
const pending = { date, replay: makeReplay(date) };

function memoryStorage(value = null) {
  return {
    getItem: vi.fn(() => value),
    setItem: vi.fn((_, next) => {
      value = next;
    }),
    removeItem: vi.fn(() => {
      value = null;
    }),
  };
}
const holding = entry => memoryStorage(JSON.stringify(entry));

let warn;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${date}T23:59:00Z`));
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('keeps one run under its own key, and the next scored run replaces it', () => {
  const storage = memoryStorage();
  expect(readDailyPending(storage)).toBeNull();
  expect(saveDailyPending(pending, storage)).toBe(true);
  expect(storage.setItem).toHaveBeenCalledWith('dicewars_daily_pending_v1', expect.any(String));
  expect(readDailyPending(storage)).toEqual(pending);

  vi.setSystemTime(new Date('2026-09-08T00:05:00Z'));
  const next = { date: '2026-09-08', replay: makeReplay('2026-09-08') };
  saveDailyPending(next, storage);
  expect(readDailyPending(storage)).toEqual(next);
  expect(warn).not.toHaveBeenCalled();
});

it('offers a run through the next UTC day, then removes it quietly', () => {
  const storage = holding(pending);
  vi.setSystemTime(new Date('2026-09-08T23:59:59Z'));
  expect(readDailyPending(storage)).toEqual(pending);
  expect(storage.removeItem).not.toHaveBeenCalled();
  vi.setSystemTime(new Date('2026-09-09T00:00:00Z'));
  expect(readDailyPending(storage)).toBeNull();
  expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith(DAILY_PENDING_KEY);
  expect(warn).not.toHaveBeenCalled();
});

it.each([
  ['broken JSON', '{'],
  ['null', 'null'],
  ['a list', '[]'],
  ['no replay', JSON.stringify({ date })],
  ['another board', JSON.stringify({ date, replay: makeReplay('2026-09-06') })],
  ['no config', JSON.stringify({ date, replay: { actions: [{}] } })],
  ['no moves', JSON.stringify({ date, replay: makeReplay(date, 0) })],
  ['a bad move', JSON.stringify({ date, replay: { ...pending.replay, actions: [null] } })],
])('drops an entry with %s', (_, raw) => {
  const storage = memoryStorage(raw);
  expect(readDailyPending(storage)).toBeNull();
  expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith(DAILY_PENDING_KEY);
  expect(warn).toHaveBeenCalledOnce();
});

it('clears only the board that was posted', () => {
  const storage = holding(pending);
  clearDailyPending('2026-09-06', storage);
  expect(readDailyPending(storage)).toEqual(pending);
  clearDailyPending(date, storage);
  expect(readDailyPending(storage)).toBeNull();
});

it('reports storage failures without throwing', () => {
  const refuse = () => {
    throw new Error('QuotaExceededError');
  };
  const storage = { getItem: refuse, setItem: refuse, removeItem: refuse };
  expect(readDailyPending(storage)).toBeNull();
  expect(saveDailyPending(pending, storage)).toBe(false);
  expect(() => clearDailyPending(date, storage)).not.toThrow();
  expect(warn).toHaveBeenCalledTimes(3);
});
