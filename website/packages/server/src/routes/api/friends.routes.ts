import { createDb } from '@/db';
import { friends, mangaData, recommendations, user, userCategories, userData } from '@/db/schema';
import { createRouter } from '@/lib/create-app';
import { bumpSync } from '@/lib/sync';
import { requireAuth } from '@/middlewares/require-auth';
import {
  friendBasicSchema,
  getFriendDetailsSchema,
  recomendMangaSchema,
  sendFriendRequestSchema,
  updateFriendStatusSchema,
  updateRecomendedStatusSchema,
} from '@/schemas/zodSchemas';
import { cond, friendPairCondition, getLiveUserStats } from '@/utils';
import { getReadingStreaks } from '@/lib/userActivity';
import { trackedInSeries } from '@/lib/mangaLinks';
import { zValidator } from '@hono/zod-validator';
import { User } from 'better-auth';
import { and, eq, inArray, ne, or, sql, sum } from 'drizzle-orm';

const friendsRouter = createRouter();

/** Display names of the sites (mangaData.source) */
const SOURCE_NAMES: Record<string, string> = {
  mangadex: 'MangaDex',
  asura: 'Asura Scans',
  atsumaru: 'Atsumaru',
  comix: 'Comix',
  mangaDotNet: 'MangaDot',
  mangafire: 'MangaFire',
  manganato: 'Manganato',
};
const sourceName = (source: string) => SOURCE_NAMES[source] ?? source;

friendsRouter.use('*', requireAuth);

/** Whether a and b are friends (an accepted request either way) */
async function areFriends(db: ReturnType<typeof createDb>, a: string, b: string) {
  const row = await db
    .select({ id: friends.id })
    .from(friends)
    .where(and(friendPairCondition(a, b, friends), eq(friends.status, 'accepted')))
    .get();
  return !!row;
}

friendsRouter.post('/sendRequest', zValidator('json', sendFriendRequestSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { userName } = c.req.valid('json');

  const foundUser = await db
    .select({ userId: user.id })
    .from(user)
    .where(eq(user.name, userName))
    .get();

  if (!foundUser) return c.json({ Message: `Unable to find User ${userName}` }, 404);

  const existingFriend = await db
    .select()
    .from(friends)
    .where(friendPairCondition(currentUser.id, foundUser.userId, friends))
    .get();

  if (existingFriend)
    return c.json({ message: `Friend request Pending or friendship already exists.` }, 409);

  await db
    .insert(friends)
    .values({ senderId: currentUser.id, receiverId: foundUser.userId, status: 'pending' });

  await bumpSync(db, [currentUser.id, foundUser.userId], 'friends', c.var.log);
  return c.json({ Message: `Request Sent to ${userName}` });
});

friendsRouter.post('/getFriends', async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');

  const friendRows = await db
    .select({
      senderId: friends.senderId,
      receiverId: friends.receiverId,
      id: friends.id,
      sentAt: friends.sentAt,
      respondedAt: friends.respondedAt,
    })
    .from(friends)
    .where(
      and(
        eq(friends.status, 'accepted'),
        or(eq(friends.senderId, currentUser.id), eq(friends.receiverId, currentUser.id))
      )
    );

  const friendIds = friendRows.map((row) =>
    row.senderId === currentUser.id ? row.receiverId : row.senderId
  );

  const usersWithStats = await db
    .select({
      userID: user.id,
      userName: user.name,
      imageURL: user.image,
      createdAt: user.createdAt,

      mangaCount: sql<number>`COALESCE(COUNT(${userData.userID}), 0)`,
      chaptersRead: sql<number>`COALESCE(SUM(CAST(FLOOR(${userData.currentChap}) AS INTEGER)), 0)`,
    })
    .from(user)
    .leftJoin(userData, eq(user.id, userData.userID))
    .leftJoin(
      userCategories,
      and(
        eq(userData.userCat, userCategories.value),
        eq(userData.userID, userCategories.userID),
        eq(userCategories.public, true),
        eq(userCategories.stats, true)
      )
    )
    .where(inArray(user.id, friendIds))
    .groupBy(user.id);

  const userMap = new Map(usersWithStats.map((u) => [u.userID, u]));

  const mergedResults = friendRows.map((row) => {
    const otherId = row.senderId === currentUser.id ? row.receiverId : row.senderId;
    const u = userMap.get(otherId);

    return {
      friendId: row.id,
      sentAt: row.sentAt,
      respondedAt: row.respondedAt,
      userID: u?.userID,
      userName: u?.userName,
      imageURL: u?.imageURL,
      createdAt: u?.createdAt,
      mangaCount: u?.mangaCount ?? 0,
      chaptersRead: u?.chaptersRead ?? 0,
    };
  });

  return c.json({ message: 'Success', data: mergedResults });
});

