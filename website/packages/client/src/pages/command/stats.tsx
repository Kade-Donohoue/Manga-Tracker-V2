import ErrorState from '../../components/ErrorState';
import { useQuery } from '@tanstack/react-query';
import { fetchPath } from '../../vars';
import Box from '@mui/material/Box';
import Skeleton from '@mui/material/Skeleton';
import Typography from '@mui/material/Typography';
import { StatCard, StatGrid, UserStatCards } from '../../components/statcard';
import {
  ActivityHeatmap,
  BarList,
  ChartCard,
  ChartRow,
  HighlightGrid,
  HighlightTile,
} from '../../components/stats/charts';
import { ReadingTimeSection, type ReadingTimeStats } from '../../components/stats/ReadingTime';
import MenuBookIcon from '@mui/icons-material/MenuBookOutlined';
import LibraryBooksIcon from '@mui/icons-material/LibraryBooksOutlined';
import NewReleasesIcon from '@mui/icons-material/NewReleasesOutlined';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutlined';
import AutoStoriesIcon from '@mui/icons-material/AutoStoriesOutlined';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartmentOutlined';
import EmojiEventsIcon from '@mui/icons-material/EmojiEventsOutlined';
import HourglassBottomIcon from '@mui/icons-material/HourglassBottomOutlined';
import BoltIcon from '@mui/icons-material/BoltOutlined';
import WhatshotIcon from '@mui/icons-material/WhatshotOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import BedtimeIcon from '@mui/icons-material/BedtimeOutlined';

type StatsResponse = {
  userStats: {
    readChapters: number | null;
    trackedChapters: number | null;
    chaptersUnread: number | null;
    unreadManga: number | null;
    readManga: number | null;
    readThisMonth: number | null;
    averagePerDay: number | null;
    priorAveragePerDay: number | null;
  };
  globalStats: {
    mangaCount: number | null;
    trackedChapters: number | null;
    /** Already returned by the server, previously unused. */
    readChapters?: number | null;
    newManga: number | null;
    newChapters: number | null;
    readThisMonth: number | null;
  };
  /** Missing from older servers; treated as "nothing recorded yet". */
  readingTime?: ReadingTimeStats;
  /** Streaks, heatmap, records and library breakdowns (server `getUserActivityStats`). */
  activity?: UserActivityStats;
  /** Manga tracked by at least one user, by source. */
  globalSources?: { label: string; value: number }[];
};

type UserActivityStats = {
  heatmap: { date: string; value: number }[];
  currentStreak: number;
  longestStreak: number;
  records: {
    biggestDay: { date: string; value: number } | null;
    biggestBinge: { mangaId: string; name: string; date: string; value: number } | null;
    longestTracked: { mangaId: string; name: string; since: string } | null;
    staleSeries: number;
  };
  byCategory: { label: string; value: number; color: string }[];
  bySource: { label: string; value: number }[];
};

async function fetchUserMangaStats(): Promise<StatsResponse> {
  const resp = await fetch(`${fetchPath}/api/data/pull/userStats`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    // So days and streaks follow the reader's local midnight
    body: JSON.stringify({ tzOffset: new Date().getTimezoneOffset() }),
  });
  if (!resp.ok) {
    throw new Error('Unable to fetch User Stats!');
  }
  return resp.json();
}

const NO_READING_TIME: ReadingTimeStats = {
  timedChapters: 0,
  excludedChapters: 0,
  avgPerChapterMs: null,
  avgPerChapter30Ms: null,
  priorAvgPerChapter30Ms: null,
  time30Ms: 0,
  totalMs: 0,
  trackingSince: null,
  topSeries: [],
};

const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

