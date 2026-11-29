import { Queue, Worker, type Job, type Processor } from 'bullmq';
import { connection } from './redis';
import { onShutdown, registerWorker } from './lifecycle';
import { siteSettings, siteWorkerOptions } from './settings';
import { createLogger } from './logger';

/** Job retention, timeouts and queue cleanup shared by the site, auto-update and user-add queues. */

const log = createLogger('job');

const DAY_S = 24 * 60 * 60;

/**
 * Site (child) job retention. By age only: an auto-update parent reads every child job when it
 * runs, so a count limit could drop a big run's early children before their parent gets to them.
 */
export const SITE_JOB_RETENTION = {
  removeOnComplete: { age: 2 * DAY_S },
  removeOnFail: { age: 7 * DAY_S, count: 1000 },
};

/** Retries for scrapes: exponential, so a rate limit or block has time to clear */
export const SCRAPE_BACKOFF = { type: 'exponential', delay: 30_000 } as const;
/** User adds have someone waiting, so retry sooner */
export const USER_SCRAPE_BACKOFF = { type: 'exponential', delay: 5_000 } as const;

export class JobTimeoutError extends Error {}

/**
 * BullMQ has no job timeout, so a scrape that hangs would hold its worker (and, at concurrency
 * 1, its whole site) forever. This fails the job after `ms` instead; the stuck scrape is left to
 * settle on its own (its page timeouts usually end it), but the worker moves on.
 */
function withTimeout<T>(processor: Processor<any, T>, ms: number, queueName: string): Processor<any, T> {
  return (job: Job, token?: string, signal?: AbortSignal) => {
    const run = Promise.resolve(processor(job, token, signal));
    let timer: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        // The scrape keeps running; don't let its eventual failure become an unhandled rejection
        run.catch(() => {});
        log.warn(`${queueName} job ${job.id} timed out after ${ms / 1000}s (${job.data?.url ?? job.name})`);
        reject(new JobTimeoutError(`Manga: The site took too long to respond (over ${Math.round(ms / 1000)}s)`));
      }, ms);
    });
    return Promise.race([run, timeout]).finally(() => clearTimeout(timer));
  };
}

/** A site's worker: its concurrency/rate limit, retention and job timeout from settings, closed on shutdown. */
export function createSiteWorker(queueName: string, siteKey: string, processor: Processor) {
  const { jobTimeoutMs } = siteSettings(siteKey);
  return registerWorker(
    new Worker(queueName, withTimeout(processor, jobTimeoutMs, queueName), {
      connection,
      ...siteWorkerOptions(siteKey),
      ...SITE_JOB_RETENTION,
    })
  );
}

/**
 * Removes the oldest completed and failed jobs beyond `keep` each. BullMQ only trims on the next
 * job to finish, so this applies a new limit (or clears an old backlog) right away.
 */
export async function trimFinished(queue: Queue, keep: number) {
  let removed = 0;
  for (const state of ['completed', 'failed'] as const) {
    // getJobs is newest first, so everything from index `keep` on is beyond the limit
    const old = await queue.getJobs([state], keep, -1);
    for (const job of old) {
      if (!job) continue;
      try {
        await job.remove();
        removed++;
      } catch (err) {
        log.warn(`Could not remove old ${queue.name} job ${job.id}:`, err);
      }
    }
  }
  if (removed) log.info(`Removed ${removed} old ${queue.name} jobs (keeping ${keep} completed and ${keep} failed)`);
}

/**
 * Removes parents still waiting on children, after the site queues were cleared at startup:
 * their children are gone, so they would wait forever.
 */
export async function removeOrphanedParents(queue: Queue) {
  const waiting = await queue.getJobs(['waiting-children']);
  for (const job of waiting) await job?.remove({ removeChildren: false }).catch(() => {});
  if (waiting.length) log.info(`Removed ${waiting.length} ${queue.name} jobs whose site jobs were cleared`);
}

/** Queues reused by id lookups (one Queue object per name, not one per lookup) */
const queueCache = new Map<string, Queue>();
export function queueByName(name: string) {
  let queue = queueCache.get(name);
  if (!queue) {
    queue = new Queue(name, { connection });
    queueCache.set(name, queue);
  }
  return queue;
}
onShutdown('lookup queues', () => Promise.all([...queueCache.values()].map((q) => q.close())));
