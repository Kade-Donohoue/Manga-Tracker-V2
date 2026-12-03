/**
 * PREVIEW ONLY — deterministic sample data for the stats page mock-up.
 * Each shape mirrors what a real endpoint would return, so swapping this for a
 * query later means replacing `getMockStats()` with a fetch.
 */

export type DayCount = { date: string; value: number };
export type TrendPoint = { date: string; value: number };
export type RankedManga = {
  mangaId: string;
  name: string;
  value: number;
  /** Secondary line, e.g. "Ch. 112 · MangaDex". */
  detail?: string;
};
export type LabeledCount = { label: string; value: number };

export type ExtendedUserStats = {
  activity: DayCount[]; // last 365 days, chapters read per day
  currentStreak: number;
  longestStreak: number;
  daysToCatchUp: number | null;
  percentile: number; // 0–100, share of users you out-read this month
  backlogTrend: TrendPoint[]; // last 90 days of dailyUserStats.backlog
  topMangaMonth: RankedManga[];
  byHour: number[]; // 24 buckets
  byWeekday: number[]; // 7 buckets, Sun..Sat
  byCategory: LabeledCount[];
  bySource: LabeledCount[];
  topAuthors: LabeledCount[];
  records: {
    biggestDay: { date: string; value: number };
    biggestBinge: { name: string; value: number; date: string };
    longestTracked: { name: string; since: string };
    staleSeries: number;
  };
};

export type ExtendedGlobalStats = {
  readTrend: TrendPoint[]; // chapters read per day, last 90 days
  mangaTrend: number[]; // sparkline series for each global card
  chaptersTrend: number[];
  newMangaTrend: number[];
  newChaptersTrend: number[];
  readMonthTrend: number[];
  activeReaders7: number;
  activeReadersPrev7: number;
  avgLibrarySize: number;
  avgReadPerUser: number;
  mostTracked: RankedManga[];
  trendingWeek: RankedManga[];
  bySource: LabeledCount[];
};

// Small seeded PRNG so the preview looks identical on every load.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

function daysBack(n: number): Date[] {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() - (n - 1 - i));
    return d;
  });
}

function walk(rand: () => number, n: number, start: number, drift: number, noise: number) {
  const out: number[] = [];
  let v = start;
  for (let i = 0; i < n; i++) {
    v = Math.max(0, v + drift + (rand() - 0.5) * noise);
    out.push(Math.round(v));
  }
  return out;
}

const SAMPLE_TITLES = [
  'The Lantern Keeper',
  'Iron Garden',
  'Second Spring at Hollow Pass',
  'Starfall Academy',
  'Ninth Gate Courier',
  'A Quiet Blade',
  'Moonlit Ledger',
  'Salt & Thunder',
  'The Cartographer’s Daughter',
  'Ember Protocol',
];

let cache: { user: ExtendedUserStats; global: ExtendedGlobalStats } | null = null;

