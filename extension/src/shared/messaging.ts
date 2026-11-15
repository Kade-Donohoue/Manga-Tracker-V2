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
        /** Pending op to record the queued batch / rejection on */
        opId?: string;
      };
    }
  | {
      type: 'CHECK_ADD_STATUS';
      payload: {
        batchId: string;
        fetchIds: string[];
      };
    };
