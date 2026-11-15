/** When a finished chapter is allowed to update the saved chapter. */
export type ProgressUpdateMode = 'any' | 'forward' | 'next';

export const PROGRESS_UPDATE_MODES: { value: ProgressUpdateMode; label: string; hint: string }[] = [
  { value: 'any', label: 'Any chapter', hint: 'Every finished chapter becomes your saved chapter.' },
  {
    value: 'forward',
    label: 'Later chapters only',
    hint: 'Rereading earlier chapters never moves your progress back.',
  },
  {
    value: 'next',
    label: 'Next chapter only',
    hint: 'Only the chapter right after your saved one counts; no going back or skipping ahead.',
  },
];

const KEY = 'progressUpdateMode';
const isMode = (v: unknown): v is ProgressUpdateMode =>
  v === 'any' || v === 'forward' || v === 'next';

export function getProgressUpdateMode(): Promise<ProgressUpdateMode> {
  return new Promise((resolve) =>
    chrome.storage.local.get([KEY, 'onlyNextChapter'], (data) => {
      if (isMode(data?.[KEY])) return resolve(data[KEY]);
      // Earlier versions had a single "only next chapter" checkbox
      resolve(data?.onlyNextChapter === true ? 'next' : 'any');
    })
  );
}

export function setProgressUpdateMode(mode: ProgressUpdateMode): Promise<void> {
  return new Promise((resolve) => chrome.storage.local.set({ [KEY]: mode }, () => resolve()));
}

/** Whether finishing the chapter at `newIndex` should replace the saved `currentIndex`. */
export function shouldUpdateProgress(
  mode: ProgressUpdateMode,
  currentIndex: number,
  newIndex: number
): boolean {
  if (mode === 'next') return newIndex === currentIndex + 1;
  if (mode === 'forward') return newIndex > currentIndex;
  return true;
}
