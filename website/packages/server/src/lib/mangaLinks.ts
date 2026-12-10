import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import * as schema from '@/db/schema';
import { mangaData, mangaExternalIds, userCategories, userData } from '@/db/schema';
import { parseList } from '@/mangaMetadata';
import { chunkArray } from '@/utils';
import { cleanExternalIds, idsConflict, type ExternalIds } from './externalIds';

/*
 * Cross-site linking: entries of the same series on different sites share mangaData.mangaGroupId.
 *
 * Two entries are linked when
 *  1. they share an ID on a tracker site (MyAnimeList, AniList, MangaUpdates, ...), or failing that
 *  2. they're on different sites, share a title (compared loosely: case, accents, punctuation and
 *     spacing ignored) and share an author.
 * Either way, a link that would put two different IDs for one tracker into a group is refused:
 * those are different series that happen to look alike (or one site's link is wrong).
 *
 * Links are only ever added here. An admin fixes a bad one by unlinking the entry, which locks it
 * (mangaData.linkLocked) so this leaves its group alone from then on.
 */

type Db = DrizzleD1Database<typeof schema>;

/** Store the tracker IDs a scrape reported. Entries with none reported keep what's stored. */
export async function storeExternalIds(
  db: Db,
  entries: { mangaId: string; externalIds?: Record<string, unknown> | null }[]
) {
  const statements: any[] = [];
  for (const { mangaId, externalIds } of entries) {
    const ids = cleanExternalIds(externalIds);
    const rows = Object.entries(ids).map(([site, externalId]) => ({ mangaId, site, externalId }));
    if (rows.length === 0) continue;
    statements.push(
      db.delete(mangaExternalIds).where(eq(mangaExternalIds.mangaId, mangaId)),
      db.insert(mangaExternalIds).values(rows)
    );
  }
  for (const chunk of chunkArray(statements, 50)) {
    await db.batch(chunk as [any, ...any[]]);
  }
}

