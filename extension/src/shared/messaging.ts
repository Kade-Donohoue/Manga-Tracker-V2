import type { TrackingIssue } from './trackingIssues';

export type Message =
  | {
      type: 'GET_SESSION';
    }
  | {
      type: 'OPEN_SIGN_IN';
    }
  | {
      /**
       * A progress save is ready to send (its pending op is in the saving phase). The background
       * sends it, and any older ones still waiting, and records the outcome on the op.
       */
      type: 'SAVE_PENDING';
      payload: { opId: string };
    }
  | {
      /** A tracked manga was read without changing the saved chapter: bump "last interacted" */
      type: 'TOUCH_MANGA';
      payload: { mangaId: string };
    }
  | {
      /** A finished chapter isn't in the stored list: ask the server to re-scrape the manga */
      type: 'REFRESH_CHAPTERS';
      payload: { mangaId: string };
    }
  | {
      type: 'CHECK_TRACKING';
      payload: {
        sourceId: string;
        siteName: string;
      };
    }
  | {
      type: 'FETCH_CATEGORIES';
      payload: {};
    }
  | {
      type: 'ADD_TRACKING';
      payload: {
        sourceId: string;
        siteName: string;
        url: string;
        currentPage: number;
        totalPages: number;
        title?: string;
        userCat?: string;
        /**
         * Switching sites: the manga (tracked from another site) this one replaces in the list
         * instead of being added beside it
         */
        switchFrom?: string;
        /** Pending op to record the queued batch / rejection on */
        opId?: string;
      };
    }
  | {
      /** The add was a series already read on another site: keep which (see resolveDuplicate) */
      type: 'RESOLVE_DUPLICATE';
      payload: {
        newMangaId: string;
        oldMangaId: string;
        choice: 'stay' | 'move' | 'report';
      };
    }
  | {
      type: 'CHECK_ADD_STATUS';
      payload: {
        batchId: string;
        fetchIds: string[];
      };
    }
  | {
      /** A chapter that didn't save, or tracking that couldn't start (see shared/trackingIssues) */
      type: 'REPORT_TRACKING_ISSUE';
      payload: Omit<TrackingIssue, 'at' | 'version'>;
    };
