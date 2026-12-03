import { FlowProducer, Job, Queue, Worker, getNextMillis } from 'bullmq';
import { SCRAPE_BACKOFF, USER_SCRAPE_BACKOFF } from './jobs';
import { onShutdown, registerWorker } from './lifecycle';
import { resolveSiteForUrl, sites } from './sites';
import { connection } from './redis';
import { autoUpdateSchedule, settings } from './settings';
import { gzipSync } from 'zlib';
import { createJobLogger, getJobByFullId, sendNotif } from './util';
import { oldMangaData, updateWebsiteJob } from './types';
import {
  ChapterUpdate,
  coverHash,
  diffChapters,
  extendChapterHash,
  GZIP_UPDATE_BODY,
  parseCoverHashes,
  placeCover,
  toBuffer,
} from './hashing';
import { createLogger } from './logger';

/** Console logger; `log` inside the worker is the job's own log */
const logger = createLogger('auto-update');

const flowProducer = new FlowProducer({
  connection,
});


/** Parent jobs of auto updates and admin refetches (the 'auto-update' worker below). */
export const updateParentQueue = new Queue('auto-update', { connection });

// ---- Starting runs: a BullMQ job scheduler and manual triggers ------------------------------
//
// Runs aren't started by a timer in this process. A job scheduler (stored in Redis) adds a small
// trigger job to 'auto-update-trigger' every intervalMs; manual runs (POST /autoUpdate) and the
// startup run add one too. One worker takes them one at a time and starts the run, so the
// schedule survives restarts, shows on the board, and two triggers can't start two runs at once.

const SCHEDULER_ID = 'auto-update';
const TRIGGER_RETENTION = { removeOnComplete: { count: 50 }, removeOnFail: { count: 50 } };
export const triggerQueue = new Queue('auto-update-trigger', { connection });

/** Options for one run. Scheduled and startup runs use none; the admin panel can set any. */
export type UpdateRunOptions = {
  reason: 'schedule' | 'startup' | 'manual';
  /** Fetch every cover, with description, authors and alt titles (normally weekly per manga) */
  covers?: boolean;
  /** Walk every chapter list in full (Comix normally stops at the first known chapter) */
  fullChapterLists?: boolean;
  /** Send every chapter list to the website in full, replacing what's stored (repairs) */
  resendChapters?: boolean;
  /** Send every manga to the website, even with nothing new */
  sendUnchanged?: boolean;
  /** Let this run change source/sourceId; default autoUpdate.updateSourceIds */
  updateSourceIds?: boolean;
  /** Only manga on these sites (site names, as in GET /autoUpdate/status); default all */
  sites?: string[];
};

export async function startAutoUpdate() {
  const { repeat, runAtStart } = settings.autoUpdate;
  if (repeat) {
    // A cron pattern, so runs land on the clock however Kumo was restarted. Upserting replaces
    // the stored schedule (an older interval-based one included); a pattern never runs at once.
    const { pattern, tz } = autoUpdateSchedule();
    await triggerQueue.upsertJobScheduler(
      SCHEDULER_ID,
      { pattern, tz },
      { name: 'Scheduled auto update', data: { reason: 'schedule' }, opts: TRIGGER_RETENTION }
    );
    const next = (await triggerQueue.getJobScheduler(SCHEDULER_ID))?.next;
    logger.info(`Auto updates scheduled: "${pattern}" (${tz})` + (next ? `, next at ${new Date(next).toLocaleString()}` : ''));
  } else {
    await triggerQueue.removeJobScheduler(SCHEDULER_ID);
    logger.info('Auto updates not scheduled (autoUpdate.repeat is off)');
  }
  // Its own run, separate from the schedule: a restart just before a scheduled run means two
  // runs close together (the scheduled one is skipped if this is still going)
  if (runAtStart) await triggerQueue.add('Startup auto update', { reason: 'startup' }, TRIGGER_RETENTION);
}

/** Time between the next two scheduled runs (for "every 2 h" in the admin panel) */
function scheduleGapMs(pattern: string, tz: string) {
  try {
    const first = getNextMillis(Date.now(), { pattern, tz });
    const second = first !== undefined ? getNextMillis(first, { pattern, tz }) : undefined;
    return first !== undefined && second !== undefined ? second - first : null;
  } catch {
    return null;
  }
}

