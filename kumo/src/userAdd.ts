import { app } from './app';
import { checkOpts, fetchData, getOpts } from './types';
// import './mangaGetProc';
import { settings } from './settings';
import { addMangaBatch, sites } from './sites';
import { connection } from './redis';
import { Queue, Worker, Job } from 'bullmq';
import { onShutdown, registerWorker } from './lifecycle';
import { chapterListHash, coverHash, splitList, toBuffer } from './hashing';
import { createLogger } from './logger';

/** Console logger; `log` inside the worker is the job's own log */
const logger = createLogger('user-add');

export const userQueue = new Queue('user-bulk', {
  connection,
  defaultJobOptions: {
    removeOnComplete: 50,
  },
});

/** Child job keys look like "bull:<queue>:<id>"; the website's fetch ids are the plain id. */
const fetchIdOf = (jobKey: string) => jobKey.split(':').at(-1)!;

/** User-facing reason: site scripts prefix intended messages with "Manga: ". */
const failureReason = (message: string | undefined) =>
  (message || 'Unknown error').replace(/^Error:\s*/, '').replace(/^Manga:\s*/, '').trim();

async function notifyMangaFailed(fetchId: string, reason: string) {
  return fetch(`${settings.website.url}/api/serverReq/data/userMangaFailed/${fetchId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': settings.website.apiKey,
    },
    body: JSON.stringify({ reason }),
  });
}

registerWorker(new Worker(
  userQueue.name,
  async (job: Job) => {
    const log = (msg: string) => job.log(`[user-bulk] ${msg}`);

    await log(`Started parent job ${job.id}`);

    // Completed children only; failed ones are kept separately (ignoreDependencyOnFailure)
    const childrenResults = (await job.getChildrenValues()) as Record<string, fetchData>;
    const childFailures = await job.getIgnoredChildrenFailures();

    await log(
      `Received ${Object.keys(childrenResults).length} child results, ${
        Object.keys(childFailures).length
      } failures`
    );

    type PendingSave = {
      fetchId: string;
      data: Omit<fetchData, 'images'>;
      images: fetchData['images'];
    };

    const pendingSaves: PendingSave[] = [];
    const failureRequests: Promise<Response>[] = [];

    for (const [childJobKey, failedReason] of Object.entries(childFailures)) {
      await log(`Child job ${childJobKey} failed: ${failedReason}`);
      logger.warn(`Adding a manga failed (${childJobKey}): ${failedReason}`);
      failureRequests.push(notifyMangaFailed(fetchIdOf(childJobKey), failureReason(failedReason)));
    }

    for (const [childJobId, value] of Object.entries(childrenResults)) {
      await log(`Processing child job ${childJobId}`);

      const { images, ...rest } = value;

      await log(`Child job ${childJobId} succeeded with ${images.length} images`);

      pendingSaves.push({
        fetchId: fetchIdOf(childJobId),
        data: rest,
        images,
      });
    }

    await log(`Sending ${pendingSaves.length} manga save requests`);

    const saveResults = await Promise.allSettled(
      pendingSaves.map(async (manga) => {
        try {
          const res = await fetch(`${settings.website.url}/api/serverReq/data/saveManga`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': settings.website.apiKey,
            },
            body: JSON.stringify({
              fetchId: manga.fetchId,
              newMangaData: {
                ...manga.data,
                // Lets later auto updates check the list without downloading it
                chapterHash: chapterListHash(
                  splitList(manga.data.slugList),
                  splitList(manga.data.chapterTextList)
                ),
              },
            }),
          });

          const text = await res.text();

          if (!res.ok) {
            throw new Error(`saveManga failed ${res.status}, Response: ${text}`);
          }

          let json: any;

          try {
            json = JSON.parse(text);
          } catch {
            throw new Error(`saveManga invalid JSON response: ${text}`);
          }

          const mangaId = json.mangaId;

          if (!mangaId) {
            throw new Error(`saveManga missing mangaId in response: ${text}`);
          }

          return {
            manga,
            mangaId,
            rawResponse: text,
          };
        } catch (error) {
          throw {
            manga,
            error,
          };
        }
      })
    );

    const imageRequests: Promise<Response>[] = [];

    for (const result of saveResults) {
      if (result.status === 'rejected') {
        const { manga, error } = result.reason;

        logger.error(`Saving an added manga failed (${manga.fetchId}):`, error);

        await log(
          `Save request failed for ${manga.fetchId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );

        failureRequests.push(
          notifyMangaFailed(manga.fetchId, "the manga was fetched but couldn't be saved")
        );

        continue;
      }

      const { manga, mangaId, rawResponse } = result.value;

      await log(`saveManga raw response: ${rawResponse}`);

      await log(`Saved manga ${manga.fetchId} -> mangaId=${mangaId}`);

      await log(`Queueing ${manga.images.length} image uploads for mangaId=${mangaId}`);

      for (const img of manga.images) {
        const image = toBuffer(img.image);
        // Stored with the cover so the weekly check can tell whether the site's cover changed
        const hash = await coverHash(image).catch(() => undefined);
        imageRequests.push(
          fetch(`${settings.website.url}/api/serverReq/data/saveCoverImage`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': settings.website.apiKey,
            },
            body: JSON.stringify({
              // base64: a JSON-encoded Buffer is a number array several times the size
              img: image.toString('base64'),
              index: img.index,
              mangaId,
              hash,
            }),
          })
        );
      }
    }

    await log(`Sending ${imageRequests.length} image upload requests`);

    const [imageResults, failResults] = await Promise.all([
      Promise.allSettled(imageRequests),
      Promise.allSettled(failureRequests),
    ]);

    const successfulSaves = saveResults.filter((r) => r.status === 'fulfilled').length;

    const failedSaves = saveResults.filter((r) => r.status === 'rejected').length;

    const successfulImages = imageResults.filter((r) => r.status === 'fulfilled').length;

    const failedImages = imageResults.filter((r) => r.status === 'rejected').length;

    await log(`Save requests completed. Successful=${successfulSaves}, Failed=${failedSaves}`);

    await log(`Failure notifications completed. Count=${failResults.length}`);

    await log(`Image uploads completed. Successful=${successfulImages}, Failed=${failedImages}`);

    await log(`Parent job ${job.id} completed. Saved=${successfulSaves}, Failed=${failedSaves}`);

    return {
      fetchId: job.id,
      saved: successfulSaves,
      failed: failedSaves,
    };
  },
  { connection }
));

onShutdown('user-add queue', () => userQueue.close());
