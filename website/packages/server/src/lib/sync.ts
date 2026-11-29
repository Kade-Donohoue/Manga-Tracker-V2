import { inArray, sql } from 'drizzle-orm';
import type { createDb } from '@/db';
import { userData, userSync } from '@/db/schema';
import { chunkArray } from '@/utils';
import type { RequestLog } from '@/lib/logger';

type Db = ReturnType<typeof createDb>;

export const SYNC_SCOPES = ['manga', 'categories', 'friends'] as const;
export type SyncScope = (typeof SYNC_SCOPES)[number];

/**
 * Marks areas of these users' data as changed, so their open clients refetch them on the next
 * GET /api/sync poll. Never throws: a failed bump only delays the refresh until the client's own
 * staleTime runs out, which isn't worth failing the request that made the change.
 */
export async function bumpSync(
  db: Db,
  userIds: (string | null | undefined)[],
  scopes: SyncScope | SyncScope[],
  log?: RequestLog
) {
  const ids = [...new Set(userIds.filter((id): id is string => !!id))];
  const scopeList = Array.isArray(scopes) ? scopes : [scopes];
  if (ids.length === 0 || scopeList.length === 0) return;

  const now = Date.now();
  const rows = ids.flatMap((userID) =>
    scopeList.map((scope) => ({ userID, scope, updatedAt: now }))
  );

  try {
    // 3 bound values per row; D1 allows 100 per statement
    for (const chunk of chunkArray(rows, 30)) {
      await db
        .insert(userSync)
        .values(chunk)
        .onConflictDoUpdate({
          target: [userSync.userID, userSync.scope],
          set: { updatedAt: sql`excluded.updatedAt` },
        });
    }
  } catch (err) {
    log?.warn('bumpSync failed', { scopes: scopeList, users: ids.length, error: String(err) });
  }
}

/** bumpSync for everyone tracking any of these manga (e.g. after their chapter lists changed). */
export async function bumpSyncForReaders(
  db: Db,
  mangaIds: string[],
  scope: SyncScope,
  log?: RequestLog
) {
  if (mangaIds.length === 0) return;
  try {
    const readers = new Set<string>();
    for (const ids of chunkArray([...new Set(mangaIds)], 90)) {
      const rows = await db
        .selectDistinct({ userID: userData.userID })
        .from(userData)
        .where(inArray(userData.mangaId, ids))
        .all();
      for (const r of rows) readers.add(r.userID);
    }
    await bumpSync(db, [...readers], scope, log);
  } catch (err) {
    log?.warn('bumpSyncForReaders failed', { mangaIds: mangaIds.length, error: String(err) });
  }
}
