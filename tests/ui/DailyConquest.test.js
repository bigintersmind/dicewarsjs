// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { mockDialogs } from '../helpers/dialog.js';
import { App } from '../../src/ui/App.jsx';
import { click, dailyRecording, press, uiHost } from './fixtures.js';
import { DailyChallengeCard } from '../../src/ui/DailyChallengeCard.jsx';
import { GameHUD } from '../../src/ui/GameHUD.jsx';
import { MatchReport } from '../../src/ui/MatchReport.jsx';
import { MapPreview } from '../../src/ui/MapPreview.jsx';
import { createGameStore } from '../../src/store/GameStore.js';
import { createDailyChallenge } from '../../src/game/dailyChallenge.js';
import { DAILY_STORAGE_KEY, readDailyRecord } from '../../src/store/dailyRecords.js';
import { DAILY_PENDING_KEY, saveDailyPending } from '../../src/store/dailyPending.js';
import {
  fetchDailyLeaderboard,
  fetchDailyReplay,
  isLeaderboardEnabled,
  leaderboardError,
} from '../../src/game/dailyLeaderboard.js';
import { createGameController } from '../../src/controller/GameController.js';
import { createMatchJournal, finishMatchJournal } from '../../src/game/matchJournal.js';
import { createGame } from '../../src/engine/index.js';

vi.mock('../../src/store/dailyRecords.js', () => ({
  DAILY_STORAGE_KEY: 'dicewars_daily_v1',
  readDailyRecord: vi.fn(),
}));

vi.mock('../../src/game/dailyLeaderboard.js', async original => ({
  ...(await original()),
  FIRST_BOARD: '2026-12-26',
  isLeaderboardEnabled: vi.fn(() => false),
  fetchDailyLeaderboard: vi.fn(),
  fetchDailyReplay: vi.fn(),
}));

mockDialogs();

const today = '2026-09-07';
const tomorrow = '2026-09-08';
const noRecord = { record: null, available: true, streak: 0 };
const record = (official, streak = 1) => ({
  record: { official: { attacks: 20, captures: 15, submission: null, ...official }, practice: 0 },
  available: true,
  streak,
});

const host = uiHost();
const find = selector => host.querySelector(selector);
const mount = (component, props) => act(() => render(h(component, props), host));
const tile = () => find('button[aria-labelledby="dw-daily-title"]');
const subtitle = () => find('#dw-daily-subtitle').textContent;
const dialog = () => find('dialog[open][aria-label="Daily Conquest"]');
const play = () => dialog().querySelector('.home-primary');
// The page follows the clock a few seconds late.
const tick = () => act(() => vi.advanceTimersByTime(65000));

