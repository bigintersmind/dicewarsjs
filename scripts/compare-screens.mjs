// npm run compare-screens shows what your changes do to the game's main screens. It builds
// the commit your branch left master at and your working tree, opens the screens listed in
// lib/screens.mjs in both and saves a picture of each one that differs. docs/TESTING.md has
// the details.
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

/** Your changes are built with the installed packages, so an upgrade has to be installed first. */
function checkPackages() {
  const packagesIn = file => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')).packages;
  const folder = fs.lstatSync(path.join(ROOT, 'node_modules'), { throwIfNoEntry: false });
  const installed = folder ? packagesIn('node_modules/.package-lock.json') : {};
  const wrong = Object.entries(packagesIn('package-lock.json')).find(
    ([name, { version, optional }]) => name && !optional && installed[name]?.version !== version
  );
  if (!wrong) return;
  // Through a link, npm ci would delete the packages of the checkout it leads to.
  const install = folder?.isSymbolicLink() ? 'unlink node_modules && npm ci' : 'npm ci';
  cliError(`${wrong[0]} isn't the version in package-lock.json. Run this first: ${install}`);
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

/** Build with the leaderboard on, and with accounts and visit counts off. */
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
  let total = 0;
  const artist = await builds[0].browser.newPage();
  await artist.addScriptTag({ content: String(changedArea) });

  async function comparePictures(name, pictures) {
    total++;
    if (pictures[0].equals(pictures[1])) return;
    const { pixels, picture } = await artist.evaluate(
      drawChange,
      pictures.map(png => png.toString('base64'))
    );
    if (!pixels) return;
    pictures.forEach((png, i) => save(builds[i].label, name, png));
    changed.push({ pixels, file: save('', name, Buffer.from(picture, 'base64')) });
  }

  async function compareShot(shot) {
    // A missing button is usually missing in every size and look, and each wait takes 10 seconds.
    if (failed.has(shot.screen)) return;
    const results = await Promise.allSettled(
      builds.map(({ browser, dist }) => photograph(browser, dist, shot))
    );
    const errors = results.flatMap(({ reason }, i) =>
      reason ? `${shot.name} (${builds[i].label}): ${reason.message.split('\n')[0]}` : []
    );
    if (errors.length) {
      failed.set(shot.screen, errors);
      return;
    }

    const [before, after] = results.map(({ value }) => value);
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      // If only one of them scrolls this far, compare that part with the end of the other.
      const pictures = [before[i] ?? before.at(-1), after[i] ?? after.at(-1)];
      await comparePictures(i ? `${shot.name}-${i + 1}` : shot.name, pictures);
    }
  }

  const queue = [...shots];
  const work = async () => {
    while (queue.length) await compareShot(queue.shift());
  };
  await Promise.all(Array.from({ length: SCREENS_AT_ONCE }, work));
  return { changed, failed, total };
}

const { base, only } = cliArgs(['base', 'only']);
const shots = pickShots(only);
const commit = await findCommit(base);
checkPackages();
const scratch = makeScratchDir(os.tmpdir(), 'dicewars-screens-');
const builds = ['before', 'after'].map(label => ({ label, dist: path.join(scratch.dir, label) }));
try {
  // Chrome's fast drawing gives slightly different pixels from one run to the next. Draw the
  // page on the processor, though the board still uses the graphics chip, and always repaint
  // in full, not just what changed.
  const args = ['--disable-gpu-rasterization', '--disable-partial-raster'];
  // Two Chromes are a quarter faster than both builds sharing one.
  for (const build of builds) build.browser = await chromium.launch({ channel: 'chrome', args });

  console.log(`Building ${commit.slice(0, 8)} (before) and your working tree (after)...`);
  const source = path.join(scratch.dir, 'source');
  await unpack(commit, source);
  // One at a time, or a failure would remove the folder while the other is writing to it.
  await bundle(source, builds[0].dist);
  await bundle(ROOT, builds[1].dist);

  fs.rmSync(OUTPUT, { recursive: true, force: true });
  console.log(`Comparing ${shots.length} screens, counting each size and look...`);
  const { changed, failed, total } = await compare(builds, shots);

  if (changed.length) {
    console.log(
      `\n${changed.length} of ${total} pictures changed. ` +
        'Each file shows before, after and the changed pixels:'
    );
    changed.sort((a, b) => a.file.localeCompare(b.file));
    for (const { pixels, file } of changed) {
      console.log(`${pixels.toLocaleString().padStart(9)} pixels  ${file}`);
    }
    console.log(`Full pictures: ${displayPath(OUTPUT)}/before and /after`);
  } else if (!failed.size) {
    console.log(`\nNothing changed. All ${total} pictures match, pixel for pixel.`);
    console.log('Screens missing from scripts/lib/screens.mjs still need a look by hand.');
  }
  if (failed.size) {
    console.error('\nThese screens failed, and the rest of their pictures were skipped:');
    for (const line of [...failed.values()].flat()) console.error(`  ${line}`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`${colors.red}${err.message}${colors.reset}`);
  process.exitCode = 1;
} finally {
  await Promise.all(builds.map(({ browser }) => browser?.close()));
  scratch.remove();
}