friendsRouter.post('/getRecieved', async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');

  const incommingFriendRequests = await db
    .select({
      senderId: friends.senderId,
      receiverId: friends.receiverId,
      friendId: friends.id,
      respondedAt: friends.respondedAt,
      sentAt: friends.sentAt,
    })
    .from(friends)
    .where(and(eq(friends.status, 'pending'), eq(friends.receiverId, currentUser.id)));

  const friendIds = incommingFriendRequests.map((row) => row.senderId);

  const friendData = await db
    .select({
      userID: user.id,
      userName: user.name,
      imageUrl: user.image,
      createdAt: user.createdAt,
    })
    .from(user)
    .where(inArray(user.id, friendIds));

  const userMap = new Map(friendData.map((u) => [u.userID, u]));

  const mergedData = incommingFriendRequests.map((row) => {
    const otherId = row.senderId === currentUser.id ? row.receiverId : row.senderId;
    const u = userMap.get(otherId);

    return {
      friendId: row.friendId,
      sentAt: row.sentAt,
      respondedAt: row.respondedAt,
      userID: u?.userID,
      userName: u?.userName,
      imageURL: u?.imageUrl,
      createdAt: u?.createdAt,
    };
  });

  return c.json({ message: 'Success', data: mergedData });
});

friendsRouter.post('/getCount', async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');

  const counts = await db
    .select({
      friendCount: sum(cond(eq(friends.status, 'accepted'))),
      incomingCount: sum(
        cond(and(eq(friends.status, 'pending'), eq(friends.receiverId, currentUser.id)))
      ),
      outgoingCount: sum(
        cond(and(eq(friends.status, 'pending'), eq(friends.senderId, currentUser.id)))
      ),
    })
    .from(friends)
    .where(or(eq(friends.senderId, currentUser.id), eq(friends.receiverId, currentUser.id)));

  return c.json({ message: 'Success', data: counts[0] });
});

friendsRouter.post('/getSent', async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');

  const incommingFriendRequests = await db
    .select({
      senderId: friends.senderId,
      receiverId: friends.receiverId,
      requestId: friends.id,
      respondedAt: friends.respondedAt,
      sentAt: friends.sentAt,
    })
    .from(friends)
    .where(and(eq(friends.status, 'pending'), eq(friends.senderId, currentUser.id)));

  const friendIds = incommingFriendRequests.map((row) => row.receiverId);

  const friendData = await db
    .select({
      userID: user.id,
      userName: user.name,
      imageUrl: user.image,
      createdAt: user.createdAt,
    })
    .from(user)
    .where(inArray(user.id, friendIds));

  const userMap = new Map(friendData.map((u) => [u.userID, u]));

  const mergedData = incommingFriendRequests.map((row) => {
    const otherId = row.senderId === currentUser.id ? row.receiverId : row.senderId;
    const u = userMap.get(otherId);

    return {
      requestId: row.requestId,
      sentAt: row.sentAt,
      respondedAt: row.respondedAt,
      userID: u?.userID,
      userName: u?.userName,
      imageURL: u?.imageUrl,
      createdAt: u?.createdAt,
    };
  });

  return c.json({ message: 'Success', data: mergedData });
});