/** Queue a manual run; refused while a run is running or about to start. */
export async function requestUpdateRun(options: Omit<UpdateRunOptions, 'reason'>) {
  const running = await currentRun();
  if (running) return { ok: false as const, error: 'An auto update is already running', running };
  if ((await triggerQueue.getJobCountByTypes('waiting', 'active', 'prioritized')) > 0)
    return { ok: false as const, error: 'An auto update is already starting' };

  const unknown = (options.sites ?? []).filter((name) => !sites.some((s) => s.name === name));
  if (unknown.length) return { ok: false as const, error: `Unknown or disabled sites: ${unknown.join(', ')}` };

  const job = await triggerQueue.add('Manual auto update', { ...options, reason: 'manual' }, TRIGGER_RETENTION);
  logger.info(`Manual auto update requested (${describeOptions(options) || 'default options'})`);
  return { ok: true as const, triggerId: job.id };
}

registerWorker(
  new Worker(
    triggerQueue.name,
    async (job: Job<UpdateRunOptions>) => {
      const result = await updateAllManga(job.data);
      if (result.ok === false) await job.log(result.error);
      return result;
    },
    { connection, concurrency: 1 }
  )
);

function describeOptions(o: Omit<UpdateRunOptions, 'reason'>) {
  return [
    o.covers && 'covers & details',
    o.fullChapterLists && 'whole chapter lists',
    o.resendChapters && 'resend chapter lists',
    o.sendUnchanged && 'send unchanged',
    o.updateSourceIds !== undefined && `source id changes ${o.updateSourceIds ? 'on' : 'off'}`,
    o.sites?.length && `only ${o.sites.join(', ')}`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** Auto-update runs (not admin refetches, which share the queue and set data.force) */
const isRun = (job: Job | undefined): job is Job => !!job && job.data?.force !== true;

/**
 * The run in progress, with progress: waiting on its manga, or (`saving`) all scraped and its
 * parent sending the results and covers to the website. Both count, so a new run can't start
 * while the last one is still saving.
 */
export async function currentRun() {
  const [waiting, active] = await Promise.all([
    updateParentQueue.getJobs(['waiting-children']),
    updateParentQueue.getJobs(['active']),
  ]);
  const saving = active.find(isRun);
  const job = waiting.find(isRun) ?? saving;
  if (!job) return null;
  const total = job.data.total ?? 0;
  const deps = saving ? null : await job.getDependenciesCount({ processed: true, unprocessed: true });
  return {
    id: job.id,
    name: job.name,
    startedAt: job.timestamp,
    options: job.data.options ?? {},
    total,
    // Scrapes that failed are dropped from the parent, so while saving, "done" is everything
    done: deps ? (deps.processed ?? 0) : total,
    remaining: deps ? (deps.unprocessed ?? 0) : 0,
    saving: !!saving,
  };
}

/** State for the admin panel: the running run, the last finished one, and the next scheduled one */
export async function getAutoUpdateStatus() {
  const [running, recent, scheduler, starting] = await Promise.all([
    currentRun(),
    updateParentQueue.getJobs(['completed', 'failed'], 0, 20),
    triggerQueue.getJobScheduler(SCHEDULER_ID),
    triggerQueue.getJobCountByTypes('waiting', 'active', 'prioritized'),
  ]);
  const last = recent.filter(isRun).sort((a, b) => (b.finishedOn ?? Infinity) - (a.finishedOn ?? Infinity))[0];
  const lastState = last ? await last.getState() : null;
  return {
    running,
    starting: !running && starting > 0,
    last: last
      ? {
          id: last.id,
          name: last.name,
          state: lastState,
          startedAt: last.timestamp,
          finishedOn: last.finishedOn ?? null,
          options: last.data.options ?? {},
          result: last.returnvalue ?? null,
          error: last.failedReason || null,
        }
      : null,
    schedule: {
      repeat: settings.autoUpdate.repeat,
      pattern: scheduler?.pattern ?? null,
      timezone: scheduler?.tz ?? null,
      // Gap between the next two runs (a pattern can have uneven gaps; this is the next one)
      intervalMs: scheduler?.pattern ? scheduleGapMs(scheduler.pattern, scheduler.tz ?? autoUpdateSchedule().tz) : null,
      next: scheduler?.next ?? null,
    },
    sites: sites.map((s) => s.name),
    defaults: {
      updateSourceIds: settings.autoUpdate.updateSourceIds,
      checkCoversEveryRun: settings.autoUpdate.checkCoversEveryRun,
      sendUnchangedManga: settings.autoUpdate.sendUnchangedManga,
    },
  };
}

/** Parents hold every child's result (covers included) until they're removed, so keep few */
const UPDATE_RUN_RETENTION = {
  removeOnComplete: { count: settings.queue.keepUpdateRuns },
  removeOnFail: { count: settings.queue.keepUpdateRuns },
};

onShutdown('auto-update queues', () =>
  Promise.all([flowProducer.close(), updateParentQueue.close(), triggerQueue.close()])
);

export type RefetchRequest = {
  mangaId: string;
  /** First chapter URL to scrape from (urlBase + first slug, as corrected by an admin) */
  url: string;
  mangaName: string;
  /** Length of the stored chapter list, to count new chapters (a refetch always sends the list) */
  oldChapterCount: number;
  oldChapterHash: string | null;
  /** Stored covers as "index:hash" pairs, so a refetched cover that's new is kept as a new one */
  coverHashes?: string | null;
  specialFetchData?: any;
  /**
   * Scrape only: hold the result instead of saving it, so the admin can check it first. The
   * job's result then carries the scraped data; applyRefetchPreview saves it.
   */
  preview?: boolean;
};

/**
 * Full refetch of one manga, started from the admin page: re-scrapes the chapter list and cover
 * from `url`, and always writes the result (including sourceId/source, which change when a site
 * re-ids a manga). Reuses the auto-update pipeline; returns the parent job id for status checks.
 */
export async function refetchManga(req: RefetchRequest) {
  const siteResult = resolveSiteForUrl(req.url);
  if (siteResult.ok === false) {
    // A hostname mismatch only names whichever site was checked; say what it means instead
    const reason = siteResult.error.reason;
    return {
      ok: false as const,
      error: reason.startsWith('Hostname') ? 'No supported site matches this URL' : reason,
    };
  }

  const site = siteResult.site;
  const flow = await flowProducer.add({
    name: `Admin Refetch${req.preview ? ' (preview)' : ''}: ${req.mangaName || req.mangaId}`,
    queueName: 'auto-update',
    data: {
      total: 1,
      force: true,
      updateStaticValues: true,
      mangaId: req.mangaId,
      preview: req.preview === true,
    },
    opts: UPDATE_RUN_RETENTION,
    children: [
      {
        name: `Admin Refetch: ${req.mangaId}`,
        queueName: site.queue.name,
        data: {
          type: site.name,
          url: req.url,
          mangaId: req.mangaId,
          getIcon: true,
          update: true,
          chapterCount: req.oldChapterCount,
          chapterHash: req.oldChapterHash,
          coverHashes: req.coverHashes ?? null,
          maxSavedAt: '',
          specialFetchData: req.specialFetchData,
          mangaName: req.mangaName,
        },
        opts: {
          priority: 1,
          failParentOnFailure: false,
          // Keep the failure so the parent can report why (removeDependencyOnFailure drops it)
          ignoreDependencyOnFailure: true,
          attempts: 2,
          backoff: USER_SCRAPE_BACKOFF,
        },
      },
    ],
  });

  return { ok: true as const, jobId: flow.job.id as string, site: site.name, preview: req.preview === true };
}

/** State of a refetch started with refetchManga. */
export async function getRefetchStatus(jobId: string) {
  const job = await updateParentQueue.getJob(jobId);
  if (!job) return { state: 'unknown' as const };

  const state = await job.getState();
  if (state === 'completed') return { state, result: job.returnvalue };
  if (state === 'failed') return { state, error: job.failedReason || 'Refetch failed' };
  return { state: 'processing' as const, detail: state };
}

// ---- Saving to the website (auto updates, refetches and applied previews) --------------------

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

/** POST an update body (JSON, gzipped when GZIP_UPDATE_BODY) to the website's updateManga. */
function postUpdate(body: string | Buffer) {
  return fetchWithTimeout(`${settings.website.url}/api/serverReq/data/updateManga`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(GZIP_UPDATE_BODY && { 'Content-Encoding': 'gzip' }),
      'x-api-key': settings.website.apiKey,
    },
    body: body as BodyInit,
  });
}

