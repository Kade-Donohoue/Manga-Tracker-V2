import { useEffect, useRef } from 'react';
import { useQuery, type QueryKey } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import { queryClient } from '../queryClient';
import { fetchPath } from '../vars';

/** How often an open, visible tab asks the server what changed. */
const POLL_MS = 25 * 1000;

type SyncScope = 'manga' | 'categories' | 'friends';
type SyncVersions = Record<SyncScope, number>;

export const SYNC_QUERY_KEY = ['sync'] as const;

/** Queries to refetch when a scope changes on the server (each key matches by prefix). */
const SCOPE_QUERIES: Record<SyncScope, QueryKey[]> = {
  manga: [['userManga']],
  categories: [['userCategories'], ['userManga']],
  friends: [['friends'], ['friend'], ['sharedFriends']],
};

async function fetchSync(): Promise<SyncVersions> {
  const resp = await fetch(`${fetchPath}/api/sync`, { cache: 'no-store' });
  if (!resp.ok) throw new Error(`Sync check failed (${resp.status})`);
  return resp.json();
}

async function fetchIncomingCount(): Promise<number> {
  const resp = await fetch(`${fetchPath}/api/friends/getCount`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!resp.ok) throw new Error('Unable to fetch friend counts');
  const body: { data?: { incomingCount?: number | string | null } } = await resp.json();
  return Number(body.data?.incomingCount ?? 0);
}

/**
 * Keeps this tab's data current with changes made elsewhere: the extension, another tab or
 * device, a friend, or the scraper finding new chapters. Polls GET /api/sync while the tab is
 * visible and refetches only the queries whose area changed. Anything that knows data just
 * changed (e.g. the extension) can call `queryClient.invalidateQueries({ queryKey: ['sync'] })`
 * to check immediately.
 */
export function useSyncPoll(enabled: boolean) {
  const { data } = useQuery({
    queryKey: SYNC_QUERY_KEY,
    queryFn: fetchSync,
    enabled,
    refetchInterval: POLL_MS,
    // Hidden tabs don't poll; coming back checks at once
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    staleTime: 0,
    retry: false,
    meta: { disableToast: true },
  });

  const last = useRef<SyncVersions | null>(null);
  const incoming = useRef<number | null>(null);

  // Baseline for the "new friend request" toast
  useEffect(() => {
    if (!enabled || incoming.current !== null) return;
    fetchIncomingCount()
      .then((n) => (incoming.current = n))
      .catch(() => {});
  }, [enabled]);

  useEffect(() => {
    if (!data) return;
    const prev = last.current;
    last.current = data;
    // The first answer is only a baseline: the queries it covers were just fetched anyway
    if (!prev) return;

    const changed = (Object.keys(SCOPE_QUERIES) as SyncScope[]).filter(
      (scope) => data[scope] !== prev[scope]
    );
    for (const scope of changed) {
      for (const queryKey of SCOPE_QUERIES[scope]) queryClient.invalidateQueries({ queryKey });
    }

    if (changed.includes('friends')) {
      fetchIncomingCount()
        .then((n) => {
          if (incoming.current !== null && n > incoming.current) {
            toast.info(n - incoming.current > 1 ? 'New friend requests!' : 'New friend request!');
          }
          incoming.current = n;
        })
        .catch(() => {});
    }
  }, [data]);
}
