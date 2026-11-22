import { FlowProducer, Job, Queue, QueueEvents, Worker } from 'bullmq';
import { resolveSiteForUrl, sites } from './puppeteerScripts/sites';
import { connection } from './connections';
import config from './config.json';
import { createJobLogger, getJobByFullId, sendNotif } from './util';
import { oldMangaData, updateWebsiteJob } from './types';

const flowProducer = new FlowProducer({
  connection,
});

export const autoUpdateQueue = new Queue('bulk-parent', {
  connection,
  defaultJobOptions: {
    removeOnComplete: 36,
  },
});

export function startAutoUpdate() {
  console.log(sites.map((site) => site.name).join("','"));

  if (config.updateSettings.updateAtStart) updateAllManga();

  if (config.updateSettings.autoUpdateInfo)
    setInterval(updateAllManga, config.updateSettings.updateDelay);
}

/** Parent jobs of auto updates and admin refetches (the 'auto-update' worker below). */
export const updateParentQueue = new Queue('auto-update', { connection });

export type RefetchRequest = {
  mangaId: string;
  /** First chapter URL to scrape from (urlBase + first slug, as corrected by an admin) */
  url: string;
  mangaName: string;
  /** Current slug list, used to work out how many chapters are new */
  oldSlugList: string;
  specialFetchData?: any;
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
    name: `Admin Refetch: ${req.mangaName || req.mangaId}`,
    queueName: 'auto-update',
    data: { total: 1, force: true, updateStaticValues: true, mangaId: req.mangaId },
    opts: { removeOnComplete: 100, removeOnFail: 100 },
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
          oldSlugList: req.oldSlugList,
          coverIndexes: [],
          maxSavedAt: '',
          specialFetchData: req.specialFetchData,
          mangaName: req.mangaName,
        },
        opts: {
          priority: 1,
          removeOnComplete: 100,
          removeOnFail: 100,
          failParentOnFailure: false,
          // Keep the failure so the parent can report why (removeDependencyOnFailure drops it)
          ignoreDependencyOnFailure: true,
          attempts: 2,
        },
      },
    ],
  });

  return { ok: true as const, jobId: flow.job.id as string, site: site.name };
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

async function updateAllManga() {
  const date = new Date();

  const formattedTime = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);

  const proccessingCount = await autoUpdateQueue.getWaitingChildrenCount();

  if (proccessingCount > 0) {
    console.warn(
      `New Auto Update Starting before old finished! currently ${proccessingCount} are running`
    );

    sendNotif(
      'New Auto Update Starting before old finished!',
      `${proccessingCount} auto update are still incomplete! Consider increasing updateDelay`
    );
  }

  console.log(`Updating all manga at ${formattedTime}`);

  try {
    const resp = await fetch(`${config.serverCom.serverUrl}/api/serverReq/data/getAllManga`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.serverCom.apiKey,
      },
    });

    if (config.debug.verboseLogging) console.log(resp);

    if (resp.status != 200) {
      if (config.notif.updateFetchFailureNotif) {
        await sendNotif(
          'Failed to get update Data!',
          `Encountered Error ${resp.status}:${resp.statusText}, Check Puppeteer Logs!`
        );
      }

      return console.log('issue fetching data to update all manga:');
    }

    const oldData: oldMangaData[] = (await resp.json()).data;

    console.log(`Parsing Old Data totaling ${oldData.length} Manga!`);

    const children = [];

    for (const oldManga of oldData) {
      console.log(oldManga);

      const firstSlug = oldManga.slugList.split(',')[0].trim();
      const firstChapUrl = oldManga.urlBase + firstSlug;

      const siteResults = resolveSiteForUrl(firstChapUrl);

      console.log(siteResults);

      if (siteResults.ok === false) {
        console.warn(`[SKIPPED] ${firstChapUrl} → ${siteResults.error.reason}`);
        continue;
      }

      const site = siteResults.site;

      children.push({
        name: `AutoUpdate: ${oldManga.mangaId}`,
        queueName: site.queue.name,
        data: {
          type: site.name,
          url: firstChapUrl,
          mangaId: oldManga.mangaId,
          getIcon: config.updateSettings.refetchImgs,
          update: true,
          oldSlugList: oldManga.slugList,
          coverIndexes: oldManga.coverIndexes,
          maxSavedAt: oldManga.maxSavedAt,
          specialFetchData: oldManga.specialFetchData,
          mangaName: oldManga.mangaName,
        },
        opts: {
          priority: 10,
          removeOnComplete: false,
          removeOnFail: false,
          failParentOnFailure: false,
          removeDependencyOnFailure: true,
          attempts: 3,
        },
      });
    }

    console.log('Starting Manga!');

    await flowProducer.add({
      name: `Auto Update at ${formattedTime}`,
      queueName: 'auto-update',
      data: {
        total: children.length,
      },
      opts: {
        removeOnComplete: false,
        removeOnFail: false,
        removeDependencyOnFailure: true,
      },
      children,
    });

    console.log('Stared Fetching Manga!');
  } catch (err) {
    console.error(err);
  }
}

