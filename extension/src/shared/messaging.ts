export type Message =
  | {
      type: 'GET_SESSION';
    }
  | {
      type: 'OPEN_SIGN_IN';
    }
  | {
      type: 'CHAPTER_REACHED';
      payload: {
        url: string;
        timeSpent: number;
        mangaData: {
          mangaId: string;
          currentIndex: number;
          currentChap: string;
          slugList: string[];
          chapterTextList?: string[];
        };
        newIndex: number;
        /** Pending op to record the outcome on (see shared/pendingOps) */
        opId?: string;
      };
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
    };