export default function Stats() {
  const { data, isError, isPlaceholderData, refetch } = useQuery({
    queryKey: ['userManga', 'stats'],
    queryFn: fetchUserMangaStats,
    placeholderData: {
      userStats: {
        readChapters: null,
        trackedChapters: null,
        chaptersUnread: null,
        unreadManga: null,
        readManga: null,
        readThisMonth: null,
        averagePerDay: null,
        priorAveragePerDay: null,
      },
      globalStats: {
        mangaCount: null,
        trackedChapters: null,
        readChapters: null,
        newManga: null,
        newChapters: null,
        readThisMonth: null,
      },
    },
    meta: {
      errorMessage: 'Failed to get Your Stats!',
    },
    staleTime: 5 * 60 * 1000,
  });

  if (isError || !data)
    return <ErrorState message="Couldn't load your stats." onRetry={() => refetch()} />;

  const { userStats, globalStats } = data;

  const activity = isPlaceholderData ? undefined : data.activity;
  const loading = <Skeleton variant="text" width={90} />;
  const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
  const chapters = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'chapter' : 'chapters'}`;
  // Unread chapters at the current 30-day reading pace
  const daysToCatchUp =
    userStats.chaptersUnread !== null && userStats.averagePerDay
      ? Math.ceil(userStats.chaptersUnread / userStats.averagePerDay)
      : null;

  return (
    <Box
      sx={{ p: { xs: 2, sm: 3 }, maxWidth: 1200, display: 'flex', flexDirection: 'column', gap: 3 }}
    >
      {/* ------------------------------------------------------------------ */}
      <Box
        component="section"
        sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}
      >
        <SectionTitle title="You" subtitle="Your reading across all tracked manga" />
        <UserStatCards stats={userStats} />

        <ChartRow>
          <ChartCard title="Your categories" subtitle="Manga in categories with stats enabled">
            <Breakdown items={activity?.byCategory} />
          </ChartCard>
          <ChartCard title="Your sources" subtitle="Where your tracked manga come from">
            <Breakdown items={activity?.bySource} />
          </ChartCard>
        </ChartRow>

        <SubsectionTitle title="Records" />
        <HighlightGrid>
          <HighlightTile
            icon={<BoltIcon />}
            label="Biggest day"
            value={
              !activity
                ? loading
                : activity.records.biggestDay
                  ? chapters(activity.records.biggestDay.value)
                  : '—'
            }
            detail={activity?.records.biggestDay && longDate(activity.records.biggestDay.date)}
          />
          <HighlightTile
            icon={<WhatshotIcon />}
            label="Biggest binge"
            value={
              !activity
                ? loading
                : activity.records.biggestBinge
                  ? chapters(activity.records.biggestBinge.value)
                  : '—'
            }
            detail={
              activity?.records.biggestBinge &&
              `${activity.records.biggestBinge.name} · ${longDate(activity.records.biggestBinge.date)}`
            }
          />
          <HighlightTile
            icon={<HistoryIcon />}
            label="Tracked the longest"
            value={!activity ? loading : (activity.records.longestTracked?.name ?? '—')}
            detail={
              activity?.records.longestTracked &&
              `Since ${longDate(activity.records.longestTracked.since)}`
            }
          />
          <HighlightTile
            icon={<BedtimeIcon />}
            label="Gathering dust"
            value={!activity ? loading : `${activity.records.staleSeries} series`}
            detail="Unread, untouched for 90+ days"
          />
        </HighlightGrid>

        <SubsectionTitle title="Reading time" />
        <ReadingTimeSection
          stats={isPlaceholderData ? undefined : (data.readingTime ?? NO_READING_TIME)}
        />

        <SubsectionTitle title="Habits" />
        <HighlightGrid>
          <HighlightTile
            icon={<LocalFireDepartmentIcon />}
            label="Current streak"
            value={activity ? days(activity.currentStreak) : loading}
            detail={
              activity &&
              (activity.currentStreak ? 'Read something every day' : 'Read a chapter to start one')
            }
          />
          <HighlightTile
            icon={<EmojiEventsIcon />}
            label="Longest streak"
            value={activity ? days(activity.longestStreak) : loading}
            detail="Personal best"
          />
          <HighlightTile
            icon={<HourglassBottomIcon />}
            label="Time to catch up"
            value={
              userStats.chaptersUnread === null
                ? loading
                : userStats.chaptersUnread <= 0
                  ? 'Caught up'
                  : daysToCatchUp
                    ? `~${days(daysToCatchUp)}`
                    : '—'
            }
            detail={
              userStats.chaptersUnread === null
                ? undefined
                : daysToCatchUp || userStats.chaptersUnread <= 0
                  ? 'At your 30-day pace'
                  : 'No reading in the last 30 days'
            }
          />
        </HighlightGrid>

        <ChartCard title="Reading activity" subtitle="Chapters read per day, last 12 months">
          <ActivityHeatmap data={activity?.heatmap} />
        </ChartCard>
      </Box>

      {/* ------------------------------------------------------------------ */}
      <Box
        component="section"
        sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}
      >
        <SectionTitle title="Everyone" subtitle="Totals across all Manga Tracker users" />
        <StatGrid>
          <StatCard
            icon={<LibraryBooksIcon />}
            label="Tracked manga"
            value={globalStats.mangaCount}
          />
          <StatCard
            icon={<MenuBookIcon />}
            label="Tracked chapters"
            value={globalStats.trackedChapters}
          />
          <StatCard
            icon={<AutoStoriesIcon />}
            label="Chapters read (all time)"
            value={globalStats.readChapters ?? null}
          />
          <StatCard
            icon={<AddCircleOutlineIcon />}
            label="New manga (month)"
            value={globalStats.newManga}
          />
          <StatCard
            icon={<NewReleasesIcon />}
            label="New chapters (month)"
            value={globalStats.newChapters}
          />
          <StatCard
            icon={<CalendarMonthIcon />}
            label="Read this month"
            value={globalStats.readThisMonth}
          />
        </StatGrid>

        <ChartCard title="Sources" subtitle="Where manga tracked across the site come from">
          <Breakdown items={isPlaceholderData ? undefined : (data.globalSources ?? [])} />
        </ChartCard>
      </Box>
    </Box>
  );
}

function SectionTitle({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <Box>
      <Typography variant="h6" component="h2" sx={{ lineHeight: 1.3 }}>
        {title}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {subtitle}
      </Typography>
    </Box>
  );
}

function SubsectionTitle({ title }: { title: string }) {
  return (
    <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600, mt: 1 }}>
      {title}
    </Typography>
  );
}

/** Bar list of counts with a loading skeleton and an empty state. */
function Breakdown({
  items,
}: {
  items: { label: string; value: number; color?: string }[] | undefined;
}) {
  if (!items) return <Skeleton variant="rounded" height={160} />;
  if (items.length === 0)
    return (
      <Typography variant="body2" color="text.secondary">
        Nothing tracked yet.
      </Typography>
    );
  return <BarList items={items} unit="manga" showShare />;
}
