import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function scratchDir() {
  const dir = mkdtempSync(join(tmpdir(), 'dicewars-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function runScript(name, args = [], expected = 0, options = {}) {
  const result = spawnSync(process.execPath, [`scripts/${name}.mjs`, ...args], {
    cwd: new URL('../../', import.meta.url),
    encoding: 'utf8',
    timeout: 30_000,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== expected) {
    throw new Error(
      `${name} exited ${result.status}, expected ${expected}\n${result.stderr}\n${result.stdout}`
    );
  }
  return result;
}

/** Signal a script once its staging directory appears in `dir`. Resolves with its exit. */
export async function interruptScript(name, args, { dir, prefix, signal }) {
  const staged = () => readdirSync(dir).filter(file => file.startsWith(prefix));
  const before = staged().length;
  const child = spawn(process.execPath, [`scripts/${name}.mjs`, ...args], {
    cwd: new URL('../../', import.meta.url),
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', chunk => (stderr += chunk));
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, by) => resolve({ code, signal: by, stderr }));
  });
  try {
    await vi.waitFor(() => expect(staged().length).toBe(before + 1), 15_000);
    child.kill(signal);
    return await exit;
  } finally {
    child.kill('SIGKILL');
  }
}
