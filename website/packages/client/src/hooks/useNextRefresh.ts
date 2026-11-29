import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchPath } from '../vars';

/** GET /api/data/pull/nextRefresh: when Kumo's next automatic refresh starts */
export interface RefreshSchedule {
  available: boolean;
  next?: number | null;
  intervalMs?: number | null;
  repeat?: boolean;
  running?: { done: number; total: number; saving?: boolean } | null;
  starting?: boolean;
}

/** The current time, updated every `everyMs` (for countdowns). */
export function useNow(everyMs: number) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

/**
 * The refresh schedule, polled once a minute (every 15 s around a run). When a run finishes,
 * the manga list is refetched so new chapters show without a reload.
 */
export function useNextRefresh() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['nextRefresh'],
    queryFn: async (): Promise<RefreshSchedule> => {
      const resp = await fetch(`${fetchPath}/api/data/pull/nextRefresh`);
      if (!resp.ok) return { available: false };
      return resp.json();
    },
    refetchInterval: (q) => {
      const d = q.state.data;
      const due = d?.next != null && d.next <= Date.now();
      return d?.running || d?.starting || due ? 15_000 : 60_000;
    },
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  });

  const running = !!query.data?.running;
  const wasRunning = React.useRef(running);
  React.useEffect(() => {
    if (wasRunning.current && !running) queryClient.invalidateQueries({ queryKey: ['userManga'] });
    wasRunning.current = running;
  }, [running, queryClient]);

  return query.data;
}

/** "in 42 min", "in 1 h 5 min", "in under a minute"; with seconds: "in 1 h 05 min 09 s" */
export function formatCountdown(ms: number, withSeconds = false) {
  if (ms <= 0) return 'any moment';
  const totalS = Math.floor(ms / 1000);
  const h = Math.floor(totalS / 3600);
  const m = Math.floor((totalS % 3600) / 60);
  const s = totalS % 60;
  if (withSeconds) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return h ? `in ${h} h ${pad(m)} min ${pad(s)} s` : m ? `in ${m} min ${pad(s)} s` : `in ${s} s`;
  }
  if (totalS < 60) return 'in under a minute';
  return h ? `in ${h} h${m ? ` ${m} min` : ''}` : `in ${m} min`;
}

export const clockTime = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
