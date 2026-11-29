import { createRouter } from '@/lib/create-app';

/**
 * Public routes for the browser extension. The Firefox build is unlisted on AMO: Mozilla signs
 * it, and the signed .xpi plus the updates.json its manifest's update_url points at are kept in
 * R2 under extension/firefox/ (uploaded by the extension's `pnpm release:firefox`).
 */
const extensionRouter = createRouter();

const FIREFOX_PREFIX = 'extension/firefox/';
const UPDATES_KEY = `${FIREFOX_PREFIX}updates.json`;

type UpdatesManifest = {
  addons: Record<string, { updates: { version: string; update_link: string }[] }>;
};

async function readUpdates(bucket: R2Bucket): Promise<UpdatesManifest | null> {
  const obj = await bucket.get(UPDATES_KEY);
  if (!obj) return null;
  try {
    return (await obj.json()) as UpdatesManifest;
  } catch {
    return null;
  }
}

/** Newest entry in updates.json (entries are appended in release order). */
function latestFirefox(manifest: UpdatesManifest | null) {
  const addon = manifest && Object.values(manifest.addons)[0];
  const updates = addon?.updates ?? [];
  return updates[updates.length - 1] ?? null;
}

/** Latest version per browser, for the site's install button and "update available" notice. */
extensionRouter.get('/latest', async (c) => {
  const firefox = latestFirefox(await readUpdates(c.env.IMG));
  c.header('Cache-Control', 'public, max-age=300');
  return c.json({
    chrome: c.env.EXTENSION_CHROME_VERSION ?? null,
    firefox: firefox?.version ?? null,
    firefoxUrl: firefox?.update_link ?? null,
  });
});

/** Firefox polls this (the manifest's update_url) to auto-update. */
extensionRouter.get('/firefox/updates.json', async (c) => {
  const obj = await c.env.IMG.get(UPDATES_KEY);
  if (!obj) return c.json({ addons: {} });
  return new Response(obj.body, {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
  });
});

/** Signed .xpi downloads. Only files matching the release naming are served. */
extensionRouter.get('/firefox/:file', async (c) => {
  const file = c.req.param('file');
  if (!/^tomari-[0-9][0-9.]*\.xpi$/.test(file)) return c.json({ error: 'Not found' }, 404);

  const obj = await c.env.IMG.get(`${FIREFOX_PREFIX}${file}`);
  if (!obj) return c.json({ error: 'Not found' }, 404);

  return new Response(obj.body, {
    headers: {
      // Makes Firefox offer to install it instead of downloading it
      'Content-Type': 'application/x-xpinstall',
      // A released version's file never changes (changing it would break the signature)
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
});

export default extensionRouter;
