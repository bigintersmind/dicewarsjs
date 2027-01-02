// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { mockDialogs } from '../helpers/dialog.js';
import { click, dailyRecording, uiHost } from './fixtures.js';
import { DailyStandingsDialog } from '../../src/ui/DailyStandingsDialog.jsx';
import {
  fetchDailyLeaderboard,
  fetchDailyReplay,
  leaderboardError,
} from '../../src/game/dailyLeaderboard.js';
import { readDailyRecord } from '../../src/store/dailyRecords.js';

vi.mock('../../src/game/dailyLeaderboard.js', async original => ({
  ...(await original()),
  FIRST_BOARD: '2026-12-26',
  fetchDailyLeaderboard: vi.fn(),
  fetchDailyReplay: vi.fn(),
}));
vi.mock('../../src/store/dailyRecords.js', () => ({ readDailyRecord: vi.fn() }));
mockDialogs();

// The leaderboard opened on December 26, 2026, so this is its fourth board.
const today = '2026-12-29';
const yesterday = '2026-12-28';
const older = '2026-12-27';
const first = '2026-12-26';
const host = uiHost();
const find = selector => host.querySelector(selector);
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent === text);
const step = label => find(`.standings-day button[aria-label^="${label}"]`);
const atEnd = label => step(label).getAttribute('aria-disabled') === 'true';
const menu = () => find('select[aria-label="Day"]');
const shown = () => menu().selectedOptions[0].textContent;
const status = () => find('[aria-live="polite"][aria-atomic="true"]').textContent;
const countdown = () => [...host.querySelectorAll('p')].find(p => / left$/.test(p.textContent));
const timeLeft = () => countdown()?.textContent;
const rows = () =>
  [...host.querySelectorAll('tbody tr')].map(row => [...row.cells].map(cell => cell.textContent));
const ownRows = () => [...host.querySelectorAll('tr[data-own]')].map(row => row.rowIndex);
const settle = () => act(async () => {});
const board = (date, wins, totals) => ({
  date,
  entries: wins.map(([name, turns, replayId = null], i) => ({
    rank: i + 1,
    name,
    turns,
    replayId,
  })),
  totals: { finished: wins.length, won: wins.length, ...totals },
});

async function mount(props) {
  act(() => render(h(DailyStandingsDialog, { onClose: vi.fn(), ...props }), host));
  await settle();
}

async function go(label) {
  click(step(label));
  await settle();
}

async function wait(seconds) {
  act(() => vi.advanceTimersByTime(seconds * 1000));
  await settle();
}

async function jump(date) {
  menu().value = date;
  act(() => menu().dispatchEvent(new Event('change', { bubbles: true })));
  await settle();
}