export function getMockStats() {
  if (cache) return cache;
  const rand = mulberry32(20261202);

  // --- Activity heatmap: weekends heavier, occasional gaps and binges.
  const days = daysBack(365);
  const activity: DayCount[] = days.map((d) => {
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    const r = rand();
    let value = 0;
    if (r > 0.22) value = Math.round(rand() * (weekend ? 14 : 7));
    if (r > 0.97) value += Math.round(15 + rand() * 25); // binge day
    return { date: isoDay(d), value };
  });
  // A long streak back in the spring, so "longest" beats "current".
  for (let i = 120; i < 151; i++) {
    if (activity[i].value === 0) activity[i].value = 1 + Math.round(rand() * 4);
  }
  // Make sure the last stretch reads as an active streak.
  for (let i = activity.length - 12; i < activity.length; i++) {
    if (activity[i].value === 0) activity[i].value = 1 + Math.round(rand() * 5);
  }

  let currentStreak = 0;
  for (let i = activity.length - 1; i >= 0 && activity[i].value > 0; i--) currentStreak++;
  let longestStreak = 0;
  let run = 0;
  for (const a of activity) {
    run = a.value > 0 ? run + 1 : 0;
    longestStreak = Math.max(longestStreak, run);
  }
  const biggest = activity.reduce((m, a) => (a.value > m.value ? a : m), activity[0]);

  const last90 = days.slice(-90);
  const backlogValues = walk(rand, 90, 640, -1.6, 18);
  const backlogTrend = last90.map((d, i) => ({ date: isoDay(d), value: backlogValues[i] }));

  const topMangaMonth: RankedManga[] = SAMPLE_TITLES.slice(0, 5).map((name, i) => ({
    mangaId: `m${i}`,
    name,
    value: Math.round(62 / (i + 1) + rand() * 6),
    detail: `Ch. ${Math.round(40 + rand() * 180)}`,
  }));

  // Evening-heavy reading curve.
  const byHour = Array.from({ length: 24 }, (_, h) => {
    const evening = Math.exp(-((h - 22) ** 2) / 10) * 120;
    const lunch = Math.exp(-((h - 12.5) ** 2) / 3) * 35;
    const early = h < 3 ? 60 - h * 18 : 0;
    return Math.round(evening + lunch + early + rand() * 8);
  });
  const byWeekday = [182, 96, 104, 88, 112, 151, 214];

  const user: ExtendedUserStats = {
    activity,
    currentStreak,
    longestStreak,
    daysToCatchUp: 87,
    percentile: 73,
    backlogTrend,
    topMangaMonth,
    byHour,
    byWeekday,
    byCategory: [
      { label: 'Reading', value: 48 },
      { label: 'Caught up', value: 31 },
      { label: 'Plan to read', value: 22 },
      { label: 'On hold', value: 9 },
      { label: 'Dropped', value: 4 },
    ],
    bySource: [
      { label: 'MangaDex', value: 52 },
      { label: 'Asura', value: 27 },
      { label: 'Comick', value: 18 },
      { label: 'Bato', value: 11 },
      { label: 'Other', value: 6 },
    ],
    topAuthors: [
      { label: 'Aoi Takamura', value: 412 },
      { label: 'Ren Kisaragi', value: 298 },
      { label: 'Mina Okabe', value: 241 },
      { label: 'Jun Hasegawa', value: 176 },
      { label: 'S. Morrow', value: 133 },
    ],
    records: {
      biggestDay: { date: biggest.date, value: biggest.value },
      biggestBinge: { name: SAMPLE_TITLES[1], value: 37, date: isoDay(days[200]) },
      longestTracked: { name: SAMPLE_TITLES[5], since: '2022-03-14' },
      staleSeries: 14,
    },
  };

  const readTrendValues = walk(rand, 90, 2100, 6, 380);
  const global: ExtendedGlobalStats = {
    readTrend: last90.map((d, i) => ({ date: isoDay(d), value: readTrendValues[i] })),
    mangaTrend: walk(rand, 30, 4100, 9, 6),
    chaptersTrend: walk(rand, 30, 380000, 900, 400),
    newMangaTrend: walk(rand, 30, 240, 1, 20),
    newChaptersTrend: walk(rand, 30, 9200, 15, 500),
    readMonthTrend: walk(rand, 30, 61000, 120, 2500),
    activeReaders7: 318,
    activeReadersPrev7: 296,
    avgLibrarySize: 64.2,
    avgReadPerUser: 2843,
    mostTracked: SAMPLE_TITLES.slice(2, 10).map((name, i) => ({
      mangaId: `g${i}`,
      name,
      value: Math.round(190 / (1 + i * 0.35) + rand() * 10),
      detail: ['MangaDex', 'Asura', 'Comick'][i % 3],
    })),
    trendingWeek: [3, 7, 0, 9, 4].map((t, i) => ({
      mangaId: `t${i}`,
      name: SAMPLE_TITLES[t],
      value: Math.round(1400 / (i + 1.4) + rand() * 40),
      detail: `${Math.round(30 + rand() * 80)} readers`,
    })),
    bySource: [
      { label: 'MangaDex', value: 1820 },
      { label: 'Asura', value: 964 },
      { label: 'Comick', value: 702 },
      { label: 'Bato', value: 388 },
      { label: 'Other', value: 241 },
    ],
  };

  cache = { user, global };
  return cache;
}