function openDaily() {
  const onStart = vi.fn();
  mount(DailyChallengeCard, { onStart });
  click(tile());
  return onStart;
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-07T23:59:00Z'));
  readDailyRecord.mockReturnValue(noRecord);
  isLeaderboardEnabled.mockReturnValue(false);
  fetchDailyLeaderboard.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('daily setup', () => {
  it('explains the scored attempt and waits for Play daily before starting the fixed board', () => {
    const controller = { startDailyGame: vi.fn(), startNewGame: vi.fn() };
    mount(App, { store: createGameStore(), controller });
    const heading = find('#dw-daily-title');
    expect(heading.tagName).toBe('H2');
    expect(heading.textContent).toBe('Daily Conquest');
    expect(tile().closest('section').getAttribute('aria-labelledby')).toBe(heading.id);
    expect(tile().getAttribute('aria-haspopup')).toBe('dialog');
    const description = document.getElementById(tile().getAttribute('aria-describedby'));
    expect(description.textContent).toBe('One map for everyone');
    expect(dialog()).toBeNull();
    click(tile());
    expect(controller.startDailyGame).not.toHaveBeenCalled();
    expect(find('time').getAttribute('datetime')).toBe(today);
    for (const detail of [
      'New board in 1 min',
      '3 Balanced bots · Small · Fair dice',
      'same board and dice',
      'Win in as few turns as you can',
      'Only your first finish counts.',
      'Then you can practice.',
    ])
      expect(dialog().textContent).toContain(detail);
    expect(play().textContent).toBe('Play daily');
    click(play());
    expect(controller.startDailyGame).toHaveBeenCalledExactlyOnceWith(today);
    expect(controller.startNewGame).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(fetchDailyLeaderboard).not.toHaveBeenCalled();
  });

  it('updates the rating, evidence and start date together when the UTC board changes', () => {
    vi.setSystemTime(new Date('2026-12-31T23:59:00Z'));
    const start = openDaily();
    const rating = () => dialog().querySelector('.daily-rating');
    expect(subtitle()).toBe('Difficulty 2/5');
    expect(rating().textContent).toBe(subtitle());
    expect(dialog().textContent).toContain('Bots in your seat won 34 of 64 games.');
    expect(dialog().textContent).not.toContain('You go first');
    tick();
    expect(dialog().textContent).toContain('Bots in your seat won 33 of 64 games.');
    expect(dialog().textContent).toContain('You go first');
    vi.setSystemTime(new Date('2027-01-02T12:00:00Z'));
    act(() => window.dispatchEvent(new Event('focus')));
    expect(subtitle()).toBe('Difficulty 1/5');
    expect(rating().textContent).toBe(subtitle());
    expect(rating().querySelectorAll('[data-filled]')).toHaveLength(1);
    expect(rating().querySelector('[aria-hidden="true"]').children).toHaveLength(5);
    expect(dialog().textContent).toContain('Bots in your seat won 43 of 64 games.');
    click(play());
    expect(start).toHaveBeenCalledExactlyOnceWith('2027-01-02');
    expect(fetchDailyLeaderboard).not.toHaveBeenCalled();
  });

  it('keeps the rating on practice and describes the same board on the preview Play button', () => {
    vi.setSystemTime(new Date('2026-12-30T12:00:00Z'));
    readDailyRecord.mockReturnValue(record({ won: false, turns: 2 }));
    openDaily();
    expect(subtitle()).toBe('Eliminated · Practice');
    expect(dialog().textContent).toContain('Difficulty 5/5');
    expect(dialog().textContent).toContain('Bots in your seat won 4 of 64 games.');
    expect(play().textContent).toBe('Practice');
    const dailyChallenge = { ...createDailyChallenge(), practice: true };
    mount(MapPreview, { store: createGameStore({ dailyChallenge }) });
    const setup = document.getElementById(document.activeElement.getAttribute('aria-describedby'));
    expect(setup.textContent).toContain('Dec 30 · 4 players · small map · Difficulty 5/5');
    expect(setup.textContent).toContain('Practice run · not scored');
    expect(setup.textContent).not.toContain('hard');
  });

  it('keeps an active streak before playing and allows both ways to dismiss', () => {
    readDailyRecord.mockReturnValue({ ...noRecord, streak: 4 });
    const start = openDaily();
    expect(dialog().textContent).toContain('Streak: 4 days');
    click(find('[aria-label="Close Daily Conquest"]'));
    expect(dialog()).toBeNull();
    click(tile());
    act(() => dialog().dispatchEvent(new Event('cancel', { cancelable: true })));
    expect(dialog()).toBeNull();
    expect(start).not.toHaveBeenCalled();
  });

  it.each([
    [
      { won: true, turns: 9, submission: { name: 'ACE', rank: 4 } },
      'Won in 9 turns',
      'won in 9 turns',
    ],
    [{ won: false, drew: true, turns: 60 }, 'Draw', 'a draw after 60 turns'],
    [{ won: false, turns: 15 }, 'Eliminated', 'eliminated after 15 turns'],
  ])('offers only practice after %j', (official, label, summary) => {
    readDailyRecord.mockReturnValue(record(official, official.won ? 3 : 1));
    const start = openDaily();
    expect(subtitle()).toBe(`${label} · Practice`);
    expect(dialog().textContent).toContain(`Today: ${summary}`);
    expect(dialog().textContent).toContain('Practice runs don’t count.');
    if (official.won) {
      expect(dialog().textContent).toContain('Streak: 3 days');
      expect(dialog().textContent).toContain('Posted as ACE · #4');
    } else expect(dialog().textContent).not.toContain('Streak:');
    expect(play().textContent).toBe('Practice');
    click(play());
    expect(start).toHaveBeenCalledExactlyOnceWith(today);
  });

  it('warns when storage is unavailable and still starts the game', () => {
    readDailyRecord.mockReturnValue({ ...noRecord, available: false });
    const start = openDaily();
    expect(dialog().textContent).toContain('Personal results can’t be saved in this browser.');
    click(play());
    expect(start).toHaveBeenCalledWith(today);
  });
});

describe('daily standings', () => {
  const page = {
    date: today,
    entries: ['ACE', 'BEE', 'CEE', 'DEE'].map((name, i) => ({ rank: i + 1, name, turns: i + 7 })),
    totals: { finished: 12, won: 5 },
  };
  const empty = { date: today, entries: [], totals: { finished: 0, won: 0 } };
  const board = () => find('.dw-daily-board').textContent;
  const flush = () =>
    act(async () => {
      await Promise.resolve();
    });
  beforeEach(() => {
    isLeaderboardEnabled.mockReturnValue(true);
  });

  it('names the top three and shows the day’s totals', async () => {
    fetchDailyLeaderboard.mockResolvedValue(page);
    openDaily();
    await flush();
    expect(fetchDailyLeaderboard).toHaveBeenCalledWith(today);
    expect(find('ol').getAttribute('aria-label')).toBe('Today’s top three');
    expect(find('ol').children).toHaveLength(3);
    expect(board()).toContain('ACE');
    expect(board()).toContain('7 turns');
    expect(board()).not.toContain('DEE');
    expect(board()).toContain('12 finished today · 5 won');
  });

  it('shows totals before the first win', async () => {
    fetchDailyLeaderboard.mockResolvedValue({ ...empty, totals: { finished: 4, won: 0 } });
    openDaily();
    await flush();
    expect(board()).toContain('4 finished today · 0 won');
    expect(find('ol')).toBeNull();
  });

  it.each(['network', 'disabled'])(
    'keeps the slot clear on %s errors and warns at most once',
    async code => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const failure = Object.assign(new Error('offline'), { code });
      fetchDailyLeaderboard.mockRejectedValue(failure);
      openDaily();
      await flush();
      expect(board()).toBe('');
      expect(play().textContent).toBe('Play daily');
      tick();
      await flush();
      expect(fetchDailyLeaderboard).toHaveBeenCalledTimes(2);
      if (code === 'disabled') expect(warn).not.toHaveBeenCalled();
      else
        expect(warn).toHaveBeenCalledExactlyOnceWith(
          '[Daily Conquest] leaderboard unavailable:',
          failure
        );
    }
  );

  const standings = () => find('dialog[aria-label="Daily standings"]');
  const button = name =>
    [...host.querySelectorAll('button')].find(
      b => (b.getAttribute('aria-label') ?? b.textContent) === name
    );

  it('opens the full standings above the daily dialog and closes back to it', async () => {
    fetchDailyLeaderboard.mockResolvedValue(page);
    mount(App, { store: createGameStore(), controller: { startDailyGame: vi.fn() } });
    click(tile());
    await flush();
    click(button('Full standings'));
    await flush();
    expect(standings().open).toBe(true);
    expect(standings().textContent).toContain('DEE');
    click(button('Close Daily standings'));
    expect(standings()).toBeNull();
    expect(dialog()).toBeTruthy();
  });

  it.each([
    ['title', 'Daily standings', 'Preview map'],
    ['gameOver', 'Standings', 'Home'],
  ])(
    'comes back from a watched game to the same row, then to the %s screen',
    async (screen, link, primary) => {
      vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
      const own = { version: 2, actions: [], metadata: {} };
      const challenge = createDailyChallenge();
      const { seed, playerCount } = challenge;
      const store = createGameStore({
        screen,
        gameState: screen === 'gameOver' ? createGame({ seed, playerCount }) : null,
        dailyChallenge: screen === 'gameOver' ? challenge : null,
        currentReplay: screen === 'gameOver' ? own : null,
      });
      const controller = createGameController(store, { drawMap: vi.fn(), update: vi.fn() });
      fetchDailyLeaderboard.mockImplementation(async date => ({
        ...page,
        date,
        entries: page.entries.map(entry => ({ ...entry, replayId: entry.rank })),
      }));
      fetchDailyReplay.mockImplementation(async (date, entry) => dailyRecording(date, entry));
      mount(App, { store, controller });
      click(button(link));
      click(button('Previous day, Dec 27'));
      click(button('Previous day, Dec 26'));
      await flush();
      const sheet = standings();
      const watch = button('Watch #2, BEE');

      for (const way of ['Back', 'Escape']) {
        click(watch);
        await flush();
        expect(store.getState().screen).toBe('replay');
        expect(find('.replay-summary').textContent).toContain('8 turns · 4 players');
        expect(sheet.open).toBe(false);
        expect(find('.dw-replay').contains(document.activeElement)).toBe(true);
        if (way === 'Back') click(button('Back'));
        // Unclaimed, the same press would go on to close the dialog that has just come back.
        else expect(press('Escape').defaultPrevented).toBe(true);
        expect(store.getState().screen).toBe(screen);
        expect(standings()).toBe(sheet);
        expect(sheet.open).toBe(true);
        expect(sheet.querySelector('select').value).toBe('2026-12-26');
        expect(button('Watch #2, BEE')).toBe(watch);
        expect(document.activeElement).toBe(watch);
      }

      click(button('Close Daily standings'));
      expect(standings()).toBeNull();
      expect(document.activeElement).toBe(button(primary));
      expect(store.getState().currentReplay).toBe(screen === 'gameOver' ? own : null);
    }
  );

  it('opens the standings straight from the home footer', async () => {
    fetchDailyLeaderboard.mockResolvedValue(page);
    mount(App, { store: createGameStore(), controller: { startDailyGame: vi.fn() } });
    await flush();
    const link = find('footer button');
    expect(link.textContent).toBe('Daily standings');
    expect(link.getAttribute('aria-haspopup')).toBe('dialog');
    click(link);
    await flush();
    expect(standings().open).toBe(true);
    expect(standings().textContent).toContain('DEE');
    expect(dialog()).toBeNull();
    click(find('[aria-label="Close Daily standings"]'));
    expect(find('dialog')).toBeNull();
  });

  it('ignores late responses from yesterday after midnight', async () => {
    let finishYesterday;
    const yesterday = new Promise(resolve => {
      finishYesterday = resolve;
    });
    fetchDailyLeaderboard
      .mockReturnValueOnce(yesterday)
      .mockResolvedValueOnce({ ...empty, date: tomorrow });
    openDaily();
    expect(board()).toBe('');
    tick();
    await flush();
    expect(fetchDailyLeaderboard).toHaveBeenLastCalledWith(tomorrow);
    expect(board()).toBe('Nobody has finished today yet.');
    finishYesterday(page);
    await flush();
    expect(board()).toBe('Nobody has finished today yet.');
  });
});

