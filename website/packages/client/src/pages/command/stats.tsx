import { useState } from 'react';
import ErrorState from '../../components/ErrorState';
import { useQuery } from '@tanstack/react-query';
import { fetchPath } from '../../vars';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { StatCard, StatGrid, UserStatCards } from '../../components/statcard';
import {
  ActivityHeatmap,
  BarList,
  ChartCard,
  ChartRow,
  ColumnChart,
  HighlightGrid,
  HighlightTile,
  RankedMangaList,
  TrendChart,
} from '../../components/stats/charts';
import { getMockStats } from './stats/mockStats';
import MenuBookIcon from '@mui/icons-material/MenuBookOutlined';
import LibraryBooksIcon from '@mui/icons-material/LibraryBooksOutlined';
import NewReleasesIcon from '@mui/icons-material/NewReleasesOutlined';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutlined';
import AutoStoriesIcon from '@mui/icons-material/AutoStoriesOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartmentOutlined';
import EmojiEventsIcon from '@mui/icons-material/EmojiEventsOutlined';
import HourglassBottomIcon from '@mui/icons-material/HourglassBottomOutlined';
import LeaderboardIcon from '@mui/icons-material/LeaderboardOutlined';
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
};

async function fetchUserMangaStats(): Promise<StatsResponse> {
  const resp = await fetch(`${fetchPath}/api/data/pull/userStats`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
  });
  if (!resp.ok) {
    throw new Error('Unable to fetch User Stats!');
  }
  return resp.json();
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const hourLabel = (h: number) => `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`;
const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

