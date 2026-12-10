export interface mangaInfo {
  userInfo: {
    userID: string;
    mangaName: string;
    mangaId: string;
    currentIndex: number;
    userCat: string;
    interactTime: number;
  }[];
  mangaData: {
    mangaId: string;
    mangaName: string;
    urlList: string[];
    chapterTextList: string[];
    updateTime: string;
  }[];
}

export interface mangaDetails {
  mangaName: string;
  mangaId: string;
  urlBase: string;
  slugList: string[];
  chapterTextList: string[];
  updateTime: string;
  currentIndex: number;
  userCat: string;
  interactTime: number;
  imageIndexes: number;
  currentChap: number;
  userTitle: string | null;
  userCoverIndex: number;
  /** The entry (another site's, same series) whose covers userCoverIndex counts in; null: this one */
  coverMangaId?: string | null;
  /** Empty until the source site has provided them. */
  authors?: string[];
  /** Other titles the series is known by (not including mangaName). */
  altTitles?: string[];
  /** Internal source id, e.g. 'mangaDotNet'; use siteNameForUrl(urlBase) for display. */
  source?: string;
  /** null when the source site hasn't provided one yet. */
  description?: string | null;
  friends: {
    userID: string;
    avatarUrl: string;
    userName: string;
  }[];
  /** Latest chapter number (the stats ceiling), to compare with other sites */
  latestChapter?: number;
  /** The same series on other sites (linked); missing from older servers */
  otherSources?: {
    source: string;
    urlBase: string;
    latestChapter: number | null;
  }[];
}

export interface dropdownOption {
  value: string;
  label: string;
  color?: string;
  stats?: boolean;
  public?: boolean;
  position?: number;
}

export interface categoryOption {
  value: string;
  label: string;
  color: string;
  stats: boolean;
  public: boolean;
  position: number;
}

export type friend = {
  friendId: number;
  userID: string;
  userName: string;
  imageURL: string;
  createdAt: string;
  respondedAt: string;
  sentAt: string;
  mangaCount: string;
  chaptersRead: string;
};