describe('posting a run later', () => {
  const yesterday = '2026-09-06';
  const runOn = date => ({
    date,
    replay: {
      version: 2,
      config: { seed: createDailyChallenge(date).seed },
      actions: [{ type: 'END_TURN' }],
    },
  });
  const form = () => find('.daily-post');
  const field = () => find('#dw-daily-name');
  const postButton = () => form().querySelector('button');
  const live = () => find('#dw-daily-status');
  const write = key => act(() => window.dispatchEvent(new StorageEvent('storage', { key })));
  const settle = () => act(async () => {});
  function open(onPost = vi.fn()) {
    mount(DailyChallengeCard, { onStart: vi.fn(), onPost });
    click(tile());
    return onPost;
  }

  beforeEach(() => {
    isLeaderboardEnabled.mockReturnValue(true);
    fetchDailyLeaderboard.mockResolvedValue({
      date: today,
      entries: [],
      totals: { finished: 1, won: 1 },
    });
  });

  it('leaves the dialog alone without a pending run or a leaderboard', async () => {
    open();
    await settle();
    expect(form()).toBeNull();
    const plain = dialog().innerHTML;
    act(() => render(null, host));
    saveDailyPending(runOn('2026-09-05'));
    open();
    await settle();
    expect(dialog().innerHTML).toBe(plain);
    expect(localStorage.getItem(DAILY_PENDING_KEY)).toBeNull();

    isLeaderboardEnabled.mockReturnValue(false);
    saveDailyPending(runOn(today));
    act(() => render(null, host));
    open();
    expect(form()).toBeNull();
  });

  it('names the board of a run finished before midnight and posts that run', async () => {
    localStorage.setItem('dicewars_daily_name', 'ACE');
    saveDailyPending(runOn(yesterday));
    const controller = {
      startDailyGame: vi.fn(),
      submitPendingScore: vi.fn().mockResolvedValue({ name: 'ACE', rank: 2 }),
    };
    mount(App, { store: createGameStore(), controller });
    click(tile());
    const title = form().querySelector('h3');
    expect(title.textContent).toBe('Your Sep 6 result');
    expect(title.querySelector('time').getAttribute('datetime')).toBe(yesterday);
    expect(form().getAttribute('aria-labelledby')).toBe(title.id);
    expect(find('.daily-date time').getAttribute('datetime')).toBe(today);
    expect(find(`label[for="${field().id}"]`)).toBeTruthy();
    expect(field().value).toBe('ACE');
    postButton().focus();
    click(postButton());
    await settle();
    expect(controller.submitPendingScore).toHaveBeenCalledExactlyOnceWith(runOn(yesterday), 'ACE');
    expect(postButton().textContent).toBe('Posted as ACE · #2');
  });

  it('explains a failure, then confirms the retry in place and refreshes the standings', async () => {
    saveDailyPending(runOn(today));
    readDailyRecord.mockReturnValue(record({ won: true, turns: 9 }));
    const onPost = open(vi.fn().mockRejectedValueOnce(leaderboardError('network')));
    await settle();
    expect(dialog().textContent).toContain('Today: won in 9 turns');
    const button = postButton();
    button.focus();
    click(button);
    await settle();
    expect(live().getAttribute('aria-live')).toBe('polite');
    expect(live().textContent).toContain("Couldn't reach the leaderboard");
    expect(live().classList.contains('dw-daily-live-error')).toBe(true);
    expect(button.textContent).toBe('Post');
    expect(fetchDailyLeaderboard).toHaveBeenCalledOnce();

    const submission = { name: 'ACE', rank: 4 };
    onPost.mockImplementationOnce(async () => {
      localStorage.removeItem(DAILY_PENDING_KEY);
      readDailyRecord.mockReturnValue(record({ won: true, turns: 9, submission }));
      return submission;
    });
    click(button);
    await settle();
    expect(postButton()).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(button.textContent).toBe('Posted as ACE · #4');
    expect(live().textContent).toBe('Posted as ACE · #4');
    expect(field().readOnly).toBe(true);
    // The button says it. Don't repeat it as a line above.
    expect(dialog().textContent.match(/Posted as/g)).toHaveLength(2);
    expect(fetchDailyLeaderboard).toHaveBeenCalledTimes(2);

    // A focus refresh keeps the confirmation. Reopening shows the usual line.
    act(() => window.dispatchEvent(new Event('focus')));
    expect(postButton()).toBe(button);
    click(find('[aria-label="Close Daily Conquest"]'));
    click(tile());
    expect(form()).toBeNull();
    expect(dialog().textContent).toContain('Posted as ACE · #4');
  });

  it('retires the button after a refusal that no retry can change', async () => {
    saveDailyPending(runOn(today));
    const refusal = leaderboardError('date_closed');
    const onPost = open(vi.fn().mockRejectedValue(refusal));
    click(postButton());
    await settle();
    expect(live().textContent).toBe(refusal.message);
    expect(postButton().textContent).toBe('Not posted');
    click(postButton());
    expect(onPost).toHaveBeenCalledOnce();
  });

  it('follows other tabs: a newly scored run appears, and one posted there is settled', () => {
    const onPost = open();
    expect(form()).toBeNull();
    saveDailyPending(runOn(today));
    write(DAILY_PENDING_KEY);
    expect(form()).toBeTruthy();
    localStorage.removeItem(DAILY_PENDING_KEY);
    readDailyRecord.mockReturnValue(
      record({ won: true, turns: 9, submission: { name: 'BEE', rank: 1 } })
    );
    write(DAILY_STORAGE_KEY);
    expect(postButton().textContent).toBe('Posted as BEE · #1');
    click(postButton());
    expect(onPost).not.toHaveBeenCalled();
  });
});

