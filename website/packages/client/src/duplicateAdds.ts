/**
 * Adds that turned out to be a series the user already reads on another site. submitManga
 * reports them here (from any add form); DuplicateAddDialog, mounted once, asks what to do.
 */

export interface DuplicateAdd {
  fetchId: string;
  /** The manga just added, and the link it was added from */
  newMangaId: string;
  url: string;
  /** The entry the user already had */
  duplicateOf: {
    mangaId: string;
    mangaName: string;
    userTitle: string | null;
    source: string;
    urlBase: string;
    currentChap: string;
    readUrl: string | null;
  };
}

type Listener = (add: DuplicateAdd) => void;
const listeners = new Set<Listener>();

export function reportDuplicateAdd(add: DuplicateAdd) {
  listeners.forEach((listener) => listener(add));
}

export function onDuplicateAdd(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
