import fs from 'node:fs';
import path from 'node:path';

const SIGNALS = ['SIGINT', 'SIGTERM'];

/**
 * Create this process's own staging directory under `parent`. The caller removes
 * it when the run ends. Ctrl-C or a kill skips the caller's `finally`, so remove
 * it here too, then let the signal end the process as usual (status 130 or 143
 * in a shell). process.exit() instead can abort Node while a worker is busy.
 * Leave neighbouring directories alone: another run may still be writing there.
 *
 * Node runs a handler only between tasks, so the caller must not block the event
 * loop for the whole run, or Ctrl-C would do nothing until it finished.
 *
 * @returns {{ dir: string, remove: () => void }}
 */
export function makeScratchDir(parent, prefix) {
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, prefix));
  // Retry if a worker creates a file while its directory is being emptied.
  const clear = () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });

  function unlisten() {
    for (const signal of SIGNALS) process.off(signal, onSignal);
  }
  function onSignal(signal) {
    unlisten();
    try {
      clear();
    } catch (err) {
      console.error(`\nCould not remove ${dir}: ${err.message}`);
    }
    process.kill(process.pid, signal);
  }
  for (const signal of SIGNALS) process.on(signal, onSignal);

  return {
    dir,
    remove() {
      unlisten();
      clear();
    },
  };
}