describe('daily rollover', () => {
  const dateLine = () => find('.daily-date').textContent;

  it.each([
    ['00:00:00', '24 hr 0 min'],
    ['00:23:14', '23 hr 37 min'],
    ['12:00:00', '12 hr 0 min'],
    ['22:59:59', '1 hr 1 min'],
    ['23:00:00', '1 hr 0 min'],
    ['23:01:00', '59 min'],
    ['23:59:59', '1 min'],
  ])('says at %s UTC that a new board is %s away', (time, left) => {
    vi.setSystemTime(new Date(`${today}T${time}Z`));
    openDaily();
    expect(dateLine()).toBe(`Sep 7 · New board in ${left}`);
  });

  it('counts down just after each minute starts, and starts again with the new date', () => {
    vi.setSystemTime(new Date(`${today}T23:57:40Z`));
    openDaily();
    const after = seconds => {
      act(() => vi.advanceTimersByTime(seconds * 1000));
      return dateLine();
    };
    expect(dateLine()).toBe('Sep 7 · New board in 3 min');
    expect(after(24)).toBe('Sep 7 · New board in 3 min');
    expect(after(1)).toBe('Sep 7 · New board in 2 min');
    expect(after(60)).toBe('Sep 7 · New board in 1 min');
    expect(after(59)).toBe('Sep 7 · New board in 1 min');
    expect(after(1)).toBe('Sep 8 · New board in 24 hr 0 min');
    expect(after(60)).toBe('Sep 8 · New board in 23 hr 59 min');
    // Timers stop while a computer sleeps, but coming back to the page corrects the count.
    vi.setSystemTime(new Date(`${tomorrow}T09:30:00Z`));
    act(() => window.dispatchEvent(new Event('focus')));
    expect(dateLine()).toBe('Sep 8 · New board in 14 hr 30 min');
  });

  it.each(['timer', 'opening details', 'starting play'])(
    'refreshes stale practice results on %s',
    trigger => {
      readDailyRecord.mockReturnValue(record({ won: true, turns: 1 }));
      const onStart = vi.fn();
      mount(DailyChallengeCard, { onStart });
      expect(subtitle()).toBe('Won in 1 turn · Practice');
      if (trigger !== 'opening details') click(tile());
      readDailyRecord.mockReturnValue(noRecord);
      if (trigger === 'timer') tick();
      else vi.setSystemTime(new Date('2026-09-08T00:00:20Z'));
      if (trigger === 'opening details') click(tile());
      if (trigger === 'starting play') {
        click(play());
        click(tile());
      }
      expect(subtitle()).toBe('One map for everyone');
      expect(find('time').getAttribute('datetime')).toBe(tomorrow);
      expect(play().textContent).toBe('Play daily');
      expect(dialog().textContent).not.toContain('Today: won');
      if (trigger !== 'starting play') click(play());
      expect(onStart).toHaveBeenCalledExactlyOnceWith(tomorrow);
    }
  );

  it('skips midday ticks and unrelated writes but refreshes on record changes, a clear or focus', () => {
    const write = key => act(() => window.dispatchEvent(new StorageEvent('storage', { key })));
    vi.setSystemTime(new Date('2026-09-07T12:00:00Z'));
    openDaily();
    readDailyRecord.mockClear();
    readDailyRecord.mockReturnValue(record({ won: false, turns: 12 }));
    tick();
    write('dicewars_daily_name');
    expect(readDailyRecord).not.toHaveBeenCalled();
    write(DAILY_STORAGE_KEY);
    expect(dialog().textContent).toContain('Today: eliminated after 12 turns');
    expect(play().textContent).toBe('Practice');
    readDailyRecord.mockReturnValue(noRecord);
    write(null);
    expect(play().textContent).toBe('Play daily');
    readDailyRecord.mockReturnValue(record({ won: true, turns: 4 }));
    act(() => window.dispatchEvent(new Event('focus')));
    expect(dialog().textContent).toContain('Today: won in 4 turns');
  });
});

