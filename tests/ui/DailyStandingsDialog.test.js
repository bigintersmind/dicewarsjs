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
  fetchDailyLeaderboard: vi.fn(),
  fetchDailyReplay: vi.fn(),
}));
vi.mock('../../src/store/dailyRecords.js', () => ({ readDailyRecord: vi.fn() }));
mockDialogs();

const today = '2026-09-07';
const yesterday = '2026-09-06';
const host = uiHost();
const find = selector => host.querySelector(selector);
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent === text);
const status = () => find('[aria-live="polite"]').textContent;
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

/** This browser's posted win, on one board. */
function posted(date, { turns, name = 'ACE', rank }) {
  const record = { official: { won: true, turns, submission: { name, rank } } };
  readDailyRecord.mockImplementation(id => ({ record: id.endsWith(date) ? record : null }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${today}T12:00:00Z`));
  readDailyRecord.mockReturnValue({ record: null });
  fetchDailyLeaderboard.mockReset();
  fetchDailyReplay.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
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
  expect(status()).toBe('Loading…');
  await settle();
  expect(status()).toBe('9 finished · 4 won');
  expect(rows()).toEqual([
    ['1', 'ACE', '7'],
    ['2', 'BEE', '8'],
    ['3', 'CEE', '9'],
    ['4', 'DEE', '10'],
  ]);
  expect(find('caption').textContent).toBe('Wins on Sep 7, fewest turns first');
  expect(button('Today Sep 7').getAttribute('aria-pressed')).toBe('true');

  click(button('Yesterday Sep 6'));
  // Never show today's rows under yesterday's name.
  expect(rows()).toEqual([]);
  await settle();
  expect(button('Yesterday Sep 6').getAttribute('aria-pressed')).toBe('true');
  expect(button('Today Sep 7').getAttribute('aria-pressed')).toBe('false');
  expect(rows()).toEqual([['1', 'EVE', '12']]);
  expect(status()).toBe('140 finished · 73 won · Top 1 shown');
  expect(ownRows()).toEqual([]);
});

it('marks this browser’s win, not a namesake’s', async () => {
  posted(today, { turns: 9, rank: 2 });
  fetchDailyLeaderboard.mockResolvedValue(
    // One namesake was faster, one tied earlier and one tied later. A new win moved us to #3.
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

it('gives the rank when posted if the win is past the end of the list', async () => {
  posted(yesterday, { turns: 41, rank: 61 });
  fetchDailyLeaderboard.mockImplementation(async date =>
    board(date, [['BEE', 9]], { finished: 99, won: 70 })
  );
  await mount({ initialDate: yesterday });
  expect(ownRows()).toEqual([]);
  expect(host.textContent).toContain('You were #61 when you posted.');
  click(button('Today Sep 7'));
  await settle();
  expect(host.textContent).not.toContain('when you posted');
});

it('says when a board is empty, and shows no table', async () => {
  fetchDailyLeaderboard.mockImplementation(async date => board(date, []));
  await mount();
  expect(status()).toBe('No results yet.');
  expect(find('table')).toBeNull();
  expect(host.textContent).not.toContain('Watch');
  click(button('Yesterday Sep 6'));
  await settle();
  expect(status()).toBe('No results.');
});

it('explains a failure and can retry it', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const failure = leaderboardError('network');
  fetchDailyLeaderboard.mockRejectedValueOnce(failure);
  await mount();
  expect(status()).toBe(failure.message);
  expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), failure);
  fetchDailyLeaderboard.mockResolvedValue(board(today, [['ACE', 7]]));
  click(button('Retry'));
  await settle();
  expect(status()).toBe('1 finished · 1 won');
  expect(button('Retry')).toBeUndefined();
  expect(rows()).toHaveLength(1);
});

it('opens on the board it was given, or on today’s once that board has closed', async () => {
  fetchDailyLeaderboard.mockImplementation(async date => board(date, []));
  await mount({ initialDate: yesterday });
  expect(fetchDailyLeaderboard).toHaveBeenCalledExactlyOnceWith(yesterday);
  act(() => render(null, host));
  await mount({ initialDate: '2026-09-04' });
  expect(fetchDailyLeaderboard).toHaveBeenLastCalledWith(today);
});

it('keeps the chosen board when midnight passes', async () => {
  fetchDailyLeaderboard.mockImplementation(async date => board(date, [['ACE', 7]]));
  await mount({ initialDate: today });
  vi.setSystemTime(new Date('2026-09-08T00:00:20Z'));
  await mount({ initialDate: today });
  expect(button('Yesterday Sep 7').getAttribute('aria-pressed')).toBe('true');
  expect(fetchDailyLeaderboard).toHaveBeenCalledOnce();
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
  const hint = 'Watch today’s top three from 00:00 UTC.';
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

  it('plays yesterday’s top three, and says when today’s can be watched', async () => {
    await mount({ onWatch });
    expect(watchButtons()).toEqual([]);
    expect(find('thead').textContent).toBe('RankNameTurns');
    expect(host.textContent).toContain(hint);

    click(button('Yesterday Sep 6'));
    await settle();
    expect(watchButtons()).toEqual(topThree);
    expect(find('thead').textContent).toBe('RankNameTurnsReplay');
    expect(host.textContent).not.toContain(hint);

    click(watchButton('BEE'));
    expect(status()).toBe('Loading the game…');
    await settle();
    const [, bee] = board(yesterday, wins).entries;
    expect(fetchDailyReplay).toHaveBeenCalledExactlyOnceWith(yesterday, bee);
    expect(onWatch).toHaveBeenCalledOnce();
    expect(onWatch.mock.calls[0][0]).toMatchObject({
      actions: [{ type: 'END_TURN' }],
      metadata: { bots: ['BEE', 'Balanced AI', 'Balanced AI', 'Balanced AI'], turnCount: 8 },
    });
    expect(status()).toBe('4 finished · 4 won');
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
    expect(status()).toBe(message);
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
    expect(status()).toBe('Loading the game…');
    await answer(1);
    expect(onWatch).toHaveBeenCalledOnce();
    expect(onWatch.mock.calls[0][0].metadata.bots[0]).toBe('BEE');

    // Another day or a closed dialog means the player has moved on.
    click(watchButton('CEE'));
    click(button('Today Sep 7'));
    await settle();
    expect(status()).toBe('4 finished · 4 won');
    await answer(2);
    click(button('Yesterday Sep 6'));
    click(watchButton('CEE'));
    act(() => render(null, host));
    await answer(3);
    expect(onWatch).toHaveBeenCalledOnce();
  });

  it('shows an older table’s game loading even after its board failed to refresh', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await mount({ onWatch, initialDate: yesterday });
    click(button('Today Sep 7'));
    await settle();
    const failure = leaderboardError('network');
    fetchDailyLeaderboard.mockRejectedValueOnce(failure);
    click(button('Yesterday Sep 6'));
    await settle();
    expect(status()).toBe(failure.message);
    fetchDailyReplay.mockRejectedValueOnce(leaderboardError('server_error'));
    click(watchButton('ACE'));
    expect(status()).toBe('Loading the game…');
    await settle();
    expect(status()).toBe(leaderboardError('server_error').message);
    click(button('Retry'));
    await settle();
    expect(status()).toBe('4 finished · 4 won');
  });
});