friendsRouter.post('/cancel', zValidator('json', friendBasicSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { requestId } = c.req.valid('json');

  const changed = await db
    .delete(friends)
    .where(and(eq(friends.senderId, currentUser.id), eq(friends.id, requestId)))
    .returning({ senderId: friends.senderId, receiverId: friends.receiverId });

  await bumpSync(
    db,
    changed.flatMap((r) => [r.senderId, r.receiverId]),
    'friends',
    c.var.log
  );

  return c.json({ Message: 'Success' });
});

friendsRouter.post('/remove', zValidator('json', friendBasicSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { requestId } = c.req.valid('json');

  const changed = await db
    .delete(friends)
    .where(
      and(
        or(eq(friends.senderId, currentUser.id), eq(friends.receiverId, currentUser.id)),
        eq(friends.id, requestId)
      )
    )
    .returning({ senderId: friends.senderId, receiverId: friends.receiverId });

  await bumpSync(
    db,
    changed.flatMap((r) => [r.senderId, r.receiverId]),
    'friends',
    c.var.log
  );

  return c.json({ Message: 'Success' });
});

friendsRouter.post('/updateStatus', zValidator('json', updateFriendStatusSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { requestId, newStatus } = c.req.valid('json');

  const changed = await db
    .update(friends)
    .set({ status: newStatus, respondedAt: sql`CURRENT_TIMESTAMP` })
    .where(
      and(
        or(eq(friends.senderId, currentUser.id), eq(friends.receiverId, currentUser.id)),
        eq(friends.id, requestId)
      )
    )
    .returning({ senderId: friends.senderId, receiverId: friends.receiverId });

  await bumpSync(
    db,
    changed.flatMap((r) => [r.senderId, r.receiverId]),
    'friends',
    c.var.log
  );

  return c.json({ Message: 'Success' });
});

friendsRouter.post('/recomendManga', zValidator('json', recomendMangaSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { friendId, mangaId } = c.req.valid('json');
  if (!(await areFriends(db, currentUser.id, friendId)))
    return c.json({ message: 'You can only recommend manga to friends' }, 403);

  // They already read it (on any site). Only said when it's in a public category; otherwise
  // the recommendation goes through like any other, so their private reading stays private.
  const theirs = await trackedInSeries(db, friendId, mangaId, { publicOnly: true });
  if (theirs) {
    const friend = await db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, friendId))
      .get();
    const site = theirs.mangaId === mangaId ? '' : ` (on ${sourceName(theirs.source)})`;
    return c.json({ message: `${friend?.name ?? 'They'} already reads this${site}` }, 409);
  }

  // One recommendation per manga per friend. A canceled or declined one can be sent again.
  const existing = await db
    .select({ id: recommendations.id, status: recommendations.status })
    .from(recommendations)
    .where(
      and(
        eq(recommendations.recommenderId, currentUser.id),
        eq(recommendations.receiverId, friendId),
        eq(recommendations.mangaId, mangaId)
      )
    )
    .get();
  if (existing && existing.status !== 'canceled' && existing.status !== 'declined') {
    return c.json({ message: 'Already recommended' }, 409);
  }

  if (existing) {
    await db
      .update(recommendations)
      .set({ status: 'pending', createdAt: sql`CURRENT_TIMESTAMP` })
      .where(eq(recommendations.id, existing.id));
  } else {
    await db
      .insert(recommendations)
      .values({ receiverId: friendId, recommenderId: currentUser.id, mangaId: mangaId });
  }

  await bumpSync(db, [currentUser.id, friendId], 'friends', c.var.log);

  return c.json({ Message: 'Success' });
});

