import { parentPort, workerData } from 'node:worker_threads';
import { resolveSeats, runFileShard } from './selfplay-core.mjs';

// Node 22 aborts the whole process if a worker is terminated inside the body of
// a module that awaits its imports. Leave the body before the long run, so the
// main thread can stop this worker when another one fails.
setImmediate(() => {
  const { workerId, baseSeats } = workerData;
  try {
    // Functions cannot cross worker boundaries. Resolve the same names locally.
    const bots = resolveSeats(baseSeats);
    const result = runFileShard({ ...workerData, bots }, progress =>
      parentPort.postMessage({ type: 'progress', workerId, ...progress })
    );
    parentPort.postMessage({ type: 'done', workerId, ...result });
  } catch (err) {
    parentPort.postMessage({ type: 'error', workerId, message: err.message, stack: err.stack });
  }
});
