/**
 * The cover a reader sees for a manga: the one they picked (possibly from another site's entry of
 * the same series), otherwise the manga's newest.
 */
export function coverUrl(manga: {
  mangaId: string;
  userCoverIndex?: number | null;
  coverMangaId?: string | null;
  imageIndexes?: number | null;
}) {
  const picked = manga.userCoverIndex != null && manga.userCoverIndex >= 0;
  const mangaId = picked && manga.coverMangaId ? manga.coverMangaId : manga.mangaId;
  const index = picked ? manga.userCoverIndex : (manga.imageIndexes ?? 0);
  return `${import.meta.env.VITE_IMG_URL}/${mangaId}/${index}`;
}

/** Shown when a cover image fails to load */
export const fallbackCoverUrl = () => `${import.meta.env.VITE_IMG_URL}/mangaNotFoundImage.png`;