/** This browser's posted win, on one board. */
function posted(date, { turns, name = 'ACE', rank }) {
  const record = { official: { won: true, turns, submission: { name, rank } } };
  readDailyRecord.mockImplementation(id => ({ record: id.endsWith(date) ? record : null }));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${today}T12:00:00Z`));
  readDailyRecord.mockReturnValue({ record: null });
  fetchDailyLeaderboard.mockReset();
  fetchDailyReplay.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('lists every win on today’s board, then yesterday’s', async () => {
  const pages = {
    [today]: board(
      today,
      ['ACE', 'BEE', 'CEE', 'DEE'].map((name, i) => [name, i + 7]),
      { finished: 9 }
    ),
    [yesterday]: board(yesterday, [['EVE', 12]], { finished: 140, won: 73 }),
  };
  fetchDailyLeaderboard.mockImplementation(async date => pages[date]);
  act(() => render(h(DailyStandingsDialog, { onClose: vi.fn() }), host));
  expect(status()).toBe('Today, Dec 29: Loading…');
  expect(host.textContent).toContain('Difficulty 5/5');
  await settle();
  expect(status()).toBe('Today, Dec 29: 9 finished · 4 won');
  expect(rows()).toEqual([
    ['1', 'ACE', '7'],
    ['2', 'BEE', '8'],
    ['3', 'CEE', '9'],
    ['4', 'DEE', '10'],
  ]);
  expect(find('caption').textContent).toBe('Wins on Dec 29, fewest turns first');
  expect(shown()).toBe('Today, Dec 29');

  click(step('Previous day'));
  // Never show today's rows under yesterday's name.
  expect(rows()).toEqual([]);
  expect(host.textContent).toContain('Difficulty 4/5');
  await settle();
  expect(shown()).toBe('Yesterday, Dec 28');
  expect(rows()).toEqual([['1', 'EVE', '12']]);
  expect(find('caption').textContent).toBe('Wins on Dec 28, fewest turns first');
  expect(status()).toBe('Yesterday, Dec 28: 140 finished · 73 won · Top 1 shown');
  expect(ownRows()).toEqual([]);

  // A board that has loaded stays up while it refreshes.
  click(step('Next day'));
  expect(rows()).toHaveLength(4);
  await settle();
});

it('steps one board at a time in both directions and stops at the ends', async () => {
  fetchDailyLeaderboard.mockImplementation(async date => board(date, [['ACE', 7]]));
  await mount();
  // Three steps cover the range, so the fourth press has to be harmless.
  async function walk(label) {
    const seen = [];
    step(label).focus();
    for (let i = 0; i < 4; i++) {
      await go(label);
      seen.push(shown());
    }
    // A disabled button would lose keyboard focus.
    expect(document.activeElement).toBe(step(label));
    expect(step(label).disabled).toBe(false);
    expect(atEnd(label)).toBe(true);
    return seen;
  }
  expect(atEnd('Next day')).toBe(true);
  expect(await walk('Previous day')).toEqual([
    'Yesterday, Dec 28',
    'Sun, Dec 27',
    'Sat, Dec 26',
    'Sat, Dec 26',
  ]);
  expect(fetchDailyLeaderboard.mock.calls.flat()).toEqual([today, yesterday, older, first]);
  expect(atEnd('Next day')).toBe(false);
  expect(await walk('Next day')).toEqual([
    'Sun, Dec 27',
    'Yesterday, Dec 28',
    'Today, Dec 29',
    'Today, Dec 29',
  ]);
  expect(atEnd('Previous day')).toBe(false);
});

it.each([
  ['America/Los_Angeles', 'T03:00:00Z'],
  ['Asia/Tokyo', 'T20:00:00Z'],
])('names the UTC days for a player in %s', async (zone, time) => {
  vi.stubEnv('TZ', zone);
  vi.setSystemTime(new Date(`${today}${time}`));
  fetchDailyLeaderboard.mockImplementation(async date => board(date, []));
  await mount();
  expect([...menu().options].map(option => option.textContent)).toEqual([
    'Today, Dec 29',
    'Yesterday, Dec 28',
    'Sun, Dec 27',
    'Sat, Dec 26',
  ]);
});

it('shows on each arrow the day it leads to, and nothing at the ends', async () => {
  fetchDailyLeaderboard.mockImplementation(async date => board(date, []));
  await mount();
  const arrows = () =>
    ['Previous day', 'Next day'].map(label => {
      const { textContent, title } = step(label);
      // Voice control needs the visible date in the name.
      expect(step(label).getAttribute('aria-label')).toBe(title);
      return [textContent, title];
    });
  expect(arrows()).toEqual([
    ['Dec 28', 'Previous day, Dec 28'],
    ['', 'Next day'],
  ]);
  await go('Previous day');
  expect(arrows()).toEqual([
    ['Dec 27', 'Previous day, Dec 27'],
    ['Dec 29', 'Next day, Dec 29'],
  ]);
  await jump(first);
  expect(arrows()).toEqual([
    ['', 'Previous day'],
    ['Dec 27', 'Next day, Dec 27'],
  ]);
});

it('keeps late answers for other days off the board', async () => {
  const answer = {};
  fetchDailyLeaderboard.mockImplementation(
    date =>
      new Promise(resolve => {
        answer[date] = resolve;
      })
  );
  await mount();
  await go('Previous day');
  await go('Previous day');
  for (const [date, name] of [
    [older, 'CEE'],
    [yesterday, 'BEE'],
    [today, 'ACE'],
  ])
    await act(async () => answer[date](board(date, [[name, 7]])));
  expect(rows()).toEqual([['1', 'CEE', '7']]);
});

it('jumps to any board from the menu', async () => {
  fetchDailyLeaderboard.mockImplementation(async date => board(date, [['ACE', 7]]));
  await mount();
  expect([...menu().options].map(option => option.value)).toEqual([today, yesterday, older, first]);
  await jump(first);
  expect(fetchDailyLeaderboard).toHaveBeenLastCalledWith(first);
  // Two boards can have the same totals, so the announcement has to name the day.
  expect(status()).toBe('Sat, Dec 26: 1 finished · 1 won');
  await jump(today);
  expect(status()).toBe('Today, Dec 29: 1 finished · 1 won');
});

it('names the weekday for a year, then the year', async () => {
  vi.setSystemTime(new Date('2027-12-30T12:00:00Z'));
  fetchDailyLeaderboard.mockImplementation(async date => board(date, []));
  await mount();
  const labels = [...menu().options].map(option => option.textContent);
  expect(labels.slice(0, 3)).toEqual(['Today, Dec 30', 'Yesterday, Dec 29', 'Tue, Dec 28']);
  expect(labels.slice(364, 367)).toEqual(['Thu, Dec 31', 'Dec 30, 2026', 'Dec 29, 2026']);
  expect(new Set(labels).size).toBe(labels.length);
});

it('still offers today when the clock is set before the first board', async () => {
  vi.setSystemTime(new Date('2026-09-07T12:00:00Z'));
  fetchDailyLeaderboard.mockImplementation(async date => board(date, []));
  await mount();
  expect(shown()).toBe('Today, Sep 7');
  expect(atEnd('Previous day') && atEnd('Next day')).toBe(true);
});

it.each([2, 3])('marks this browser’s win posted at #%i, not a namesake’s', async rank => {
  posted(today, { turns: 9, rank });
  fetchDailyLeaderboard.mockResolvedValue(
    // One namesake was faster, one tied earlier and one tied later. If we posted at #2, a
    // newer win has since moved us to #3.
    board(today, [
      ['ACE', 8],
      ['BEE', 8],
      ['ACE', 9],
      ['ACE', 9],
    ])
  );
  await mount();
  expect(ownRows()).toEqual([3]);
  expect(rows()[2]).toEqual(['3', 'ACE You', '9']);
});

it('marks the nearest matching win above the posted rank after a row is removed', async () => {
  posted(today, { turns: 9, rank: 3 });
  fetchDailyLeaderboard.mockResolvedValue(
    board(today, [
      ['ACE', 9],
      ['ACE', 9],
    ])
  );
  await mount();
  expect(ownRows()).toEqual([2]);
  expect(rows()[1]).toEqual(['2', 'ACE You', '9']);
  expect(host.textContent).not.toContain('when you posted');
});

it('still prefers a match below the posted rank to a namesake above it', async () => {
  posted(today, { turns: 9, rank: 2 });
  fetchDailyLeaderboard.mockResolvedValue(
    board(today, [
      ['ACE', 9],
      ['BEE', 9],
      ['ACE', 9],
    ])
  );
  await mount();
  expect(ownRows()).toEqual([3]);
});

it('gives the rank when posted if the win is past the end of the list', async () => {
  posted(yesterday, { turns: 41, rank: 61 });
  fetchDailyLeaderboard.mockImplementation(async date =>
    board(date, [['BEE', 9]], { finished: 99, won: 70 })
  );
  await mount({ initialDate: yesterday });
  expect(ownRows()).toEqual([]);
  expect(host.textContent).toContain('You were #61 when you posted.');
  await go('Next day');
  expect(host.textContent).not.toContain('when you posted');
});

it('says when a board is empty, and shows no table', async () => {
  fetchDailyLeaderboard.mockImplementation(async date => board(date, []));
  await mount();
  expect(status()).toBe('Today, Dec 29: No results yet.');
  expect(find('table')).toBeNull();
  expect(host.textContent).not.toContain('Watch');
  await go('Previous day');
  expect(status()).toBe('Yesterday, Dec 28: No results.');
});

it('says how long today’s board has left, but never announces it', async () => {
  fetchDailyLeaderboard.mockImplementation(async date => board(date, []));
  await mount();
  expect(timeLeft()).toBe('12 hr 0 min left');
  // A live region would speak again every minute.
  expect(countdown().closest('[aria-live]')).toBeNull();
  await go('Previous day');
  expect(timeLeft()).toBeUndefined();
  await go('Next day');
  expect(timeLeft()).toBe('12 hr 0 min left');
});

it('explains a failure and can retry it', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const failure = leaderboardError('network');
  fetchDailyLeaderboard.mockRejectedValueOnce(failure);
  await mount();
  expect(status()).toBe(`Today, Dec 29: ${failure.message}`);
  // Above Retry, it could pass for the time until the next try.
  expect(timeLeft()).toBeUndefined();
  expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), failure);
  fetchDailyLeaderboard.mockResolvedValue(board(today, [['ACE', 7]]));
  button('Retry').focus();
  click(button('Retry'));
  await settle();
  expect(status()).toBe('Today, Dec 29: 1 finished · 1 won');
  expect(button('Retry')).toBeUndefined();
  expect(document.activeElement).toBe(menu());
  expect(timeLeft()).toBe('12 hr 0 min left');
  expect(rows()).toHaveLength(1);
});

it('keeps focus on the day menu while retrying and after another failure', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const failure = leaderboardError('network');
  fetchDailyLeaderboard.mockRejectedValueOnce(failure);
  await mount();
  let fail;
  fetchDailyLeaderboard.mockReturnValueOnce(
    new Promise((resolve, reject) => {
      fail = reject;
    })
  );
  button('Retry').focus();
  click(button('Retry'));
  await settle();
  expect(button('Retry')).toBeUndefined();
  expect(document.activeElement).toBe(menu());
  fail(failure);
  await settle();
  expect(button('Retry')).toBeDefined();
  expect(document.activeElement).toBe(menu());
});

it('opens on the board it was given, or on today’s if there is no such board', async () => {
  fetchDailyLeaderboard.mockImplementation(async date => board(date, []));
  await mount({ initialDate: older });
  expect(fetchDailyLeaderboard).toHaveBeenCalledExactlyOnceWith(older);
  act(() => render(null, host));
  await mount({ initialDate: '2026-12-25' });
  expect(fetchDailyLeaderboard).toHaveBeenLastCalledWith(today);
});

it.each([
  ['the result card', { initialDate: today }],
  ['the home screen', {}],
])('keeps the board opened from %s when midnight passes', async (_, props) => {
  fetchDailyLeaderboard.mockImplementation(async date => board(date, [['ACE', 7]]));
  vi.setSystemTime(new Date(`${today}T23:58:40Z`));
  await mount(props);
  expect(timeLeft()).toBe('2 min left');
  await wait(25);
  expect(shown()).toBe('Today, Dec 29');
  expect(timeLeft()).toBe('1 min left');
  expect(fetchDailyLeaderboard).toHaveBeenCalledOnce();
  await wait(60);
  expect(shown()).toBe('Yesterday, Dec 29');
  expect(timeLeft()).toBeUndefined();
  expect(atEnd('Next day')).toBe(false);
  expect(fetchDailyLeaderboard.mock.calls.flat()).toEqual([today, today]);
});

describe('watching the top games', () => {
  const wins = [
    ['ACE', 7, 31],
    ['BEE', 8, 12],
    ['CEE', 9, 24],
    ['DEE', 10, 25],
  ];
  const watchButtons = () =>
    [...host.querySelectorAll('tbody button')].map(b => b.getAttribute('aria-label'));
  const watchButton = name =>
    [...host.querySelectorAll('tbody button')].find(b =>
      b.getAttribute('aria-label').endsWith(name)
    );
  const topThree = ['Watch #1, ACE', 'Watch #2, BEE', 'Watch #3, CEE'];
  const hint = 'Watch the top three when time runs out.';
  let onWatch;

  beforeEach(() => {
    onWatch = vi.fn();
    // The server sends today's wins without their replayId.
    const todaysWins = wins.map(([name, turns]) => [name, turns]);
    fetchDailyLeaderboard.mockImplementation(async date =>
      board(date, date === today ? todaysWins : wins)
    );
    fetchDailyReplay.mockImplementation(async (date, entry) => dailyRecording(date, entry));
  });

  it('plays the top three of every past day, and says when today’s can be watched', async () => {
    await mount({ onWatch });
    expect(watchButtons()).toEqual([]);
    expect(find('thead').textContent).toBe('RankNameTurns');
    expect(host.textContent).toContain(hint);

    for (const label of ['Yesterday, Dec 28', 'Sun, Dec 27', 'Sat, Dec 26']) {
      await go('Previous day');
      expect(shown()).toBe(label);
      expect(watchButtons()).toEqual(topThree);
      expect(find('thead').textContent).toBe('RankNameTurnsReplay');
      expect(host.textContent).not.toContain(hint);
    }

    click(watchButton('BEE'));
    expect(status()).toBe('Sat, Dec 26: Loading the game…');
    await settle();
    const [, bee] = board(first, wins).entries;
    expect(fetchDailyReplay).toHaveBeenCalledExactlyOnceWith(first, bee);
    expect(onWatch).toHaveBeenCalledOnce();
    expect(onWatch.mock.calls[0][0]).toMatchObject({
      actions: [{ type: 'END_TURN' }],
      metadata: { bots: ['BEE', 'Balanced AI', 'Balanced AI', 'Balanced AI'], turnCount: 8 },
    });
    expect(status()).toBe('Sat, Dec 26: 4 finished · 4 won');
  });

  it('offers today’s top three to a player who waits for the day to end', async () => {
    // The server goes by its own clock, which is two seconds behind here.
    fetchDailyLeaderboard.mockImplementation(async date => {
      const over = date < new Date(Date.now() - 2000).toISOString().slice(0, 10);
      return board(date, over ? wins : wins.map(([name, turns]) => [name, turns]));
    });
    vi.setSystemTime(new Date(`${today}T23:59:30Z`));
    await mount({ onWatch });
    expect(timeLeft()).toBe('1 min left');
    expect(host.textContent).toContain(hint);
    expect(watchButtons()).toEqual([]);
    // One second into the new day, asking would still be too early.
    await wait(31);
    expect(watchButtons()).toEqual([]);
    await wait(5);
    expect(shown()).toBe('Yesterday, Dec 29');
    expect(watchButtons()).toEqual(topThree);
    expect(host.textContent).not.toContain(hint);
  });

  it('offers only the wins that have a recording', async () => {
    fetchDailyLeaderboard.mockResolvedValue(board(yesterday, [['ACE', 7], ...wins.slice(1)]));
    await mount({ onWatch, initialDate: yesterday });
    expect(watchButtons()).toEqual(topThree.slice(1));
  });

  it.each([
    ['a refusal', leaderboardError('replay_not_found'), 'That game is not available.'],
    ['a recording that can’t be played', { version: 9 }, 'That game can’t be played back.'],
  ])('explains %s and lets the player try another game', async (_, answer, message) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    if (answer instanceof Error) fetchDailyReplay.mockRejectedValueOnce(answer);
    else fetchDailyReplay.mockResolvedValueOnce(answer);
    await mount({ onWatch, initialDate: yesterday });
    click(watchButton('ACE'));
    await settle();
    expect(status()).toBe(`Yesterday, Dec 28: ${message}`);
    expect(warn).toHaveBeenCalledOnce();
    expect(onWatch).not.toHaveBeenCalled();
    click(watchButton('BEE'));
    await settle();
    expect(onWatch).toHaveBeenCalledOnce();
  });

  it('opens only the game asked for last', async () => {
    const answers = [];
    fetchDailyReplay.mockImplementation(
      (date, entry) =>
        new Promise(resolve => {
          answers.push(() => resolve(dailyRecording(date, entry)));
        })
    );
    const answer = i => act(async () => answers[i]());
    await mount({ onWatch, initialDate: yesterday });
    click(watchButton('ACE'));
    click(watchButton('BEE'));
    await answer(0);
    expect(onWatch).not.toHaveBeenCalled();
    expect(status()).toBe('Yesterday, Dec 28: Loading the game…');
    await answer(1);
    expect(onWatch).toHaveBeenCalledOnce();
    expect(onWatch.mock.calls[0][0].metadata.bots[0]).toBe('BEE');

    // Another day or a closed dialog means the player has moved on.
    click(watchButton('CEE'));
    await go('Next day');
    expect(status()).toBe('Today, Dec 29: 4 finished · 4 won');
    await answer(2);
    await jump(yesterday);
    click(watchButton('CEE'));
    await jump(older);
    expect(status()).toBe('Sun, Dec 27: 4 finished · 4 won');
    await answer(3);
    click(watchButton('CEE'));
    act(() => render(null, host));
    await answer(4);
    expect(onWatch).toHaveBeenCalledOnce();
  });

  it('shows an older table’s game loading even after its board failed to refresh', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await mount({ onWatch, initialDate: yesterday });
    await go('Next day');
    const failure = leaderboardError('network');
    fetchDailyLeaderboard.mockRejectedValueOnce(failure);
    await go('Previous day');
    expect(status()).toBe(`Yesterday, Dec 28: ${failure.message}`);
    fetchDailyReplay.mockRejectedValueOnce(leaderboardError('server_error'));
    click(watchButton('ACE'));
    expect(status()).toBe('Yesterday, Dec 28: Loading the game…');
    await settle();
    expect(status()).toBe(`Yesterday, Dec 28: ${leaderboardError('server_error').message}`);
    click(button('Retry'));
    await settle();
    expect(status()).toBe('Yesterday, Dec 28: 4 finished · 4 won');
  });
});
