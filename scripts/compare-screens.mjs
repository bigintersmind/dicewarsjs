// npm run compare-screens shows what your changes do to the game's screens. It builds the
// commit your branch left master at and your working tree, opens every screen of both in
// Chrome and saves a picture of each one that differs. docs/TESTING.md has the details.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { cliArgs, cliError, colors, displayPath, ROOT } from './lib/cli-args.mjs';
import { changedArea, drawChange } from './lib/picture-diff.mjs';
import { makeScratchDir } from './lib/scratch-dir.mjs';
import { photograph, pickShots } from './lib/screens.mjs';

const OUTPUT = path.join(ROOT, 'test-results/screens');
// Each takes a page in both builds. A third would save a few seconds and cost 700 MB.
const SCREENS_AT_ONCE = 2;
const run = promisify(execFile);

async function findCommit(ref) {
  const args = ref
    ? ['rev-parse', '--verify', `${ref}^{commit}`]
    : ['merge-base', 'origin/master', 'HEAD'];
  const { stdout } = await run('git', args, { cwd: ROOT }).catch(err => {
    const missing = ref ?? 'the commit where this branch left origin/master. Pass one with --base';
    cliError(`Couldn't find ${missing}.\n${err.stderr.trim()}`);
  });
  return stdout.trim();
}

/** Copy a commit's files without touching the checkout or adding a worktree. */
async function unpack(commit, dir) {
  const archive = `${dir}.tar`;
  fs.mkdirSync(dir);
  await run('git', ['archive', '--output', archive, commit], { cwd: ROOT });
  await run('tar', ['-xf', archive, '-C', dir]);

  // Share the installed packages, unless the branch changed them.
  const [ours, theirs] = [ROOT, dir].map(from =>
    fs.readFileSync(path.join(from, 'package-lock.json'), 'utf8')
  );
  if (ours === theirs) {
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  } else {
    await run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir });
  }
}

/** Build what the live site shows, with the leaderboard on and accounts off, and report nothing. */
async function bundle(dir, dist) {
  await run('npm', ['run', 'build', '--', '--outDir', dist, '--emptyOutDir'], {
    cwd: dir,
    env: {
      ...process.env,
      VITE_DAILY_LEADERBOARD_URL: '/leaderboard',
      VITE_ACCOUNTS_URL: '',
      VITE_GAME_STATS_URL: '',
      WEB_ANALYTICS_TOKEN: '',
    },
  });
}

function save(folder, name, picture) {
  const file = path.join(OUTPUT, folder, `${name}.png`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, picture);
  return displayPath(file);
}

async function compare(builds, shots) {
  const changed = [];
  const failed = new Map();
  const artist = await builds[0].browser.newPage();
  await artist.addScriptTag({ content: String(changedArea) });

  async function compareShot(shot) {
    // A missing button is usually missing in every size and look, and each wait takes 10 seconds.
    if (failed.has(shot.screen)) return;
    const results = await Promise.allSettled(
      builds.map(({ browser, dist }) => photograph(browser, dist, shot))
    );
    const errors = results.flatMap(({ reason }) => reason ?? []);
    if (errors.length) {
      const labels = builds.flatMap(({ label }, i) => (results[i].reason ? label : []));
      const [message] = errors[0].message.split('\n');
      failed.set(shot.screen, `${shot.name} (${labels.join(' and ')}): ${message}`);
      return;
    }

    const pictures = results.map(({ value }) => value);
    if (pictures[0].equals(pictures[1])) return;
    const { pixels, picture } = await artist.evaluate(
      drawChange,
      pictures.map(png => png.toString('base64'))
    );
    if (!pixels) return;
    pictures.forEach((png, i) => save(builds[i].label, shot.name, png));
    changed.push({ pixels, file: save('', shot.name, Buffer.from(picture, 'base64')) });
  }

  const queue = [...shots];
  const work = async () => {
    while (queue.length) await compareShot(queue.shift());
  };
  await Promise.all(Array.from({ length: SCREENS_AT_ONCE }, work));
  return { changed, failed };
}

const { base, only } = cliArgs(['base', 'only']);
const shots = pickShots(only);
const commit = await findCommit(base);
const scratch = makeScratchDir(os.tmpdir(), 'dicewars-screens-');
const builds = ['before', 'after'].map(label => ({ label, dist: path.join(scratch.dir, label) }));
try {
  // Chrome's fast drawing gives slightly different pixels from one run to the next. Draw on
  // the processor, not the graphics chip, and always repaint in full, not just what changed.
  const args = ['--disable-gpu-rasterization', '--disable-partial-raster'];
  // Two Chromes are a quarter faster than both builds sharing one.
  for (const build of builds) build.browser = await chromium.launch({ channel: 'chrome', args });

  console.log(`Building ${commit.slice(0, 8)} (before) and your working tree (after)...`);
  const source = path.join(scratch.dir, 'source');
  await unpack(commit, source);
  await Promise.all([bundle(source, builds[0].dist), bundle(ROOT, builds[1].dist)]);

  fs.rmSync(OUTPUT, { recursive: true, force: true });
  console.log(`Pictures to compare: ${shots.length}`);
  const { changed, failed } = await compare(builds, shots);

  if (changed.length) {
    console.log(
      `\n${changed.length} changed. Each file shows before, after and the changed pixels:`
    );
    changed.sort((a, b) => a.file.localeCompare(b.file));
    for (const { pixels, file } of changed) {
      console.log(`${pixels.toLocaleString().padStart(9)} pixels  ${file}`);
    }
    console.log(`Full pictures: ${displayPath(OUTPUT)}/before and /after`);
  } else if (!failed.size) {
    console.log('\nNothing changed. The pictures match, pixel for pixel.');
  }
  if (failed.size) {
    console.error("\nCouldn't open these screens, and skipped the rest of their pictures:");
    for (const line of failed.values()) console.error(`  ${line}`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`${colors.red}${err.message}${colors.reset}`);
  process.exitCode = 1;
} finally {
  await Promise.all(builds.map(({ browser }) => browser?.close()));
  scratch.remove();
}