/** Loose form of a title or name for comparing: case, accents, punctuation and spacing ignored */
export function looseKey(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Short Latin titles ("Blue", "Ash") are too common to link on */
function usableTitleKey(key: string): boolean {
  return /[^\x00-\x7f]/.test(key) ? key.length >= 2 : key.length >= 5;
}

/** Author names compared with word order ignored ("Lee Jong-hyuk" = "Jong-hyuk Lee") */
function authorKey(name: string): string {
  return name
    .split(/[\s,]+/)
    .map(looseKey)
    .filter(Boolean)
    .sort()
    .join(' ');
}

type Entry = {
  mangaId: string;
  source: string;
  group: string | null;
  locked: boolean;
  titleKeys: string[];
  authorKeys: Set<string>;
  ids: Map<string, string>;
};

/** Every manga's linking data. Small rows (no chapter lists), so one read per run is fine. */
async function loadEntries(db: Db): Promise<Map<string, Entry>> {
  const rows = await db
    .select({
      mangaId: mangaData.mangaId,
      source: mangaData.source,
      mangaName: mangaData.mangaName,
      titles: mangaData.titles,
      authors: mangaData.authors,
      group: mangaData.mangaGroupId,
      locked: mangaData.linkLocked,
    })
    .from(mangaData)
    .all();
  const idRows = await db.select().from(mangaExternalIds).all();

  const entries = new Map<string, Entry>();
  for (const row of rows) {
    const titles = [row.mangaName, ...parseList(row.titles)];
    entries.set(row.mangaId, {
      mangaId: row.mangaId,
      source: row.source,
      group: row.group,
      locked: row.locked,
      titleKeys: [...new Set(titles.map(looseKey).filter(usableTitleKey))],
      authorKeys: new Set(parseList(row.authors).map(authorKey).filter(Boolean)),
      ids: new Map(),
    });
  }
  for (const { mangaId, site, externalId } of idRows) {
    entries.get(mangaId)?.ids.set(site, externalId);
  }
  return entries;
}

/**
 * Link the given manga (or every manga) to the other entries of their series. Returns the manga
 * whose group changed.
 */
export async function linkManga(db: Db, mangaIds: string[] | 'all') {
  const entries = await loadEntries(db);

  const members = new Map<string, Set<string>>();
  const byId = new Map<string, string[]>();
  const byTitle = new Map<string, string[]>();
  const push = (map: Map<string, string[]>, key: string, id: string) => {
    const list = map.get(key);
    if (list) list.push(id);
    else map.set(key, [id]);
  };
  for (const e of entries.values()) {
    if (e.group) {
      if (!members.has(e.group)) members.set(e.group, new Set());
      members.get(e.group)!.add(e.mangaId);
    }
    for (const [site, id] of e.ids) push(byId, `${site}:${id}`, e.mangaId);
    for (const key of e.titleKeys) push(byTitle, key, e.mangaId);
  }

  const groupOf = (e: Entry) => (e.group ? [...members.get(e.group)!] : [e.mangaId]);

  /** No tracker has two different IDs among these entries */
  const consistent = (ids: string[]) => {
    const seen = new Map<string, string>();
    for (const id of ids) {
      for (const [site, value] of entries.get(id)!.ids) {
        const prev = seen.get(site);
        if (prev !== undefined && idsConflict(site, prev, value)) return false;
        if (prev === undefined) seen.set(site, value);
      }
    }
    return true;
  };

  const changed = new Set<string>();

  /** Put a's and b's groups together, if the result is consistent and no locked entry moves */
  const join = (a: Entry, b: Entry): boolean => {
    if (a.group && a.group === b.group) return false;
    const sideA = groupOf(a);
    const sideB = groupOf(b);
    const lockedA = sideA.some((id) => entries.get(id)!.locked);
    const lockedB = sideB.some((id) => entries.get(id)!.locked);
    // The group that keeps its ID is the one with locked entries; those can't move
    if (lockedA && lockedB) return false;
    if ((lockedA && !a.group) || (lockedB && !b.group)) return false;
    if (!consistent([...sideA, ...sideB])) return false;

    let target: string;
    if (lockedA) target = a.group!;
    else if (lockedB) target = b.group!;
    else if (a.group && b.group) target = sideA.length >= sideB.length ? a.group : b.group;
    else target = a.group ?? b.group ?? crypto.randomUUID();

    if (!members.has(target)) members.set(target, new Set());
    const targetMembers = members.get(target)!;
    for (const id of [...sideA, ...sideB]) {
      const e = entries.get(id)!;
      if (e.group === target) continue;
      if (e.group) members.get(e.group)?.delete(id);
      e.group = target;
      targetMembers.add(id);
      changed.add(id);
    }
    return true;
  };

  const subjects = mangaIds === 'all' ? [...entries.keys()] : mangaIds;
  for (const subjectId of subjects) {
    const subject = entries.get(subjectId);
    if (!subject || subject.locked) continue;

    // 1. Shared tracker IDs
    const byTracker = new Set<string>();
    for (const [site, id] of subject.ids) {
      for (const other of byId.get(`${site}:${id}`) ?? []) {
        if (other !== subjectId) byTracker.add(other);
      }
    }
    for (const other of byTracker) join(subject, entries.get(other)!);

    // 2. Same title and author on another site
    if (subject.authorKeys.size === 0) continue;
    const byName = new Set<string>();
    for (const key of subject.titleKeys) {
      for (const other of byTitle.get(key) ?? []) byName.add(other);
    }
    for (const otherId of byName) {
      const other = entries.get(otherId)!;
      if (otherId === subjectId || other.source === subject.source) continue;
      if (![...other.authorKeys].some((key) => subject.authorKeys.has(key))) continue;
      join(subject, other);
    }
  }

  // Write the new groups, one statement per group
  const byGroup = new Map<string, string[]>();
  for (const id of changed) push(byGroup, entries.get(id)!.group!, id);
  const statements: any[] = [];
  for (const [group, ids] of byGroup) {
    for (const chunk of chunkArray(ids, 90)) {
      statements.push(
        db.update(mangaData).set({ mangaGroupId: group }).where(inArray(mangaData.mangaId, chunk))
      );
    }
  }
  for (const chunk of chunkArray(statements, 50)) {
    await db.batch(chunk as [any, ...any[]]);
  }

  return { changed: [...changed] };
}

/** The other entries of a manga's series, for showing and switching sources */
export async function linkedEntries(db: Db, mangaId: string) {
  const self = await db
    .select({ group: mangaData.mangaGroupId })
    .from(mangaData)
    .where(eq(mangaData.mangaId, mangaId))
    .get();
  if (!self?.group) return [];
  return db
    .select({
      mangaId: mangaData.mangaId,
      mangaName: mangaData.mangaName,
      source: mangaData.source,
      urlBase: mangaData.urlBase,
      slugList: mangaData.slugList,
      chapterTextList: mangaData.chapterTextList,
      latestChapterText: mangaData.latestChapterText,
      updateTime: mangaData.updateTime,
    })
    .from(mangaData)
    .where(eq(mangaData.mangaGroupId, self.group))
    .all()
    .then((rows) => rows.filter((row) => row.mangaId !== mangaId));
}

export type { ExternalIds };

/**
 * The user's entry for a manga's series on any site: the manga itself or one linked to it.
 * The manga itself wins, then the most recently read. With publicOnly, only entries in the user's
 * public categories count: what friends may know (as for friend progress).
 */
export async function trackedInSeries(
  db: Db,
  userID: string,
  mangaId: string,
  { publicOnly = false }: { publicOnly?: boolean } = {}
) {
  const group = db
    .select({ group: mangaData.mangaGroupId })
    .from(mangaData)
    .where(eq(mangaData.mangaId, mangaId));
  return (
    (await db
      .select({
        mangaId: userData.mangaId,
        mangaName: mangaData.mangaName,
        source: mangaData.source,
        urlBase: mangaData.urlBase,
        currentChap: userData.currentChap,
      })
      .from(userData)
      .innerJoin(mangaData, eq(userData.mangaId, mangaData.mangaId))
      // Left join: an entry whose category row is missing still counts (just not as public)
      .leftJoin(
        userCategories,
        and(eq(userCategories.userID, userData.userID), eq(userCategories.value, userData.userCat))
      )
      .where(
        and(
          eq(userData.userID, userID),
          or(eq(userData.mangaId, mangaId), eq(mangaData.mangaGroupId, sql`(${group})`)),
          publicOnly ? eq(userCategories.public, true) : undefined
        )
      )
      .orderBy(sql`${userData.mangaId} = ${mangaId} DESC`, desc(userData.interactTime))
      .get()) ?? null
  );
}

// ---- Linking by hand (admin) --------------------------------------------------------------------

/** The stored manga a chapter link belongs to: its URL base plus one of its chapter slugs */
export async function findMangaByUrl(db: Db, url: string) {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return (
    (await db
      .select({
        mangaId: mangaData.mangaId,
        mangaName: mangaData.mangaName,
        source: mangaData.source,
        urlBase: mangaData.urlBase,
        group: mangaData.mangaGroupId,
      })
      .from(mangaData)
      .where(
        and(
          sql`length(${mangaData.urlBase}) > 0`,
          sql`substr(${trimmed}, 1, length(${mangaData.urlBase})) = ${mangaData.urlBase}`,
          sql`instr(',' || ${mangaData.slugList} || ',', ',' || substr(${trimmed}, length(${mangaData.urlBase}) + 1) || ',') > 0`
        )
      )
      .get()) ?? null
  );
}

export type IdConflict = { site: string; values: string[] };

/** Trackers that would hold two different IDs if these manga were one series */
async function conflictsAmong(db: Db, mangaIds: string[]): Promise<IdConflict[]> {
  const rows = mangaIds.length
    ? await db
        .select()
        .from(mangaExternalIds)
        .where(inArray(mangaExternalIds.mangaId, mangaIds))
        .all()
    : [];
  const bySite = new Map<string, string[]>();
  for (const { site, externalId } of rows) {
    const seen = bySite.get(site) ?? [];
    if (!seen.some((v) => !idsConflict(site, v, externalId))) seen.push(externalId);
    bySite.set(site, seen);
  }
  return [...bySite].filter(([, v]) => v.length > 1).map(([site, values]) => ({ site, values }));
}

async function groupMembers(db: Db, mangaId: string) {
  const self = await db
    .select({ group: mangaData.mangaGroupId })
    .from(mangaData)
    .where(eq(mangaData.mangaId, mangaId))
    .get();
  if (!self) return null;
  if (!self.group) return { group: null, ids: [mangaId] };
  const rows = await db
    .select({ mangaId: mangaData.mangaId })
    .from(mangaData)
    .where(eq(mangaData.mangaGroupId, self.group))
    .all();
  return { group: self.group, ids: rows.map((r) => r.mangaId) };
}

export type ManualLinkResult =
  | { ok: true; group: string; changed: string[] }
  | { ok: false; status: 404 | 400; message: string }
  | { ok: false; status: 409; message: string; conflicts: IdConflict[] };

/**
 * An admin says these two are the same series: their groups become one (everything linked to
 * either). Both are locked, so automatic linking won't take them apart or move them. Refused when
 * a tracker would end up with two different IDs, unless forced (a site's tracker link is wrong).
 */
export async function manualLink(
  db: Db,
  mangaId: string,
  withMangaId: string,
  { force = false } = {}
): Promise<ManualLinkResult> {
  if (mangaId === withMangaId)
    return { ok: false, status: 400, message: 'Pick two different manga' };
  const [a, b] = await Promise.all([groupMembers(db, mangaId), groupMembers(db, withMangaId)]);
  if (!a || !b) return { ok: false, status: 404, message: 'Manga not found' };
  if (a.group && a.group === b.group) {
    await db
      .update(mangaData)
      .set({ linkLocked: true })
      .where(inArray(mangaData.mangaId, [mangaId, withMangaId]));
    return { ok: true, group: a.group, changed: [] };
  }

  const all = [...new Set([...a.ids, ...b.ids])];
  if (!force) {
    const conflicts = await conflictsAmong(db, all);
    if (conflicts.length) {
      const list = conflicts.map((c) => `${c.site}: ${c.values.join(' vs ')}`).join(', ');
      return {
        ok: false,
        status: 409,
        message: `Their tracker IDs disagree (${list}). Link anyway only if one site's tracker link is wrong.`,
        conflicts,
      };
    }
  }

  // Keep the bigger group's ID; it has the most entries already pointing at it
  const group =
    (a.ids.length >= b.ids.length ? a.group : b.group) ?? a.group ?? b.group ?? crypto.randomUUID();
  const changed = all.filter((id) => (a.ids.includes(id) ? a.group : b.group) !== group);
  const statements: any[] = chunkArray(changed, 90).map((ids) =>
    db.update(mangaData).set({ mangaGroupId: group }).where(inArray(mangaData.mangaId, ids))
  );
  statements.push(
    db
      .update(mangaData)
      .set({ linkLocked: true })
      .where(inArray(mangaData.mangaId, [mangaId, withMangaId]))
  );
  await db.batch(statements as [any, ...any[]]);
  return { ok: true, group, changed: [...new Set([...changed, mangaId, withMangaId])] };
}

/**
 * Take a manga out of its group and lock it, so automatic linking leaves it alone. A group left
 * with one entry is dissolved. Returns every manga whose links changed, or null if not found.
 */
export async function manualUnlink(db: Db, mangaId: string): Promise<string[] | null> {
  const members = await groupMembers(db, mangaId);
  if (!members) return null;
  const rest = members.ids.filter((id) => id !== mangaId);
  const statements: any[] = [
    db
      .update(mangaData)
      .set({ mangaGroupId: null, linkLocked: true })
      .where(eq(mangaData.mangaId, mangaId)),
  ];
  if (rest.length === 1) {
    statements.push(
      db.update(mangaData).set({ mangaGroupId: null }).where(eq(mangaData.mangaId, rest[0]))
    );
  }
  await db.batch(statements as [any, ...any[]]);
  return members.ids;
}

export type LinkSuggestion = {
  mangaId: string;
  mangaName: string;
  source: string;
  urlBase: string;
  /** Why it's suggested, strongest first: shared tracker IDs, then title (+ author) */
  reasons: string[];
  /** Linking would put two different IDs on a tracker */
  conflict: boolean;
};

/**
 * Entries that may be the same series as this manga but aren't linked to it: a shared tracker
 * ID or a shared title. Wider than automatic linking (same site, no author needed), for an admin
 * to judge.
 */
export async function linkSuggestions(db: Db, mangaId: string): Promise<LinkSuggestion[]> {
  const entries = await loadEntries(db);
  const self = entries.get(mangaId);
  if (!self) return [];
  const groupIds = new Set(
    self.group
      ? [...entries.values()].filter((e) => e.group === self.group).map((e) => e.mangaId)
      : [mangaId]
  );
  // The IDs the whole group holds, as a link would combine them
  const groupTrackers = new Map<string, string>();
  for (const id of groupIds) {
    for (const [site, value] of entries.get(id)!.ids) {
      if (!groupTrackers.has(site)) groupTrackers.set(site, value);
    }
  }
  const titleKeys = new Set([...groupIds].flatMap((id) => entries.get(id)!.titleKeys));
  const authorKeys = new Set([...groupIds].flatMap((id) => [...entries.get(id)!.authorKeys]));

  const scored: (LinkSuggestion & { score: number })[] = [];
  for (const e of entries.values()) {
    if (groupIds.has(e.mangaId) || (self.group && e.group === self.group)) continue;
    const reasons: string[] = [];
    let score = 0;
    let conflict = false;
    for (const [site, value] of e.ids) {
      const mine = groupTrackers.get(site);
      if (mine === undefined) continue;
      if (idsConflict(site, mine, value)) conflict = true;
      else {
        reasons.push(`same ${site} ID`);
        score += 10;
      }
    }
    if (e.titleKeys.some((k) => titleKeys.has(k))) {
      const sameAuthor = [...e.authorKeys].some((k) => authorKeys.has(k));
      reasons.push(sameAuthor ? 'same title and author' : 'same title');
      score += sameAuthor ? 5 : 2;
    }
    if (!reasons.length) continue;
    scored.push({
      mangaId: e.mangaId,
      mangaName: '',
      source: e.source,
      urlBase: '',
      reasons,
      conflict,
      score,
    });
  }
  scored.sort((x, y) => y.score - x.score);
  const top = scored.slice(0, 20);
  if (!top.length) return [];
  const names = await db
    .select({
      mangaId: mangaData.mangaId,
      mangaName: mangaData.mangaName,
      urlBase: mangaData.urlBase,
    })
    .from(mangaData)
    .where(
      inArray(
        mangaData.mangaId,
        top.map((t) => t.mangaId)
      )
    )
    .all();
  const byId = new Map(names.map((n) => [n.mangaId, n]));
  return top.map(({ score: _score, ...s }) => ({
    ...s,
    mangaName: byId.get(s.mangaId)?.mangaName ?? s.mangaId,
    urlBase: byId.get(s.mangaId)?.urlBase ?? '',
  }));
}