/** Upload one cover; returns why it failed, or null when saved. */
async function uploadCover(
  mangaId: string,
  img: { image: Buffer; index: number; hash: string }
): Promise<string | null> {
  try {
    const resp = await fetchWithTimeout(`${settings.website.url}/api/serverReq/data/saveCoverImage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': settings.website.apiKey },
      body: JSON.stringify({
        // base64: a JSON-encoded Buffer is a number array several times the size
        img: img.image.toString('base64'),
        index: img.index,
        mangaId,
        hash: img.hash,
      }),
    });
    return resp.ok ? null : `${resp.status} ${resp.statusText}`;
  } catch (err) {
    logger.warn(`Cover upload failed for ${mangaId} (index ${img.index}):`, err);
    return String((err as Error)?.message ?? err);
  }
}

// ---- Refetch previews ----------------------------------------------------------------------------

/** How long a previewed refetch can still be applied */
const PREVIEW_TTL_S = 60 * 60;
const previewKey = (jobId: string) => `refetchPreview:${jobId}`;

/** A previewed refetch, held in Redis until applied: the updateManga body and its new covers. */
type HeldRefetch = {
  body: string;
  images: { mangaId: string; index: number; hash: string; image: string }[];
};

export type ApplyResult =
  | {
      ok: true;
      server: {
        chaptersWritten?: number;
        newChapters?: number;
        chapterConflicts?: string[];
        sourceIdConflicts?: { mangaId: string; mangaName: string; wanted: string; kept: string }[];
        missing?: string[];
      };
      savedImageCount: number;
      failedImageCount: number;
    }
  | { ok: false; status: 404 | 502; error: string };

/**
 * Save a refetch previewed with refetchManga({ preview: true }): exactly what was scraped, with no
 * second scrape. A preview applies once; if the website refuses it, it can be applied again.
 */
export async function applyRefetchPreview(jobId: string): Promise<ApplyResult> {
  const key = previewKey(jobId);
  const raw = await connection.getdel(key);
  if (!raw) {
    return {
      ok: false,
      status: 404,
      error: 'This preview has expired or was already applied; preview the refetch again',
    };
  }
  const held = JSON.parse(raw) as HeldRefetch;

  let resp: Response;
  try {
    resp = await postUpdate(GZIP_UPDATE_BODY ? gzipSync(held.body) : held.body);
  } catch (err) {
    await connection.set(key, raw, 'EX', PREVIEW_TTL_S);
    return { ok: false, status: 502, error: `The website is unreachable: ${(err as Error).message}` };
  }
  if (!resp.ok) {
    await connection.set(key, raw, 'EX', PREVIEW_TTL_S);
    const text = await resp.text();
    let reason = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text) as { cause?: string; message?: string };
      reason = parsed.cause || parsed.message?.slice(0, 300) || reason;
    } catch {}
    logger.error(`Applying refetch preview ${jobId} failed (${resp.status}):`, reason);
    return { ok: false, status: 502, error: `Saving failed (${resp.status}): ${reason}` };
  }
  const server = (await resp.json().catch(() => ({}))) as Extract<ApplyResult, { ok: true }>['server'];

  let savedImageCount = 0;
  let failedImageCount = 0;
  for (const img of held.images) {
    const failure = await uploadCover(img.mangaId, {
      image: Buffer.from(img.image, 'base64'),
      index: img.index,
      hash: img.hash,
    });
    if (failure) failedImageCount++;
    else savedImageCount++;
  }

  logger.info(`Refetch preview ${jobId} applied (${savedImageCount} covers saved)`);
  return { ok: true, server, savedImageCount, failedImageCount };
}

type RunStart = { ok: true; runId: string; total: number } | { ok: false; error: string };

async function updateAllManga(options: UpdateRunOptions): Promise<RunStart> {
  const { reason, ...runOptions } = options;
  const date = new Date();

  const formattedTime = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);

  // Never two runs at once: the same manga would be scraped twice. A scheduled run that comes
  // round while the last is still going is skipped (and reported); a manual one is refused.
  const running = await currentRun();
  if (running) {
    const msg = `Auto update skipped (${reason}): the last one is still running (${running.done}/${running.total} done)`;
    logger.warn(`${msg}; if this keeps happening, raise autoUpdate.intervalMs`);
    if (reason === 'schedule') sendNotif('Auto update skipped', `${msg}. Consider raising autoUpdate.intervalMs.`);
    return { ok: false, error: msg };
  }

  const described = describeOptions(runOptions);
  logger.info(`Auto update starting (${formattedTime}, ${reason}${described ? `: ${described}` : ''})`);

  try {
    // compact: chapter list length and hash instead of the lists themselves
    const resp = await fetch(`${settings.website.url}/api/serverReq/data/getAllManga?compact=1`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': settings.website.apiKey,
      },
    });

    logger.debug(`getAllManga responded ${resp.status} ${resp.statusText}`);

    if (resp.status != 200) {
      if (settings.notifications.mangaListFetchFailure) {
        await sendNotif(
          'Failed to get update Data!',
          `Encountered Error ${resp.status}:${resp.statusText}, Check Kumo logs!`
        );
      }

      const error = `Could not get the manga list from the website: ${resp.status} ${resp.statusText}`;
      logger.error(error);
      return { ok: false, error };
    }

    const oldData: oldMangaData[] = (await resp.json()).data;

    logger.info(`Got ${oldData.length} manga from the website`);

    const children = [];

    for (const oldManga of oldData) {
      logger.debug('Manga to update:', oldManga);

      const firstChapUrl = oldManga.urlBase + (oldManga.firstSlug ?? '').trim();

      const siteResults = resolveSiteForUrl(firstChapUrl);

      logger.debug(`Site for ${firstChapUrl}:`, siteResults.ok === true ? siteResults.site.name : siteResults.error);

      if (siteResults.ok === false) {
        logger.warn(`Skipping ${oldManga.mangaName || oldManga.mangaId} (${firstChapUrl}): ${siteResults.error.reason}`);
        continue;
      }

      const site = siteResults.site;
      if (runOptions.sites?.length && !runOptions.sites.includes(site.name)) continue;

      children.push({
        name: `AutoUpdate: ${oldManga.mangaId}`,
        queueName: site.queue.name,
        data: {
          type: site.name,
          url: firstChapUrl,
          mangaId: oldManga.mangaId,
          getIcon: settings.autoUpdate.checkCoversEveryRun || !!runOptions.covers,
          // Comix: skip its shortcuts and walk the whole list
          noShortcuts: !!runOptions.fullChapterLists,
          update: true,
          chapterCount: oldManga.chapterCount ?? 0,
          // No stored hash = the list doesn't match, so it's sent to the website in full
          chapterHash: runOptions.resendChapters ? null : (oldManga.chapterHash ?? null),
          coverHashes: oldManga.coverHashes ?? null,
          slugTail: oldManga.slugTail ?? null,
          textTail: oldManga.textTail ?? null,
          chaptersCheckedAt: oldManga.chaptersCheckedAt ?? null,
          // Scrapers re-check the cover once this is COVER_CHECK_DAYS old
          maxSavedAt: oldManga.coverCheckedAt ?? oldManga.maxSavedAt ?? '',
          specialFetchData: oldManga.specialFetchData,
          mangaName: oldManga.mangaName,
        },
        opts: {
          priority: 10,
          // Retention comes from the site worker (SITE_JOB_RETENTION): by age, since this run's
          // parent reads every child job when it runs
          failParentOnFailure: false,
          removeDependencyOnFailure: true,
          attempts: 3,
          backoff: SCRAPE_BACKOFF,
        },
      });
    }


    const flow = await flowProducer.add({
      name: `Auto Update at ${formattedTime}` + (reason === 'manual' ? ` (manual${described ? `: ${described}` : ''})` : ''),
      queueName: 'auto-update',
      data: {
        total: children.length,
        reason,
        options: runOptions,
        sendUnchanged: !!runOptions.sendUnchanged,
        // undefined = autoUpdate.updateSourceIds (read in the worker below)
        updateStaticValues: runOptions.updateSourceIds,
      },
      opts: {
        ...UPDATE_RUN_RETENTION,
        removeDependencyOnFailure: true,
      },
      children,
    });

    logger.info(`Auto update queued: ${children.length} manga`);
    return { ok: true, runId: flow.job.id as string, total: children.length };
  } catch (err) {
    logger.error('Auto update could not start:', err);
    return { ok: false, error: `Auto update could not start: ${(err as Error).message ?? err}` };
  }
}

registerWorker(new Worker(
  'auto-update',
  async (job: Job) => {
    const startTime = Date.now();

    /*
     * Write a message to the BullMQ job log.
     * These messages are visible in Bull Board under the job's Logs tab.
     */
    const log = createJobLogger(job);

    const updateProgress = async (data: any) => {
      await job.updateProgress({
        ...data,
        timestamp: Date.now(),
        elapsedMs: Date.now() - startTime,
      });
    };

    await log(`Batch started: ${job.data.total} manga`);

    await updateProgress({
      stage: 'fetching_children',
      progress: 0,
    });

    await log('Waiting for child jobs to finish...');

    const childrenResults = await job.getChildrenValues();

    await log(
      `Retrieved ${Object.keys(childrenResults).length}/${job.data.total} child job results`
    );

    const results = (
      await Promise.all(
        Object.entries(childrenResults).map(async ([jobId]) => {
          return await getJobByFullId(jobId);
        })
      )
    ).filter((job): job is updateWebsiteJob => job !== undefined);

    const totalFailedCount = job.data.total - results.length;

    // Admin refetch (refetchManga): one manga, so a failed scrape fails the whole job with its reason
    const force: boolean = job.data.force === true;
    if (force && results.length === 0) {
      const failures = await job.getIgnoredChildrenFailures();
      const reason = Object.values(failures)[0] || 'Fetching the manga failed';
      await log(`Refetch failed: ${reason}`);
      throw new Error(String(reason).replace(/^Error:\s*/, '').replace(/^Manga:\s*/, ''));
    }

    await log(`Child jobs complete: ${results.length} successful, ${totalFailedCount} failed`);

    await updateProgress({
      stage: 'processing_results',
      progress: 15,
    });

    /*
     * Summarize failures
     */
    if (totalFailedCount > 0) {
      const failures = await job.getIgnoredChildrenFailures();

      const queueCounts: Record<string, number> = {};

      for (const childJobId of Object.keys(failures)) {
        const childJob = await getJobByFullId(childJobId);

        if (!childJob) continue;

        const queueName = childJob.queueName ?? 'unknown';

        queueCounts[queueName] = (queueCounts[queueName] ?? 0) + 1;
      }

      const title = `Jobs: ${totalFailedCount}/${job.data.total} failed`;

      const body = Object.entries(queueCounts)
        .map(([queue, count]) => `${queue}: ${count}`)
        .join('\n');

      logger.warn(title, queueCounts);

      await log(`Failures: ${totalFailedCount}/${job.data.total} child jobs failed`);

      for (const [queue, count] of Object.entries(queueCounts)) {
        await log(`  ${queue}: ${count} failed`);
      }

      await sendNotif(title, body);
    } else {
      await log('All child jobs completed successfully');
    }

    let totalNewChapters = 0;
    const modeCounts = { unchanged: 0, append: 0, full: 0 };

    // Lists the scrapers confirmed current, so Comix can skip unchanged ones next run
    const chaptersChecked: string[] = [];

    const updateData = results.map(({ returnvalue: { images, ...rest }, data }) => {
      const { chapters, newChapterCount } = ((): {
        chapters: ChapterUpdate;
        newChapterCount: number | undefined;
      } => {
        const result = rest.chapterResult;
        if (!result) {
          return diffChapters(
            rest,
            { chapterCount: data.chapterCount ?? 0, chapterHash: data.chapterHash ?? null },
            force
          );
        }
        if (result.kind === 'unchanged') return { chapters: { mode: 'unchanged' }, newChapterCount: 0 };
        // The scraper only takes the fast path with a chained hash, so this always extends
        const hash = extendChapterHash(data.chapterHash ?? null, result.slugs, result.texts);
        if (!hash || !data.chapterHash) {
          rest.chaptersChecked = false;
          return { chapters: { mode: 'unchanged' }, newChapterCount: 0 };
        }
        return {
          chapters: {
            mode: 'append',
            baseHash: data.chapterHash,
            hash,
            slugs: result.slugs.join(','),
            texts: result.texts.join(','),
          },
          newChapterCount: result.slugs.length,
        };
      })();
      if (rest.chaptersChecked) chaptersChecked.push(data.mangaId);
      modeCounts[chapters.mode]++;
      // For a changed list the website counts them; this total is then a lower bound
      totalNewChapters += newChapterCount ?? 0;

      const { slugList, chapterTextList, chapterResult, chaptersChecked: _checked, ...meta } = rest;
      return {
        ...meta,
        mangaId: data.mangaId,
        chapters,
        newChapterCount,
        // Author/description are only re-scraped alongside the cover, so a checked cover
        // is reason enough to send this manga even without new chapters.
        coverChecked: (images?.length ?? 0) > 0,
      };
    });

    // Covers: hash each fetched one and keep it only if it differs from every stored cover,
    // as a new index so the old covers stay available
    const imageData: { mangaId: string; images: { image: Buffer; index: number; hash: string }[] }[] =
      [];
    let unchangedCovers = 0;
    for (const { returnvalue, data } of results) {
      const stored = parseCoverHashes(data.coverHashes);
      const images: { image: Buffer; index: number; hash: string }[] = [];
      for (const img of returnvalue.images ?? []) {
        try {
          const image = toBuffer(img.image);
          const hash = await coverHash(image);
          const place = placeCover(hash, stored);
          if (!place) {
            unchangedCovers++;
            continue;
          }
          if (place.reason === 'new cover') {
            await log(`New cover for ${data.mangaName || data.mangaId}: saving as index ${place.index}`);
          }
          images.push({ image, index: place.index, hash });
          // A second image in the same result must not land on the same index
          stored.push({ index: place.index, hash });
        } catch (err) {
          await log(`Could not hash cover for ${data.mangaId}: ${err}`);
        }
      }
      imageData.push({ mangaId: data.mangaId, images });
    }

    const updatesWithNewChapters = updateData.filter(
      (d) =>
        force ||
        settings.autoUpdate.sendUnchangedManga ||
        job.data.sendUnchanged === true ||
        d.chapters.mode !== 'unchanged' ||
        d.coverChecked
    );

    await log(
      `Chapter lists: ${modeCounts.unchanged} unchanged, ${modeCounts.append} appended, ` +
        `${modeCounts.full} sent in full; covers: ${unchangedCovers} unchanged`
    );

    await log(`Processed results: ${updatesWithNewChapters.length} manga need database updates`);

    await log(`Detected ${totalNewChapters} new chapters in appended lists`);

    await updateProgress({
      stage: 'sending_updates',
      progress: 30,
    });

    const json = JSON.stringify({
      newData: updatesWithNewChapters,
      chaptersChecked,
      updateStaticValues: job.data.updateStaticValues ?? settings.autoUpdate.updateSourceIds,
    });

    // Admin preview: hold everything for applyRefetchPreview and report what was scraped
    if (job.data.preview === true) {
      const held: HeldRefetch = {
        body: json,
        images: imageData.flatMap((m) =>
          m.images.map((img) => ({
            mangaId: m.mangaId,
            index: img.index,
            hash: img.hash,
            image: img.image.toString('base64'),
          }))
        ),
      };
      await connection.set(previewKey(job.id!), JSON.stringify(held), 'EX', PREVIEW_TTL_S);
      await log(
        `Preview held for ${PREVIEW_TTL_S / 60} minutes: ${held.images.length} new covers, nothing saved`
      );
      await updateProgress({ stage: 'done', progress: 100 });
      return {
        preview: true,
        manga: updatesWithNewChapters[0] ?? null,
        newCovers: held.images.map((img) => img.index),
        unchangedCovers,
        expiresAt: Date.now() + PREVIEW_TTL_S * 1000,
      };
    }

    /*
     * Send update data
     */
    await log(`Sending ${updatesWithNewChapters.length} manga updates to server...`);
    const body = GZIP_UPDATE_BODY ? gzipSync(json) : json;
    await log(
      `Update body: ${json.length} bytes` + (GZIP_UPDATE_BODY ? `, ${body.length} gzipped` : '')
    );

    const resp = await postUpdate(body);

    // Set when saving to the database fails; the job still uploads covers, then fails with this
    let saveError: string | null = null;

    if (!resp.ok) {
      await log(`ERROR: Failed to send update data: ${resp.status} ${resp.statusText}`);

      if (settings.notifications.updateFailure) {
        await sendNotif(`Failed to send update Data!`, `Error ${resp.status}:${resp.statusText}`);
      }

      const body = await resp.text();
      logger.error(`Saving the auto update failed (${resp.status}):`, body.slice(0, 1000));
      // The server reports the underlying database error (e.g. a constraint) as `cause`
      let reason = '';
      try {
        const parsed = JSON.parse(body) as { cause?: string; message?: string };
        reason = parsed.cause || parsed.message?.slice(0, 300) || '';
      } catch {
        reason = body.slice(0, 300);
      }
      if (reason) await log(`ERROR: Server said: ${reason}`);
      // An admin refetch that couldn't be saved has failed; say so instead of reporting success
      if (force) throw new Error(`Saving the refetched data failed (${resp.status}): ${reason}`);
      // The server saves in chunks, so earlier chunks may have been written before the failure
      saveError =
        `Saving updates to the database failed (${resp.status}): ${reason || resp.statusText}. ` +
        'Some manga in this batch may not have been saved.';
    } else {
      // Manga whose scraped sourceId belongs to another entry: almost always a duplicate that
      // needs merging. The server kept their old sourceId so the rest of the batch still saved.
      const result = (await resp.json().catch(() => ({}))) as {
        sourceIdConflicts?: { mangaId: string; mangaName: string; wanted: string; kept: string }[];
        chapterConflicts?: string[];
        missing?: string[];
        newChapters?: number;
      };
      // The server's count includes changed lists, which only it can compare
      if (result.newChapters != null) totalNewChapters = result.newChapters;
      const msg = `${updatesWithNewChapters.length}/${job.data.total} updated, ${totalNewChapters} new chapters, ${totalFailedCount} failed`;
      await log(`Database update successful: ${msg}`);
      if (result.chapterConflicts?.length) {
        await log(
          `WARNING: ${result.chapterConflicts.length} chapter lists changed on the server during ` +
            `this run and were not updated (next run catches up): ${result.chapterConflicts.join(', ')}`
        );
      }
      if (result.missing?.length) {
        await log(`Skipped ${result.missing.length} manga deleted during this run`);
      }
      const conflicts = result.sourceIdConflicts ?? [];
      for (const c of conflicts) {
        await log(
          `WARNING: "${c.mangaName}" (${c.mangaId}) scraped sourceId "${c.wanted}", which another ` +
            `manga already has; kept "${c.kept}". Likely a duplicate entry to merge.`
        );
      }
      if (conflicts.length > 0 && settings.notifications.updateFailure) {
        await sendNotif(
          `Possible duplicate manga`,
          `${conflicts.length} manga share a sourceId with another entry: ` +
            conflicts.map((c) => c.mangaName).join(', ')
        );
      }

      if (settings.notifications.updateSuccess) {
        await sendNotif(`Update Success`, msg);
      }

      logger.info(`Auto update saved: ${msg}`);
    }

    await updateProgress({
      stage: 'saving_images',
      progress: 50,
    });

    const BATCH_SIZE = 5;

    const totalImages = imageData.reduce((acc, m) => acc + m.images.length, 0);

    let processedImages = 0;
    let savedImageCount = 0;
    let failedImageCount = 0;

    const imageJobs = imageData.flatMap((manga) =>
      manga.images.map((img) => ({
        mangaId: manga.mangaId,
        img,
      }))
    );

    await log(
      totalImages > 0
        ? `Starting image uploads: ${totalImages} images, batches of ${BATCH_SIZE}`
        : 'No images need to be saved'
    );

    if (totalImages === 0) {
      if (saveError) {
        await log(`Batch FAILED: ${saveError}`);
        throw new Error(saveError);
      }
      await log('Batch complete: no images to save');

      await job.updateProgress({
        stage: 'done',
        progress: 100,
        timestamp: Date.now(),
      });

      return {
        total: results.length,
        successfulCount: results.length,
        failedCount: totalFailedCount,
        savedImageCount: 0,
        failedImageCount: 0,
      };
    }

    for (let i = 0; i < imageJobs.length; i += BATCH_SIZE) {
      const batch = imageJobs.slice(i, i + BATCH_SIZE);

      await Promise.all(
        batch.map(async ({ mangaId, img }) => {
          const failure = await uploadCover(mangaId, img);
          if (failure) {
            failedImageCount++;
            await log(`Image upload failed for manga ${mangaId}, index ${img.index}: ${failure}`);
          } else {
            savedImageCount++;
          }

          processedImages++;
        })
      );

      const imageProgress = Math.floor((processedImages / totalImages) * 100);

      await log(
        `Image batch complete: ${processedImages}/${totalImages} processed, ${savedImageCount} saved, ${failedImageCount} failed`
      );

      await job.updateProgress({
        stage: 'saving_images',
        progress: 50 + Math.floor(imageProgress / 2),
        processedImages,
        totalImages,
        savedImageCount,
        failedImageCount,
        timestamp: Date.now(),
      });
    }

    await updateProgress({
      stage: 'done',
      progress: 100,
    });

    /*
     * Final batch summary
     */
    const totalElapsedMs = Date.now() - startTime;
    const totalElapsedSeconds = (totalElapsedMs / 1000).toFixed(1);

    await log(
      `Batch completed: ${results.length} successful, ${totalFailedCount} failed, ${totalNewChapters} new chapters, ${savedImageCount} images saved, ${failedImageCount} image failures`
    );

    await log(`Total batch runtime: ${totalElapsedSeconds}s`);

    if (saveError) {
      await log(`Batch FAILED: ${saveError}`);
      throw new Error(saveError);
    }

    return {
      total: results.length,
      successfulCount: results.length,
      failedCount: totalFailedCount,
      savedImageCount,
      failedImageCount,
    };
  },
  { connection }
));

