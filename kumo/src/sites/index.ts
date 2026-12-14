import type { CheckResult, MangaQueueInsertResult, SiteQueue, SiteResolveResult } from '../types';

import { manganatoSite } from './manganato';
import { mangadexSite } from './mangadex';
import { asuraSite } from './asura';
import { mangafireSite } from './mangafire';
import { FlowProducer, Job, Queue, QueueEvents } from 'bullmq';
import { settings } from '../settings';
import { connection } from '../redis';
import { comixSite } from './comix';
import { mangaDotNetSite } from './mangadotnet';
import { atsumaruSite } from './atsumaru';
import { createLogger } from '../logger';
import { USER_SCRAPE_BACKOFF } from '../jobs';
import { onShutdown } from '../lifecycle';

const log = createLogger('sites');

const allSites: SiteQueue[] = [
  manganatoSite,
  mangadexSite,
  asuraSite,
  mangafireSite,
  comixSite,
  mangaDotNetSite,
  atsumaruSite,
];

export const sites = allSites.filter((s) => s.enabled);

const flowProducer = new FlowProducer({
  connection,
});

onShutdown('site queues', () => Promise.all([flowProducer.close(), ...allSites.map((site) => site.queue.close())]));

export function resolveSiteForUrl(url: string): SiteResolveResult {
  const results = sites.map((site) => ({
    site,
    result: site.check(url),
  }));

  const passed = results.filter((r) => r.result.ok);
  // Exactly one site matched
  if (passed.length === 1) {
    log.debug(`${url} -> ${passed[0].site.name}`);
    return { ok: true, site: passed[0].site };
  }

  // Multiple matches is a configuration error
  if (passed.length > 1) {
    throw new Error(`Multiple sites matched URL: ${url}`);
  }

  // No matches → choose the furthest progressed failure
  const bestFailure = results
    .map((r) => r.result)
    .filter(isCheckFailure)
    .sort((a, b) => b.stage - a.stage)[0];

  return {
    ok: false,
    error: {
      url,
      // Failing at the hostname only names whichever site was checked; say what it means
      reason: bestFailure.stage === 1 ? 'No supported site matches this URL' : bestFailure.reason,
    },
  };
}
function isCheckFailure(
  result: CheckResult
): result is { ok: false; stage: number; reason: string } {
  return result.ok === false;
}

export async function addMangaBatch(
  urlList: string[],
  parentQueue: Queue
): Promise<MangaQueueInsertResult> {
  try {
    const successes: {
      url: string;
      site: SiteQueue;
    }[] = [];

    const failures: {
      url: string;
      reason: string;
    }[] = [];

    for (const url of urlList) {
      const result = resolveSiteForUrl(url);

      if (result.ok === false) {
        failures.push(result.error);
        continue;
      }

      successes.push({ url, site: result.site });
    }

    const children = successes.map(({ url, site }) => {
      return {
        name: `User Added: ${url}`,
        queueName: site.queue.name,
        data: {
          type: site.name,
          url: url.trim(),
          getIcon: true,
          update: false,
          maxCoverIndex: -1,
          maxSavedAt: 0,
        },
        opts: {
          priority: 1,
          removeOnComplete: settings.queue.keepCompletedUserJobs,
          removeOnFail: settings.queue.keepFailedUserJobs,
          // Keep failed children (and their error) visible to the parent, which reports them
          // to the website (user.ts); removeDependencyOnFailure dropped them silently.
          ignoreDependencyOnFailure: true,
          attempts: 2,
          backoff: USER_SCRAPE_BACKOFF,
        },
      };
    });
    if (children.length > 0) {
      let jobs = await flowProducer.add({
        name: `User Batch at ${new Date().toLocaleString()}`,
        queueName: 'user-bulk',
        data: {
          total: children.length,
        },
        opts: {
          failParentOnFailure: false,
          // Holds every child's result (covers included) until removed
          removeOnComplete: { count: settings.queue.keepUserBatches },
          removeOnFail: { count: settings.queue.keepUserBatches },
          removeDependencyOnFailure: true,
        },
        children,
      });

      return {
        batchId: jobs.job.id as string,
        enqueued: (jobs.children || []).map((child) => ({
          url: child.job.data.url as string,
          fetchId: child.job.id as string,
        })),
        rejected: failures,
      };
    }
    return {
      batchId: '-1',
      enqueued: [],
      rejected: failures,
    };
  } catch (err) {
    log.error('Could not queue the added manga:', err);

    return {
      batchId: '-1',
      enqueued: [],
      rejected: [],
    };
  }
}
