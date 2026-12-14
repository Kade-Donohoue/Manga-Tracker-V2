/**
 * Board: an optional Bull Board dashboard for Kumo's job queues, plus two extra pages (jobs
 * sorted by run time, and every job for one manga). Runs separately from Kumo and only needs
 * read access to the same Redis; Kumo works the same with or without it.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const IORedis = require('ioredis');
const { Queue } = require('bullmq');
const { createBullBoard } = require('@bull-board/api');
const { BullMQAdapter } = require('@bull-board/api/bullMQAdapter');
const { ExpressAdapter } = require('@bull-board/express');
const { parseJsonc } = require('./jsonc');
const { createAccessCheck } = require('./auth');

const log = (...args) => console.log(new Date().toISOString(), '[board]', ...args);

// -----------------------------------------------------------------------------
// Config: config.jsonc here over the defaults. Redis comes from Kumo's config.jsonc unless set.
// -----------------------------------------------------------------------------

const DEFAULTS = {
  server: {
    // Only this machine by default: the board can retry, promote and delete jobs
    host: '127.0.0.1',
    port: 5911,
    cloudflareAccess: { teamDomain: '', audience: '' },
  },
  redis: null,
  kumoConfig: '../kumo/config.jsonc',
  queues: {
    refreshMs: 60_000,
    hide: ['bulk-parent', 'Mangapark-site'],
    readOnly: ['auto-update', 'user-bulk'],
    displayNames: {
      'auto-update': 'Auto updates & refetches',
      'auto-update-trigger': 'Auto-update schedule',
      'user-bulk': 'User adds',
      'asura-site': 'Site: Asura',
      'Atsumaru-site': 'Site: Atsumaru',
      'comix-site': 'Site: Comix',
      'Mangadex-site': 'Site: MangaDex',
      'MangaDotNet-site': 'Site: MangaDot',
      'Mangafire-site': 'Site: MangaFire',
      'Manganato-site': 'Site: MangaNato',
    },
  },
  pages: { maxJobsPerQueue: 500 },
};

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
function merge(base, over) {
  if (!isObject(base) || !isObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObject(base[k]) && isObject(v) ? merge(base[k], v) : v;
  return out;
}

function readJsonc(file) {
  if (!fs.existsSync(file)) return null;
  try {
    return parseJsonc(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    console.error(`Could not parse ${file}: ${err.message}`);
    process.exit(1);
  }
}

const config = merge(DEFAULTS, readJsonc(path.join(__dirname, 'config.jsonc')) ?? {});

function redisOptions() {
  if (config.redis) return { source: 'config.jsonc', ...config.redis };
  const kumoPath = path.resolve(__dirname, config.kumoConfig);
  const kumo = readJsonc(kumoPath);
  if (kumo?.redis) return { source: path.relative(process.cwd(), kumoPath), ...kumo.redis };
  return { source: 'defaults', host: '127.0.0.1', port: 6379 };
}

const { source: redisSource, ...redis } = redisOptions();
const connection = new IORedis({
  host: redis.host ?? '127.0.0.1',
  port: redis.port ?? 6379,
  password: redis.password || undefined,
  maxRetriesPerRequest: null,
});
// Every Queue shares this connection and adds a listener to it
connection.setMaxListeners(100);

// -----------------------------------------------------------------------------
// Queues: found in Redis (every BullMQ queue has a bull:<name>:meta key), refreshed periodically
// so a new site's queue shows up without a restart
// -----------------------------------------------------------------------------

async function discoverQueueNames() {
  const names = new Set();
  let cursor = '0';
  do {
    const [next, keys] = await connection.scan(cursor, 'MATCH', 'bull:*:meta', 'COUNT', 500);
    cursor = next;
    for (const key of keys) names.add(key.slice('bull:'.length, -':meta'.length));
  } while (cursor !== '0');
  return [...names].filter((n) => !config.queues.hide.includes(n)).sort();
}

/** Cover images inside job data / return values, shown as their size instead of the bytes */
function withoutImageBytes(value) {
  if (!Array.isArray(value?.images)) return value;
  return {
    ...value,
    images: value.images.map((img) => ({
      ...img,
      image: `[Image data: ${img.image?.data?.length ?? img.image?.length ?? 0} bytes]`,
    })),
  };
}

const queues = new Map(); // name -> Queue

function adapterFor(queue) {
  const readOnly = config.queues.readOnly.includes(queue.name);
  const adapter = new BullMQAdapter(queue, {
    readOnlyMode: readOnly,
    allowRetries: !readOnly,
    displayName: config.queues.displayNames[queue.name] ?? queue.name,
  });
  adapter.setFormatter('data', withoutImageBytes);
  adapter.setFormatter('returnValue', withoutImageBytes);
  return adapter;
}

const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/admin/queues');

