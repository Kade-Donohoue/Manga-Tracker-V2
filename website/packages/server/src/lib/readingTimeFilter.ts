/**
 * Rules for deciding which timed reads count. Raw times are always stored, so changing these
 * re-evaluates all history.
 *
 * A read is excluded when it took more than `factor` × the median of that manga's last `window`
 * reads — e.g. a tab left open, or stepping away mid-chapter. Until a manga has `minHistory`
 * reads, the median of the reader's recent reads across all manga is used instead, with the
 * looser `fallbackFactor` since chapter length varies a lot between series. Anything over
 * `hardCapMs` is always excluded.
 *
 * Medians rather than averages so that a few inflated times can't raise the bar for the next.
 * History includes excluded reads, so a manga that genuinely gets slower to read (longer
 * chapters) shifts the median up instead of being rejected forever.
 */
export const READ_TIME_RULES = {
  factor: 2.5,
  window: 10,
  minHistory: 3,
  fallbackFactor: 4,
  fallbackWindow: 50,
  hardCapMs: 30 * 60 * 1000,
} as const;

export type TimedRead = { mangaId: string; timeSpent: number; timestamp: string };

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** `reads` must be oldest first. Returns the reads that count toward stats. */
export function filterReadingTimes(
  reads: TimedRead[],
  rules: typeof READ_TIME_RULES = READ_TIME_RULES
): { kept: TimedRead[]; excluded: number } {
  const perManga = new Map<string, number[]>();
  const overall: number[] = [];
  const kept: TimedRead[] = [];

  for (const read of reads) {
    const history = perManga.get(read.mangaId) ?? [];

    let limit = Infinity;
    if (history.length >= rules.minHistory)
      limit = median(history.slice(-rules.window)) * rules.factor;
    else if (overall.length >= rules.minHistory)
      limit = median(overall.slice(-rules.fallbackWindow)) * rules.fallbackFactor;

    const withinCap = read.timeSpent <= rules.hardCapMs;
    const withinBaseline = read.timeSpent <= limit;
    if (withinCap && withinBaseline) kept.push(read);

    history.push(read.timeSpent);
    perManga.set(read.mangaId, history);
    overall.push(read.timeSpent);
  }

  return { kept, excluded: reads.length - kept.length };
}
