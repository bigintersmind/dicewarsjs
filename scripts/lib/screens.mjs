// The screens that npm run compare-screens photographs, and how it opens them.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { cliError } from './cli-args.mjs';

const SITE = 'https://dicewars.test';
const TODAY = '2027-01-15';
// The player moves first on a medium map, and soon loses a small one by only ending turns.
const SEED = 313;

const SIZES = {
  phone: { width: 360, height: 640, touch: true },
  landscape: { width: 844, height: 390, touch: true },
  tablet: { width: 768, height: 1024, touch: true },
  desktop: { width: 1280, height: 800 },
};

const LOOKS = {
  dark: { theme: 'dark' },
  light: { theme: 'light' },
  'color-blind': { colorBlindMode: true },
};

const BOARD = ['Preview map', 'Play'];

// Press these buttons in order from the home screen, then wait for what the screen shows.
// Names are the accessible ones, and a disabled button doesn't count, so a renamed or
// missing control is reported instead of comparing the wrong screen.
const SCREENS = {
  home: { shows: ['heading', 'New game'] },
  'custom-game': { press: ['Custom difficulty'], shows: ['dialog', 'Custom game'] },
  daily: { press: ['Daily Conquest'], shows: ['dialog', 'Daily Conquest'] },
  standings: { press: ['Daily standings', /^Previous day/], shows: ['button', /^Watch #1/] },
  rules: { press: ['How to play'], shows: ['dialog', 'How to play'] },
  settings: { press: ['Settings'], shows: ['region', 'Settings'] },
  'map-preview': { press: ['Preview map'], shows: ['heading', 'Map preview'] },
  board: { press: BOARD, shows: ['button', 'End turn'] },
  attack: {
    press: [...BOARD, /can attack from$/, /, valid target$/],
    shows: ['button', 'Roll dice'],
  },
  'largest-group': { press: [...BOARD, /connected territor/], shows: ['button', 'Clear'] },
  'player-stats': { press: [...BOARD, /^Turn order/], shows: ['dialog', 'Player stats'] },
  quit: {
    press: [...BOARD, 'Dice Wars, return home'],
    shows: ['dialog', 'Abandon this game?'],
  },
  result: { press: ['Small map', ...BOARD], then: loseGame, shows: ['heading', 'Game over'] },
  arena: { press: ['Arena'], shows: ['heading', 'Arena'] },
  leaderboard: { press: ['Bot leaderboard'], shows: ['button', 'Watch match 1'] },
  replay: {
    press: ['Bot leaderboard', 'Watch match 1'],
    then: async page => (await waitFor(page, 'slider', 'Replay position')).fill('100'),
    shows: ['heading', 'Replay'],
  },
};

/** "board,phone,tablet" picks the board on a phone and a tablet, in every look. */
export function pickShots(only) {
  const lists = [SCREENS, SIZES, LOOKS].map(Object.keys);
  const names = only?.split(',') ?? [];
  const unknown = names.find(name => !lists.flat().includes(name));
  if (unknown !== undefined) {
    cliError(
      `No screen, size or look is called "${unknown}". Choose from:\n  ${lists.join('\n  ')}`
    );
  }
  const [screens, sizes, looks] = lists.map(list => {
    const picked = list.filter(name => names.includes(name));
    return picked.length ? picked : list;
  });
  return screens.flatMap(screen =>
    sizes.flatMap(size =>
      looks.map(look => ({ screen, size, look, name: `${screen}-${size}-${look}` }))
    )
  );
}

const find = (page, role, name) =>
  page.getByRole(role, { name, exact: true, disabled: false }).first();

async function loseGame(page) {
  const endTurn = await waitFor(page, 'button', 'End turn');
  const over = find(page, 'heading', 'Game over');
  do {
    await endTurn.press('Enter');
    await endTurn.or(over).waitFor();
  } while (await endTurn.isVisible());
}

async function waitFor(page, role, name) {
  const target = find(page, role, name);
  await target.waitFor().catch(() => {
    throw new Error(`Couldn't find the ${role} ${name}`);
  });
  // A new screen focuses its main button a frame after it appears. Wait for that, or the
  // button could take a key press meant for another one.
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => setTimeout(done))));
  return target;
}

// Use the keyboard throughout. It reaches the board's hidden buttons, previews an attack
// without rolling and leaves nothing hovered.
async function openScreen(page, { press = [], then, shows }) {
  for (const name of press) await (await waitFor(page, 'button', name)).press('Enter');
  await then?.(page);
  await waitFor(page, ...shows);
}

// Stands in for server/daily-leaderboard, which offers replays only once the day is over.
function standings(date) {
  const entries = Array.from({ length: 12 }, (_, i) => ({
    rank: i + 1,
    name: i === 1 ? 'Sixteen letters_' : `Player ${i + 1}`,
    turns: 9 + i,
    replayId: date < TODAY ? i + 1 : null,
  }));
  return { date, entries, totals: { finished: 40, won: 12 } };
}

// Answer from the build and block everything else, so no request leaves this machine.
const serve = dist => route => {
  const { origin, pathname } = new URL(route.request().url());
  if (origin !== SITE) return route.abort();
  if (pathname.startsWith('/leaderboard/')) {
    return route.fulfill({ json: standings(path.basename(pathname)) });
  }
  const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
  return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
};

// The dice art and some screens load after the first frame. Accept a picture only when the
// next one matches and nothing was loading during either.
async function holdStill(page, loading) {
  let last = null;
  for (let i = 0; i < 50; i++) {
    const picture = await page.screenshot({ animations: 'disabled' });
    if (loading.size) last = null;
    else if (last?.equals(picture)) return picture;
    else last = picture;
    await page.waitForTimeout(100);
  }
  throw new Error('The screen never stopped changing');
}

/** Open one screen of the build in `dist`, always in the same game, and return a PNG of it. */
export async function photograph(browser, dist, { screen, size, look }) {
  const { touch = false, ...viewport } = SIZES[size];
  const context = await browser.newContext({
    viewport,
    isMobile: touch,
    hasTouch: touch,
    reducedMotion: 'reduce',
  });
  let crash;
  try {
    context.setDefaultTimeout(10_000);
    await context.route('**/*', serve(dist));
    await context.addInitScript(
      ({ prefs, seed }) => {
        localStorage.setItem('dicewars_prefs', JSON.stringify(prefs));
        // A new game takes its seed from here.
        Math.random = () => (seed + 0.5) / 0xffffffff;
      },
      {
        prefs: { ...LOOKS[look], animationSpeed: 4, muted: true, playedBefore: true },
        seed: SEED,
      }
    );
    const page = await context.newPage();
    await page.clock.setFixedTime(`${TODAY}T15:00:00Z`);
    page.on('pageerror', error => (crash ??= error));
    const loading = new Set();
    page.on('request', request => loading.add(request));
    page.on('requestfinished', request => loading.delete(request));
    page.on('requestfailed', request => loading.delete(request));

    await page.goto(SITE);
    await openScreen(page, SCREENS[screen]);
    const picture = await holdStill(page, loading);
    if (crash) throw crash;
    return picture;
  } catch (error) {
    throw crash ?? error;
  } finally {
    await context.close();
  }
}