const board = createBullBoard({
  queues: [],
  serverAdapter,
  options: {
    uiConfig: {
      boardTitle: 'Kumo Queues',
      hideDocsLink: true,
      miscLinks: [
        { text: 'Jobs by run time', url: '/admin/sorted-jobs' },
        { text: 'Search by manga ID', url: '/admin/search-manga' },
      ],
    },
  },
});

async function refreshQueues() {
  const names = await discoverQueueNames();
  const same = names.length === queues.size && names.every((n) => queues.has(n));
  if (same) return;

  for (const [name, queue] of queues) {
    if (!names.includes(name)) {
      queues.delete(name);
      await queue.close().catch(() => {});
    }
  }
  for (const name of names) if (!queues.has(name)) queues.set(name, new Queue(name, { connection }));

  board.replaceQueues([...queues.values()].map(adapterFor));
  log(`Queues: ${names.join(', ') || '(none yet)'}`);
}

// -----------------------------------------------------------------------------
// Custom pages and their APIs. Each queue contributes at most pages.maxJobsPerQueue jobs per
// state (newest first), so the pages stay fast however much history Redis holds.
// -----------------------------------------------------------------------------

async function newestJobs(states) {
  const limit = config.pages.maxJobsPerQueue;
  const out = [];
  for (const queue of queues.values()) {
    for (const state of states) {
      const jobs = await queue.getJobs([state], 0, limit - 1);
      for (const job of jobs) if (job) out.push({ job, state });
    }
  }
  return out;
}

const app = express();
app.disable('x-powered-by');

const access = createAccessCheck(config.server.cloudflareAccess, log);
if (access) app.use(access.middleware);

app.get('/', (req, res) => res.redirect('/admin/queues'));

app.get('/admin/sorted-jobs', (req, res) => res.sendFile(path.join(__dirname, 'public', 'sorted-jobs.html')));
app.get('/admin/search-manga', (req, res) => res.sendFile(path.join(__dirname, 'public', 'search-manga.html')));

app.get('/admin/api/sorted-jobs', async (req, res) => {
  try {
    const jobs = (await newestJobs(['completed', 'failed'])).map(({ job, state }) => ({
      id: job.id,
      queueName: job.queueName,
      name: job.name,
      data: withoutImageBytes(job.data),
      processTime: job.finishedOn && job.processedOn ? job.finishedOn - job.processedOn : null,
      processedOn: job.processedOn,
      finishedOn: job.finishedOn,
      status: state,
    }));
    // Longest first; jobs without a run time last
    jobs.sort((a, b) => (b.processTime ?? -1) - (a.processTime ?? -1));
    res.json(jobs);
  } catch (err) {
    log('Sorted jobs failed:', err);
    res.status(500).json({ error: 'Failed to fetch sorted jobs' });
  }
});

app.get('/admin/api/jobs-by-mangaId', async (req, res) => {
  const mangaId = req.query.mangaId?.toString().trim();
  if (!mangaId) return res.status(400).json({ error: 'mangaId query parameter is required' });
  try {
    const states = ['waiting', 'active', 'delayed', 'waiting-children', 'completed', 'failed'];
    const matches = (await newestJobs(states))
      .filter(({ job }) => job.data?.mangaId?.toString() === mangaId)
      .map(({ job, state }) => ({
        id: job.id,
        queueName: job.queueName,
        name: job.name,
        data: withoutImageBytes(job.data),
        status: state === 'completed' || state === 'failed' ? state : 'pending',
        processedOn: job.processedOn,
        finishedOn: job.finishedOn,
      }));
    res.json(matches);
  } catch (err) {
    log('Manga search failed:', err);
    res.status(500).json({ error: 'Failed to fetch jobs' });
  }
});

app.use('/admin/queues', serverAdapter.getRouter());

// -----------------------------------------------------------------------------
// Start / stop
// -----------------------------------------------------------------------------

let refreshTimer;
let server;

async function start() {
  log(`Redis ${connection.options.host}:${connection.options.port} (from ${redisSource})`);
  await refreshQueues();
  refreshTimer = setInterval(() => refreshQueues().catch((err) => log('Queue refresh failed:', err.message)), config.queues.refreshMs);

  if (access) {
    await access.fetchKeys().catch((err) => log('Could not fetch Cloudflare Access keys:', err.message));
    log(`Cloudflare Access JWTs required (team ${access.domain})`);
  }

  const { host, port } = config.server;
  // Express 5 passes listen errors (e.g. port in use) to this callback
  server = app.listen(port, host, (err) => {
    if (err) {
      console.error(`Board could not listen on ${host}:${port}: ${err.message}`);
      process.exit(1);
    }
    log(`Dashboard: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/admin/queues`);
  });
}

async function stop() {
  clearInterval(refreshTimer);
  server?.close();
  await Promise.allSettled([...queues.values()].map((q) => q.close()));
  await connection.quit().catch(() => {});
  process.exit(0);
}

process.on('SIGTERM', stop);
process.on('SIGINT', stop);

start().catch((err) => {
  console.error('Board failed to start:', err);
  process.exit(1);
});
