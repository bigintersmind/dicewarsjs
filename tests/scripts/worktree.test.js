import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { scratchDir } from '../helpers/script.js';

const tmp = scratchDir();

// A main checkout with dependencies installed, and a worktree of it without any.
function checkouts() {
  const main = mkdtempSync(join(tmp, 'main-'));
  const work = join(main, 'work tree');
  const env = { PATH: process.env.PATH, HOME: main };
  execFileSync('git', ['init', '-q'], { cwd: main, env });
  mkdirSync(work);
  mkdirSync(join(main, 'node_modules'));
  for (const dir of [main, work]) writeFileSync(join(dir, 'package-lock.json'), 'v1');
  const hook = (cwd, extra) =>
    execFileSync('bash', [resolve('.claude/hooks/link-node-modules.sh')], {
      cwd,
      env: { ...env, ...extra },
    }).toString();
  return {
    main,
    work,
    shared: join(main, 'node_modules'),
    deps: join(work, 'node_modules'),
    run: () => hook(work, { GIT_DIR: join(main, '.git'), GIT_WORK_TREE: work }),
    runInMain: () => hook(main),
  };
}

it('only links a matching install and leaves an existing link alone', () => {
  const { work, shared, deps, run } = checkouts();
  writeFileSync(join(work, 'package-lock.json'), 'v2');
  run();
  expect(existsSync(deps)).toBe(false);
  writeFileSync(join(work, 'package-lock.json'), 'v1');
  run();
  expect(realpathSync(deps)).toBe(realpathSync(shared));
  writeFileSync(join(work, 'package-lock.json'), 'v2');
  expect(run()).toContain('unlink node_modules');
  expect(realpathSync(deps)).toBe(realpathSync(shared));
});

it('leaves a private install alone', () => {
  const { deps, run } = checkouts();
  mkdirSync(deps);
  writeFileSync(join(deps, 'installed'), '');
  expect(run()).toBe('');
  // ln -s onto a directory succeeds by putting the link inside it.
  expect(readdirSync(deps)).toEqual(['installed']);
});

it('reports a dangling link without replacing it', () => {
  const { main, deps, run } = checkouts();
  const gone = join(main, 'gone');
  symlinkSync(gone, deps);
  expect(run()).toContain('unlink node_modules');
  expect(readlinkSync(deps)).toBe(gone);
});

it('does nothing in the main checkout, even where a worktree would get a warning', () => {
  const { main, shared, runInMain } = checkouts();
  const gone = join(main, 'gone');
  rmdirSync(shared);
  symlinkSync(gone, shared);
  expect(runInMain()).toBe('');
  expect(readlinkSync(shared)).toBe(gone);
});
