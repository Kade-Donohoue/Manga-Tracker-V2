import { createDb } from '@/db';
import { userSync } from '@/db/schema';
import { createRouter } from '@/lib/create-app';
import { SYNC_SCOPES, type SyncScope } from '@/lib/sync';
import { requireAuth } from '@/middlewares/require-auth';
import { User } from 'better-auth';
import { eq } from 'drizzle-orm';

const syncRouter = createRouter();

syncRouter.use('*', requireAuth);

/**
 * When each area of the user's data last changed (ms since epoch, 0 = never). Clients poll this
 * and refetch the areas whose value moved. One indexed read per poll.
 */
syncRouter.get('/', async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');

  const rows = await db
    .select({ scope: userSync.scope, updatedAt: userSync.updatedAt })
    .from(userSync)
    .where(eq(userSync.userID, currentUser.id))
    .all();

  const versions = Object.fromEntries(SYNC_SCOPES.map((s) => [s, 0])) as Record<SyncScope, number>;
  for (const r of rows) versions[r.scope] = r.updatedAt;

  c.header('Cache-Control', 'no-store');
  return c.json(versions);
});

export default syncRouter;
