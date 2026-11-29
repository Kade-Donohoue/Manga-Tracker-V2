import type { Worker } from 'bullmq';
import { createLogger } from './logger';

/**
 * Graceful shutdown. Workers are closed first and given time to finish their running jobs, so
 * a restart doesn't leave jobs stuck as active (BullMQ would later flag them as stalled and
 * retry or fail them). Then everything registered with onShutdown is closed, last first.
 */

const log = createLogger('server');

const workers: Worker[] = [];
const closers: { name: string; close: () => Promise<unknown> }[] = [];

/** How long running jobs get to finish before workers are force-closed */
const WORKER_CLOSE_TIMEOUT_MS = 30_000;

export function registerWorker<W extends Worker>(worker: W): W {
  workers.push(worker);
  return worker;
}

/** Runs on shutdown, after the workers stop; closers run in reverse order of registration. */
export function onShutdown(name: string, close: () => Promise<unknown>) {
  closers.push({ name, close });
}

let shuttingDown = false;

export async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info('Shutting down: waiting for running jobs to finish');

  const graceful = Promise.all(workers.map((w) => w.close())).then(() => true);
  const timedOut = new Promise<false>((resolve) => setTimeout(() => resolve(false), WORKER_CLOSE_TIMEOUT_MS).unref());
  if (!(await Promise.race([graceful, timedOut]))) {
    log.warn(`Jobs still running after ${WORKER_CLOSE_TIMEOUT_MS / 1000}s; force-closing workers`);
    await Promise.allSettled(workers.map((w) => w.close(true)));
  }

  for (const { name, close } of [...closers].reverse()) {
    try {
      await close();
    } catch (err) {
      log.error(`Could not close ${name}:`, err);
      exitCode = exitCode || 1;
    }
  }

  log.info('Shutdown complete');
  process.exit(exitCode);
}

process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());

process.on('uncaughtException', (err) => {
  log.error('Uncaught exception:', err);
  void shutdown(1);
});

process.on('unhandledRejection', (reason) => {
  // Log only: a stray rejection (e.g. a browser call racing a closed page) shouldn't take the server down
  log.error('Unhandled rejection:', reason);
});