new Worker(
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

    const fetchWithTimeout = async (url: string, options: any = {}, timeoutMs = 15000) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      try {
        return await fetch(url, {
          ...options,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }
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

      console.warn(title, queueCounts);

      await log(`Failures: ${totalFailedCount}/${job.data.total} child jobs failed`);

      for (const [queue, count] of Object.entries(queueCounts)) {
        await log(`  ${queue}: ${count} failed`);
      }

      await sendNotif(title, body);
    } else {
      await log('All child jobs completed successfully');
    }

    let totalNewChapters = 0;

    const updateData = results.map(
      ({ returnvalue: { images, ...rest }, data: { oldSlugList, mangaId } }) => {
        const oldSlugs = oldSlugList
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

        const newSlugs = rest.slugList
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

        // A forced refetch usually follows the site re-iding the manga, so every slug looks new;
        // count by list length instead so the chapter stats aren't inflated
        const newChapterCount = force
          ? Math.max(0, newSlugs.length - oldSlugs.length)
          : newSlugs.filter((slug: string) => !oldSlugs.includes(slug)).length;

        totalNewChapters += newChapterCount;

        return {
          ...rest,
          mangaId,
          oldSlugList,
          newChapterCount,
          // Author/description are only re-scraped alongside the cover, so a fetched cover
          // is reason enough to send this manga even without new chapters.
          coverFetched: (images?.length ?? 0) > 0,
        };
      }
    );

    const imageData = results.map(({ returnvalue: { images }, data: { mangaId } }) => ({
      images,
      mangaId,
    }));

    const updatesWithNewChapters = updateData.filter(
      (d) =>
        force || config.updateSettings.forceUpdateManga || d.newChapterCount > 0 || d.coverFetched
    );

    await log(`Processed results: ${updatesWithNewChapters.length} manga need database updates`);

    await log(`Detected ${totalNewChapters} new chapters`);

    await updateProgress({
      stage: 'sending_updates',
      progress: 30,
    });

    /*
     * Send update data
     */
    await log(`Sending ${updatesWithNewChapters.length} manga updates to server...`);

    const resp = await fetchWithTimeout(
      `${config.serverCom.serverUrl}/api/serverReq/data/updateManga`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': config.serverCom.apiKey,
        },
        body: JSON.stringify({
          newData: updatesWithNewChapters,
          updateStaticValues: job.data.updateStaticValues ?? config.updateSettings.updateStaticValues,
        }),
      }
    );

    // Set when saving to the database fails; the job still uploads covers, then fails with this
    let saveError: string | null = null;

    if (!resp.ok) {
      await log(`ERROR: Failed to send update data: ${resp.status} ${resp.statusText}`);

      if (config.notif.batchFailureNotif) {
        await sendNotif(`Failed to send update Data!`, `Error ${resp.status}:${resp.statusText}`);
      }

      const body = await resp.text();
      console.warn(body);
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
      const msg = `${updatesWithNewChapters.length}/${job.data.total} updated, ${totalNewChapters} new chapters, ${totalFailedCount} failed`;

      await log(`Database update successful: ${msg}`);

      // Manga whose scraped sourceId belongs to another entry: almost always a duplicate that
      // needs merging. The server kept their old sourceId so the rest of the batch still saved.
      const result = (await resp.json().catch(() => ({}))) as {
        sourceIdConflicts?: { mangaId: string; mangaName: string; wanted: string; kept: string }[];
      };
      const conflicts = result.sourceIdConflicts ?? [];
      for (const c of conflicts) {
        await log(
          `WARNING: "${c.mangaName}" (${c.mangaId}) scraped sourceId "${c.wanted}", which another ` +
            `manga already has; kept "${c.kept}". Likely a duplicate entry to merge.`
        );
      }
      if (conflicts.length > 0 && config.notif.batchFailureNotif) {
        await sendNotif(
          `Possible duplicate manga`,
          `${conflicts.length} manga share a sourceId with another entry: ` +
            conflicts.map((c) => c.mangaName).join(', ')
        );
      }

      if (config.notif.batchSuccessNotif) {
        await sendNotif(`Update Success`, msg);
      }

      console.log(msg);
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
          try {
            const controller = new AbortController();

            const timeout = setTimeout(() => controller.abort(), 15000);

            const resp = await fetch(
              `${config.serverCom.serverUrl}/api/serverReq/data/saveCoverImage`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-api-key': config.serverCom.apiKey,
                },
                body: JSON.stringify({
                  img: img.image,
                  index: img.index,
                  mangaId,
                }),
                signal: controller.signal,
              }
            );

            clearTimeout(timeout);

            if (!resp.ok) {
              failedImageCount++;

              await log(
                `Image upload failed for manga ${mangaId}, index ${img.index}: ${resp.status} ${resp.statusText}`
              );
            } else {
              savedImageCount++;
            }
          } catch (err) {
            failedImageCount++;

            await log(`Image upload exception for manga ${mangaId}, index ${img.index}`);

            console.warn(`Image upload failed`, err);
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
);

const queueEvents = new QueueEvents('auto-update');

queueEvents.on('completed', handleChildDone);
queueEvents.on('failed', handleChildDone);

async function handleChildDone({ jobId }: { jobId: string }) {
  const job = await autoUpdateQueue.getJob(jobId);

  if (!job?.parentKey) return;

  const parent = await autoUpdateQueue.getJob(job.parentKey);

  if (!parent) return;

  const deps = await parent.getDependenciesCount();

  if (deps.unprocessed === 0) {
    await parent.promote();
  }
}