it.each([true, false])(
  'shows the daily rules and practice=%s from map preview through AI turns',
  practice => {
    const dailyChallenge = { ...createDailyChallenge(today), practice };
    const store = createGameStore({
      dailyChallenge,
      config: { playerCount: 8, mapSize: 'large', difficulty: 'epic' },
    });
    mount(MapPreview, { store });
    expect(host.textContent).toContain('4 players · small map · hard');
    expect(find('h1').textContent).toBe('Daily Conquest');
    expect(host.textContent).toContain('Sep 7');
    expect(find('.preview-new')).toBeNull();
    expect(find('.dw-preview-actions').textContent).toBe('Play');
    expect(host.textContent.includes('Practice run · not scored')).toBe(practice);
    const game = createGame({ seed: 17, playerCount: 4 });
    act(() => store.setState({ screen: 'playing', gameState: game }));
    mount(GameHUD, { store, controller: {} });
    const label = practice ? 'Daily · Sep 7 · Practice' : 'Daily · Sep 7';
    expect(find('.tt-daily').textContent).toBe(label);
    act(() => store.setState({ gameState: { ...game, turnNumber: 6, currentPlayerIndex: 1 } }));
    expect(find('.tt-daily').textContent).toBe(label);
    expect(find('.tt-round').textContent).toContain('Round 7');
  }
);

