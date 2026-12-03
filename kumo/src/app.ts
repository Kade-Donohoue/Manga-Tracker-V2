import { getBrowser } from './browser';
// import './mangaGetProc';
import fastify from 'fastify';
import { describeSites, settings } from './settings';
import {
  updateParentQueue,
  getRefetchStatus,
  refetchManga,
  applyRefetchPreview,
  startAutoUpdate,
  requestUpdateRun,
  getAutoUpdateStatus,
} from './autoUpdate';
import { addMangaBatch, sites } from './sites';
import { userQueue } from './userAdd';
import { checkOpts, getOpts } from './types';
import { createLogger } from './logger';
import { initAuth, requireServerAuth } from './auth';
import { onShutdown } from './lifecycle';
import { removeOrphanedParents, trimFinished } from './jobs';

const log = createLogger('server');

export const app = fastify();
// Every route requires the website's token (and a Cloudflare Access JWT when configured).
// preValidation: the body is parsed (for the legacy `pass` field) but schemas haven't run yet,
// so an unauthenticated request gets 401 rather than a validation error.
app.addHook('preValidation', requireServerAuth);
// Stop taking requests before the queues close (registered last, so it closes first)
onShutdown('HTTP server', () => app.close());
const port = settings.server.port;
const host = settings.server.host;
app.listen({ port: port, host: host }, async function (err, address) {
  if (err) {
    log.error('Could not start the HTTP server:', err);
    process.exit(1);
  }

  if (settings.queue.clearAtStart) {
    log.info('Clearing site queues (set queue.clearAtStart to false in config.jsonc to keep them)');
    await Promise.all(sites.map((site) => site.queue.obliterate({ force: true })));
    // Runs and batches still waiting on the jobs just cleared would wait forever
    await removeOrphanedParents(updateParentQueue);
    await removeOrphanedParents(userQueue);
  }
  // Apply the retention limits now (BullMQ only trims when the next job finishes)
  await trimFinished(updateParentQueue, settings.queue.keepUpdateRuns);
  await trimFinished(userQueue, settings.queue.keepUserBatches);
  await initAuth();
  await getBrowser(); //called to initiate browser otherwise if multiple jobs run at same time multiple browsers can be opened

  await Promise.all(sites.map((site) => site.start()));
  for (const line of describeSites()) log.info(`Site ${line}`);

  try {
    await startAutoUpdate();
  } catch (err) {
    log.error('Could not set up the auto-update schedule:', err);
  }

  log.info(`Listening at ${address}`);
});

//Starts manga fetch
app.get('/getManga', getOpts, async function (req, res) {
  const { urls } = req.query as { urls: string[] };

  const queueResults = await addMangaBatch(urls, userQueue);
  res.send(queueResults);
});

// Checks manga status and returns data when done
app.get('/checkStatus/get', checkOpts, async function (req, res) {
  const { batchId } = req.query as { batchId: string };

  let parentJob = await userQueue.getJob(batchId);

  if (!parentJob) return res.status(404).send({ message: 'Batch Not Found!' });

  if (await parentJob.isCompleted()) {
    return res.status(200).send({ batchId: parentJob.id, status: 'Completed' });
  } else if (await parentJob.isFailed()) return res.status(200).send({ batchId: parentJob.id, status: 'Failed' });
  return res.status(202).send({ batchId: parentJob.id, message: 'Still Processing' });
});

// Admin: full refetch of one manga (chapter list, sourceId and cover) from a corrected URL
app.post('/refetchManga', async function (req, res) {
  const body = (req.body ?? {}) as {
    mangaId?: string;
    url?: string;
    mangaName?: string;
    oldChapterCount?: number;
    oldChapterHash?: string | null;
    coverHashes?: string | null;
    /** @deprecated Older websites send the list; only its length is used */
    oldSlugList?: string;
    specialFetchData?: any;
    /** Scrape without saving; save with POST /refetchApply */
    preview?: boolean;
  };

  if (!body.mangaId || !body.url) return res.status(400).send({ message: 'mangaId and url are required' });

  try {
    const result = await refetchManga({
      mangaId: body.mangaId,
      url: body.url,
      mangaName: body.mangaName ?? '',
      oldChapterCount:
        body.oldChapterCount ?? (body.oldSlugList ? body.oldSlugList.split(',').length : 0),
      oldChapterHash: body.oldChapterHash ?? null,
      coverHashes: body.coverHashes ?? null,
      specialFetchData: body.specialFetchData,
      preview: body.preview === true,
    });
    if (!result.ok) return res.status(400).send({ message: result.error });
    return res.send(result);
  } catch (err) {
    log.error('Could not queue a refetch:', err);
    return res.status(500).send({ message: 'Unable to queue the refetch' });
  }
});

app.get('/refetchStatus', async function (req, res) {
  const { jobId } = req.query as { jobId?: string };
  if (!jobId) return res.status(400).send({ message: 'jobId is required' });

  return res.send(await getRefetchStatus(jobId));
});

// Admin: save a refetch started with preview: true, exactly as it was scraped
app.post('/refetchApply', async function (req, res) {
  const { jobId } = (req.body ?? {}) as { jobId?: string };
  if (!jobId) return res.status(400).send({ message: 'jobId is required' });

  try {
    const result = await applyRefetchPreview(jobId);
    if (result.ok === false) return res.status(result.status).send({ message: result.error });
    return res.send(result);
  } catch (err) {
    log.error('Could not apply a refetch preview:', err);
    return res.status(500).send({ message: 'Unable to apply the refetch' });
  }
});

// Admin: start an auto update now, optionally with extra checks (see UpdateRunOptions)
app.post('/autoUpdate', async function (req, res) {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const flags = ['covers', 'fullChapterLists', 'resendChapters', 'sendUnchanged'] as const;
  for (const key of [...flags, 'updateSourceIds']) {
    if (body[key] !== undefined && typeof body[key] !== 'boolean')
      return res.status(400).send({ message: `${key} must be true or false` });
  }
  if (body.sites !== undefined && !(Array.isArray(body.sites) && body.sites.every((s) => typeof s === 'string')))
    return res.status(400).send({ message: 'sites must be a list of site names' });

  try {
    const result = await requestUpdateRun({
      ...Object.fromEntries(flags.map((k) => [k, body[k] === true])),
      updateSourceIds: body.updateSourceIds as boolean | undefined,
      sites: (body.sites as string[] | undefined)?.length ? (body.sites as string[]) : undefined,
    });
    if (result.ok === false) return res.status(409).send({ message: result.error, running: 'running' in result ? result.running : undefined });
    return res.status(202).send(result);
  } catch (err) {
    log.error('Could not queue a manual auto update:', err);
    return res.status(500).send({ message: 'Unable to start the auto update' });
  }
});

app.get('/autoUpdate/status', async function (req, res) {
  try {
    return res.send(await getAutoUpdateStatus());
  } catch (err) {
    log.error('Could not read the auto-update status:', err);
    return res.status(500).send({ message: 'Unable to read the auto-update status' });
  }
});
