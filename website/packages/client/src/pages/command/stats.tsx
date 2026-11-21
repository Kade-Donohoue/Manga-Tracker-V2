import ErrorState from '../../components/ErrorState';
import { useQuery } from '@tanstack/react-query';
import { fetchPath } from '../../vars';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { StatCard, StatGrid, UserStatCards } from '../../components/statcard';
import MenuBookIcon from '@mui/icons-material/MenuBookOutlined';
import LibraryBooksIcon from '@mui/icons-material/LibraryBooksOutlined';
import NewReleasesIcon from '@mui/icons-material/NewReleasesOutlined';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutlined';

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

export default function Stats() {
  const { data, isLoading, isError, refetch } = useQuery({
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

  return (
    <Box
      sx={{ p: { xs: 2, sm: 3 }, maxWidth: 1200, display: 'flex', flexDirection: 'column', gap: 3 }}
    >
      <section>
        <SectionTitle title="You" subtitle="Your reading across all tracked manga" />
        <UserStatCards stats={userStats} />
      </section>

      <section>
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
      </section>
    </Box>
  );
}

function SectionTitle({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <Box sx={{ mb: 1.5 }}>
      <Typography variant="h6" component="h2" sx={{ lineHeight: 1.3 }}>
        {title}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {subtitle}
      </Typography>
    </Box>
  );
}
