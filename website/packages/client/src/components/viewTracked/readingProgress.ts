/**
 * Where a reader is in a series, shared by the library card and the detail view so they always
 * agree. Progress counts chapters in the list rather than dividing chapter numbers, so extras
 * numbered far past the rest (e.g. a "Volume Guide" numbered 9000) and gaps in numbering don't
 * distort it.
 */
export function readingProgress(manga: { chapterTextList: string[]; currentIndex: number }) {
  const total = manga.chapterTextList.length;
  // An index past the end (the chapter list shrank) means the reader is on the latest chapter
  const index = Math.min(manga.currentIndex ?? -1, total - 1);
  const read = Math.max(0, index + 1);

  return {
    /** Chapter label the reader is on; null before the first chapter. */
    current: index >= 0 ? manga.chapterTextList[index] : null,
    /** Label of the last chapter in the list. */
    latest: total > 0 ? manga.chapterTextList[total - 1] : null,
    /** Chapters read, counting list entries. */
    read,
    total,
    unread: Math.max(0, total - read),
    /** 0–100 */
    percent: total > 0 ? (read / total) * 100 : 0,
  };
}