it('labels a zero-turn loss and keeps its chart and reinforcement counts meaningful', () => {
  const state = createGame({ seed: 17, playerCount: 4 });
  const journal = finishMatchJournal(createMatchJournal(state, 0), {
    ...state,
    players: [{ ...state.players[0], territoryCount: 0 }],
    winner: 1,
  });
  mount(MatchReport, {
    journal,
    daily: createDailyChallenge(today),
    dailyResult: { available: false },
  });
  const chart = find('svg[role="img"]');
  expect(chart.getAttribute('aria-label')).toContain('after each of your turns');
  expect(chart.getAttribute('aria-label')).toContain('finished with 0');
  expect(find('figcaption').textContent).toContain('Land after each of your turns');
  expect(chart.innerHTML).not.toMatch(/NaN|Infinity/);
  const end = chart.querySelector('circle');
  const [x, y] = chart
    .querySelector('polyline')
    .getAttribute('points')
    .split(' ')
    .at(-1)
    .split(',');
  expect(x).toBe('0');
  expect(end.getAttribute('cx')).toBe(x);
  expect(end.getAttribute('cy')).toBe(y);
  expect(host.textContent).toContain('No attacks made');
  expect(host.textContent).toContain('could not be saved');
  const texts = tag => [...host.querySelectorAll(tag)].map(e => e.textContent);
  expect(texts('dt')).toEqual(['Your turns', 'Most land held', 'Most reinforcements']);
  expect(texts('dd')).toEqual(['0', String(journal.peakTerritories), String(journal.peakIncome)]);
});