friendsRouter.post(
  '/updateRecomendedStatus',
  zValidator('json', updateRecomendedStatusSchema),
  async (c) => {
    const db = createDb(c.env);
    const currentUser: User = c.get('user');
    const { requestId, newStatus } = c.req.valid('json');

    const changed = await db
      .update(recommendations)
      .set({ status: newStatus })
      .where(
        and(
          or(
            eq(recommendations.receiverId, currentUser.id),
            eq(recommendations.recommenderId, currentUser.id)
          ),
          eq(recommendations.id, requestId)
        )
      )
      .returning({
        receiverId: recommendations.receiverId,
        recommenderId: recommendations.recommenderId,
      });

    await bumpSync(
      db,
      changed.flatMap((r) => [r.receiverId, r.recommenderId]),
      'friends',
      c.var.log
    );

    return c.json({ message: 'Success' });
  }
);

friendsRouter.post('getFriendDetails', zValidator('json', getFriendDetailsSchema), async (c) => {
  const db = createDb(c.env);
  const currentUser: User = c.get('user');
  const { friendId } = c.req.valid('json');
  // Reading stats and recommendations are for friends only
  if (!(await areFriends(db, currentUser.id, friendId)))
    return c.json({ message: 'Not friends with this user' }, 403);

  const received = await db
    .select({
      id: recommendations.id,
      mangaId: recommendations.mangaId,
      status: recommendations.status,
      mangaName: mangaData.mangaName,
      urlBase: mangaData.urlBase,
      slugList: mangaData.slugList,
      chapterTextList: mangaData.chapterTextList,
    })
    .from(recommendations)
    .innerJoin(mangaData, eq(mangaData.mangaId, recommendations.mangaId))
    .where(
      and(
        eq(recommendations.receiverId, currentUser.id),
        eq(recommendations.recommenderId, friendId),
        eq(recommendations.status, 'pending')
      )
    );

  // Recommendations for a series the user already reads (on any site): shown as such, with a
  // dismiss instead of an add. The user's own data, so private entries count.
  const alreadyTracking = new Map(
    await Promise.all(
      received.map(
        async (r) => [r.id, await trackedInSeries(db, currentUser.id, r.mangaId)] as const
      )
    )
  );

  //
  // 2. Fetch recommendations SENT to the friend by the user
  //
  const sent = await db
    .select({
      id: recommendations.id,
      mangaId: recommendations.mangaId,
      status: recommendations.status,
      mangaName: mangaData.mangaName,
      urlBase: mangaData.urlBase,
      slugList: mangaData.slugList,
      chapterTextList: mangaData.chapterTextList,
    })
    .from(recommendations)
    .innerJoin(mangaData, eq(mangaData.mangaId, recommendations.mangaId))
    .where(
      and(
        eq(recommendations.receiverId, friendId),
        eq(recommendations.recommenderId, currentUser.id),
        ne(recommendations.status, 'canceled')
      )
    );

  //
  // 3. Fetch friend's live stats (replacement for huge SQL block)
  //
  const date = new Date().toISOString();
  const [stats, streaks] = await Promise.all([
    getLiveUserStats(db, friendId, date),
    getReadingStreaks(db, friendId, c.req.valid('json').tzOffset),
  ]);

  // slugList / chapterTextList are stored comma-separated; the client expects arrays
  const splitLists = <T extends { slugList: string; chapterTextList: string }>(row: T) => ({
    ...row,
    slugList: row.slugList.split(',').map((s) => s.trim()),
    chapterTextList: row.chapterTextList.split(',').map((s) => s.trim()),
  });

  return c.json(
    {
      message: 'Success!',
      data: {
        recomendations: {
          received: received.map((r) => {
            const mine = alreadyTracking.get(r.id);
            return {
              ...splitLists(r),
              /** The user already reads this series; null otherwise */
              alreadyTracking: mine
                ? {
                    mangaId: mine.mangaId,
                    source: mine.source,
                    urlBase: mine.urlBase,
                    currentChap: mine.currentChap,
                  }
                : null,
            };
          }),
          sent: sent.map(splitLists),
        },
        stats: stats.userStats,
        streaks,
      },
    },
    200
  );
});

export default friendsRouter;
