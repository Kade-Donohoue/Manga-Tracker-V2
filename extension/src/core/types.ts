export interface TrackerHandle {
  start(): void;
  stop(): void;
  /** The element the tracker watches; absent when the tracker couldn't be set up. */
  readonly target?: Element;
}

export interface SiteAdapter {
  matches(url: URL): boolean;
  /**
   * Must equal the `sourceId` Kumo stores for this manga (the backend's
   * isTracking lookup is an exact match). May be async when it needs a site API call.
   */
  getSourceId(): string | Promise<string>;
  getSiteName(): string;
  /** The manga's name for prompts and the popup (defaults to the page title). */
  getTitle?(): string | null;
  /** Must equal this chapter's entry in the server's `slugList`. */
  getChapterId(): string;
  /**
   * Optional: this chapter's number. When the exact id isn't in the slug list (sites with one
   * upload per translation group, where the server keeps only one), the chapter is matched by
   * number against the server's `chapterTextList` instead.
   */
  getChapterNumber?(): number | null;
  /**
   * Optional: locate the current chapter in the stored slug list when an exact
   * `getChapterId()` match can fail (e.g. the server kept a different upload of the same chapter).
   * Work from `chapterId`, not the page: it's called after network round trips, and a reader that
   * changes chapters client-side may already be showing the next chapter by then.
   */
  findChapterIndex?(slugList: string[], chapterId: string): number | Promise<number>;
  /**
   * Site-provided tracker factory. Content script expects sites to
   * implement this and return an object with `start()`/`stop()`.
   */
  createTracker(onComplete: (data: any) => void): TrackerHandle | Promise<TrackerHandle>;
}
