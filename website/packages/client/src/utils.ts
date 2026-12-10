import { dropdownOption, mangaDetails } from './types';
import { fetchPath } from './vars';
import { DuplicateAdd, reportDuplicateAdd } from './duplicateAdds';

/**
 * calculates how long ago a event happened and returns it in a human readable form
 * @param oldDate Time to calculate how long ago
 * @returns How long since date happened in '3 Days Ago' format
 */
export const timeAgo = (oldDate: Date) => {
  const now = new Date();
  const diffMs = now.getTime() - oldDate.getTime();

  const seconds = Math.floor(diffMs / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `${days} day${days > 1 ? 's' : ''} ago`;
  if (hours > 0) return `${hours} hour${hours > 1 ? 's' : ''} ago`;
  if (minutes > 0) return `${minutes} minute${minutes > 1 ? 's' : ''} ago`;
  return `Just Now`;
};

/**
 * Creates and returns a debounced version of the provided function.
 * The debounced function delays invoking `func` until after `delay` milliseconds
 * have elapsed since the last time the debounced function was called.
 *
 * Useful for limiting the rate at which a function is executed, such as
 * handling user input events like resizing, typing, or scrolling.
 *
 * @param func - The function to debounce.
 * @param delay - The number of milliseconds to delay.
 * @returns A debounced version of the original function.
 */
export function debounce<T extends (...args: any[]) => void>(
  func: T,
  delay: number
): (...args: Parameters<T>) => void {
  let timer: ReturnType<typeof setTimeout>;
  return (...args: Parameters<T>) => {
    clearTimeout(timer);
    timer = setTimeout(() => func(...args), delay);
  };
}

export function checkFilter(
  manga: mangaDetails,
  filterOptions: dropdownOption[] | null,
  unreadChecked: boolean
): boolean {
  if (unreadChecked && manga.chapterTextList.length - 1 <= manga.currentIndex) {
    return false;
  }

  if (!filterOptions || filterOptions.length === 0) {
    return true;
  }

  return filterOptions.some((cat) => cat.value === manga.userCat);
}

type MangaStatus = {
  status: {
    fetchId: string;
    status: 'processing' | 'failed' | 'Success' | 'unknown';
    url: string;
    mangaId?: string;
    /** Already read on another site (see DuplicateAddDialog) */
    duplicateOf?: DuplicateAdd['duplicateOf'];
  }[];
};

type MangaError = {
  url: string;
  message: string;
};

/** Add manga by chapter URL and wait for the scrapes to finish */
export async function submitManga(urls: string[], category: string): Promise<MangaError[]> {
  if (!urls || urls.length === 0) return [];

  try {
    // Step 1: submit manga and get fetchIds
    const addResp = await fetch(`${fetchPath}/api/data/add/addManga`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls, userCat: category }),
    });
    if (!addResp.ok) {
      const body = (await addResp.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message || 'Failed to submit manga');
    }

    const added: {
      batchId: string;
      enqueued: { fetchId: string; url: string }[];
      rejected?: { url: string; reason: string }[];
    } = await addResp.json();
    const fetchIds = added.enqueued.map((a) => a.fetchId);
    const rejected = (added.rejected ?? []).map((r) => ({ url: r.url, message: r.reason }));
    // Nothing queued (unsupported site, bad link): nothing to wait for
    if (fetchIds.length === 0) return rejected;

    // Step 2: poll checkStatus until all complete
    const errorLog: MangaError[] = [];
    const reportedDuplicates = new Set<string>();
    const pollStatus = async (): Promise<void> => {
      const statusResp = await fetch(`${fetchPath}/api/data/add/checkStatus`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchId: added.batchId, fetchIds: fetchIds }),
      });
      if (!statusResp.ok) throw new Error('Failed to check status');

      const statuses: MangaStatus = await statusResp.json();
      console.log(statuses);
      let pending = false;

      for (const s of statuses.status) {
        if (s.status === 'failed') errorLog.push({ url: s.url, message: 'Failed to add manga' });
        if (s.status === 'processing') pending = true;
        // Asked about once per add; finished adds repeat in every later poll
        if (s.duplicateOf && s.mangaId && !reportedDuplicates.has(s.fetchId)) {
          reportedDuplicates.add(s.fetchId);
          reportDuplicateAdd({
            fetchId: s.fetchId,
            newMangaId: s.mangaId,
            url: s.url,
            duplicateOf: s.duplicateOf,
          });
        }
      }

      if (pending) {
        await new Promise((res) => setTimeout(res, 1500));
        await pollStatus();
      }
    };

    await pollStatus();

    return [...rejected, ...errorLog];
  } catch (err: any) {
    console.error(err);
    return urls.map((url) => ({ url, message: err.message || 'Unknown error' }));
  }
}

const STORAGE_KEY = 'push-device-id';

export function getOrCreateDeviceId() {
  let id = localStorage.getItem(STORAGE_KEY);

  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(STORAGE_KEY, id);
  }

  return id;
}