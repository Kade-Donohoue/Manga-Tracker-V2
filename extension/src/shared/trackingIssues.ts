// Tracking failures: chapters that didn't save, and why. Kept locally (the popup's "Recent
// problems") and reported to the website (admin page "Tracking issues"). The reason list matches
// the website's (website/packages/server/src/schemas/zodSchemas.ts).

export const TRACKING_ISSUE_REASONS = {
  chapter_not_in_list: "Chapter isn't in the saved chapter list",
  progress_rejected: 'Not saved because of the progress setting',
  save_failed: 'Saving progress failed',
  tracking_check_failed: "Couldn't check whether the manga is tracked",
  no_source_id: "Couldn't identify the manga on this page",
  tracker_not_found: "Couldn't find the end of the chapter on the page",
  server_unreachable: "Couldn't reach the tracking server",
} as const;

export type TrackingIssueReason = keyof typeof TRACKING_ISSUE_REASONS;

export type TrackingIssue = {
  reason: TrackingIssueReason;
  /** Adapter site name (mangafire, mangaDotNet, ...) */
  site: string;
  sourceId?: string | null;
  chapterId?: string | null;
  chapterNumber?: number | null;
  url?: string | null;
  /** Manga title, for the popup */
  title?: string | null;
  /** Reason-specific context (list sizes, indexes, error text...) */
  details?: Record<string, string | number | boolean | null>;
  /** ms since epoch */
  at: number;
  version?: string;
};

const STORAGE_KEY = 'trackingIssues';
/** Most issues kept locally; older ones drop off */
export const MAX_LOCAL_ISSUES = 50;

export async function getLocalIssues(): Promise<TrackingIssue[]> {
  return new Promise((resolve) =>
    chrome.storage.local.get(STORAGE_KEY, (data) =>
      resolve(Array.isArray(data[STORAGE_KEY]) ? data[STORAGE_KEY] : [])
    )
  );
}

/** Newest first, capped at MAX_LOCAL_ISSUES */
export async function addLocalIssue(issue: TrackingIssue): Promise<void> {
  const issues = [issue, ...(await getLocalIssues())].slice(0, MAX_LOCAL_ISSUES);
  return new Promise((resolve) => chrome.storage.local.set({ [STORAGE_KEY]: issues }, resolve));
}

export async function clearLocalIssues(): Promise<void> {
  return new Promise((resolve) => chrome.storage.local.remove(STORAGE_KEY, resolve));
}