export default function Stats() {
  const { data, isError, refetch } = useQuery({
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

  // PREVIEW: sample data for sections that don't have an endpoint yet.
  const mock = getMockStats();

  const [backlogRange, setBacklogRange] = useState<30 | 90>(90);
  const [topRange, setTopRange] = useState<'month' | 'all'>('month');
  const [timeTab, setTimeTab] = useState(0);
  const [libraryTab, setLibraryTab] = useState(0);

  if (isError || !data)
    return <ErrorState message="Couldn't load your stats." onRetry={() => refetch()} />;

  const { userStats, globalStats } = data;
  const u = mock.user;
  const g = mock.global;

  const topManga =
    topRange === 'month'
      ? u.topMangaMonth
      : u.topMangaMonth
          .map((m, i) => ({ ...m, value: m.value * (9 - i) }))
          .sort((a, b) => b.value - a.value);
  const peakHour = u.byHour.indexOf(Math.max(...u.byHour));
  const peakDay = u.byWeekday.indexOf(Math.max(...u.byWeekday));

  return (
    <Box
      sx={{ p: { xs: 2, sm: 3 }, maxWidth: 1200, display: 'flex', flexDirection: 'column', gap: 3 }}
    >
      <Alert severity="info" variant="outlined">
        Design preview. Sections marked <strong>Preview</strong> use sample data; the rest is live.
      </Alert>

      {/* ------------------------------------------------------------------ */}
      <Box
        component="section"
        sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}
      >
        <SectionTitle title="You" subtitle="Your reading across all tracked manga" />
        <UserStatCards stats={userStats} />

        <SubsectionTitle title="Habits" preview />
        <HighlightGrid>
          <HighlightTile
            icon={<LocalFireDepartmentIcon />}
            label="Current streak"
            value={`${u.currentStreak} days`}
            detail="Read something every day"
          />
          <HighlightTile
            icon={<EmojiEventsIcon />}
            label="Longest streak"
            value={`${u.longestStreak} days`}
            detail="Personal best"
          />
          <HighlightTile
            icon={<HourglassBottomIcon />}
            label="Time to catch up"
            value={u.daysToCatchUp ? `~${u.daysToCatchUp} days` : 'Caught up'}
            detail="At your 30-day pace"
          />
          <HighlightTile
            icon={<LeaderboardIcon />}
            label="This month"
            value={`Top ${100 - u.percentile}%`}
            detail={`Out-read ${u.percentile}% of readers`}
          />
        </HighlightGrid>

        <ChartCard
          title="Reading activity"
          subtitle="Chapters read per day, last 12 months"
          action={<PreviewChip />}
        >
          <ActivityHeatmap data={u.activity} />
        </ChartCard>

        <ChartRow>
          <ChartCard
            title="Backlog"
            subtitle="Unread chapters across your library"
            action={
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                <PreviewChip />
                <ToggleButtonGroup
                  size="small"
                  exclusive
                  value={backlogRange}
                  onChange={(_, v) => v && setBacklogRange(v)}
                >
                  <ToggleButton value={30}>30d</ToggleButton>
                  <ToggleButton value={90}>90d</ToggleButton>
                </ToggleButtonGroup>
              </Box>
            }
          >
            <TrendChart data={u.backlogTrend.slice(-backlogRange)} valueLabel="unread chapters" />
          </ChartCard>

          <ChartCard
            title="Most read"
            subtitle={
              topRange === 'month' ? 'Chapters read in the last 30 days' : 'Chapters read all time'
            }
            action={
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                <PreviewChip />
                <ToggleButtonGroup
                  size="small"
                  exclusive
                  value={topRange}
                  onChange={(_, v) => v && setTopRange(v)}
                >
                  <ToggleButton value="month">Month</ToggleButton>
                  <ToggleButton value="all">All</ToggleButton>
                </ToggleButtonGroup>
              </Box>
            }
          >
            <RankedMangaList items={topManga} unit="ch" />
          </ChartCard>
        </ChartRow>

        <ChartRow>
          <ChartCard
            title="When you read"
            subtitle={
              timeTab === 0
                ? `Most active around ${hourLabel(peakHour)}m`
                : `${WEEKDAYS[peakDay]} is your biggest reading day`
            }
            action={<PreviewChip />}
          >
            <Tabs
              value={timeTab}
              onChange={(_, v) => setTimeTab(v)}
              sx={{ minHeight: 32, mb: 2, '& .MuiTab-root': { minHeight: 32, py: 0.5 } }}
            >
              <Tab label="Time of day" />
              <Tab label="Day of week" />
            </Tabs>
            {timeTab === 0 ? (
              <ColumnChart
                values={u.byHour}
                labels={u.byHour.map((_, h) => hourLabel(h))}
                tickEvery={3}
                tooltip={(v, h) => `${hourLabel(h)}m: ${v.toLocaleString()} chapters`}
              />
            ) : (
              <ColumnChart
                values={u.byWeekday}
                labels={WEEKDAYS}
                tooltip={(v, d) => `${WEEKDAYS[d]}: ${v.toLocaleString()} chapters`}
              />
            )}
          </ChartCard>

          <ChartCard title="Your library" action={<PreviewChip />}>
            <Tabs
              value={libraryTab}
              onChange={(_, v) => setLibraryTab(v)}
              sx={{ minHeight: 32, mb: 2, '& .MuiTab-root': { minHeight: 32, py: 0.5 } }}
            >
              <Tab label="Categories" />
              <Tab label="Sources" />
              <Tab label="Authors" />
            </Tabs>
            {libraryTab === 0 && <BarList items={u.byCategory} unit="manga" showShare />}
            {libraryTab === 1 && <BarList items={u.bySource} unit="manga" showShare />}
            {libraryTab === 2 && <BarList items={u.topAuthors} unit="chapters read" />}
          </ChartCard>
        </ChartRow>

        <SubsectionTitle title="Records" preview />
        <HighlightGrid>
          <HighlightTile
            icon={<BoltIcon />}
            label="Biggest day"
            value={`${u.records.biggestDay.value} chapters`}
            detail={longDate(u.records.biggestDay.date)}
          />
          <HighlightTile
            icon={<WhatshotIcon />}
            label="Biggest binge"
            value={`${u.records.biggestBinge.value} chapters`}
            detail={u.records.biggestBinge.name}
          />
          <HighlightTile
            icon={<HistoryIcon />}
            label="Tracked the longest"
            value={u.records.longestTracked.name}
            detail={`Since ${longDate(u.records.longestTracked.since)}`}
          />
          <HighlightTile
            icon={<BedtimeIcon />}
            label="Gathering dust"
            value={`${u.records.staleSeries} series`}
            detail="Untouched for 90+ days"
          />
        </HighlightGrid>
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
            trend={g.mangaTrend}
          />
          <StatCard
            icon={<MenuBookIcon />}
            label="Tracked chapters"
            value={globalStats.trackedChapters}
            trend={g.chaptersTrend}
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
            trend={g.newMangaTrend}
          />
          <StatCard
            icon={<NewReleasesIcon />}
            label="New chapters (month)"
            value={globalStats.newChapters}
            trend={g.newChaptersTrend}
          />
          <StatCard
            icon={<CalendarMonthIcon />}
            label="Read this month"
            value={globalStats.readThisMonth}
            trend={g.readMonthTrend}
          />
          <StatCard
            icon={<GroupsIcon />}
            label="Active readers (7d)"
            value={g.activeReaders7}
            compareValue={g.activeReadersPrev7}
            compareLabel="vs prior week"
          />
        </StatGrid>

        <ChartRow>
          <ChartCard
            title="Chapters read per day"
            subtitle="All users, last 90 days"
            action={<PreviewChip />}
          >
            <TrendChart data={g.readTrend} valueLabel="chapters" />
          </ChartCard>
          <ChartCard
            title="Trending this week"
            subtitle="Most chapters read in the last 7 days"
            action={<PreviewChip />}
          >
            <RankedMangaList items={g.trendingWeek} unit="ch" />
          </ChartCard>
        </ChartRow>

        <ChartRow>
          <ChartCard
            title="Most tracked"
            subtitle="Series in the most libraries"
            action={<PreviewChip />}
          >
            <RankedMangaList items={g.mostTracked} unit="readers" />
          </ChartCard>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: { xs: 1.5, sm: 2 } }}>
            <ChartCard title="You vs. the average reader" action={<PreviewChip />}>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Library size
                  </Typography>
                  <BarList
                    unit="manga"
                    items={[
                      { label: 'You', value: userStats.readManga ?? 0 },
                      { label: 'Average reader', value: Math.round(g.avgLibrarySize) },
                    ]}
                  />
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Chapters read
                  </Typography>
                  <BarList
                    unit="chapters"
                    items={[
                      { label: 'You', value: Math.round(userStats.readChapters ?? 0) },
                      { label: 'Average reader', value: g.avgReadPerUser },
                    ]}
                  />
                </Box>
              </Box>
            </ChartCard>
            <ChartCard
              title="Sources"
              subtitle="Where tracked manga come from"
              action={<PreviewChip />}
            >
              <BarList items={g.bySource} unit="manga" showShare />
            </ChartCard>
          </Box>
        </ChartRow>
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

function SubsectionTitle({ title, preview }: { title: string; preview?: boolean }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1 }}>
      <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>
        {title}
      </Typography>
      {preview && <PreviewChip />}
    </Box>
  );
}

function PreviewChip() {
  return (
    <Chip label="Preview" size="small" variant="outlined" color="primary" sx={{ height: 22 }} />
  );
}
