import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Typography from '@mui/material/Typography';
import TimerIcon from '@mui/icons-material/TimerOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import ExtensionIcon from '@mui/icons-material/ExtensionOutlined';
import { StatCard, StatGrid } from '../statcard';
import { ChartCard, RankedMangaList } from './charts';

/** Reading-time stats from the server's `getReadingTimeStats`. Times are in ms. */
export interface ReadingTimeStats {
  timedChapters: number;
  excludedChapters: number;
  avgPerChapterMs: number | null;
  avgPerChapter30Ms: number | null;
  priorAvgPerChapter30Ms: number | null;
  time30Ms: number;
  totalMs: number;
  trackingSince: string | null;
  topSeries: { mangaId: string; name: string; totalMs: number; chapters: number; avgMs: number }[];
}

/** "45s", "4m 12s", "14m", "3h 20m", "120h". */
export function formatDuration(ms: number): string {
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 10) return `${totalMin}m ${totalSec % 60}s`;
  if (totalMin < 60) return `${totalMin}m`;
  const hours = Math.floor(totalMin / 60);
  if (hours >= 100) return `${hours}h`;
  return `${hours}h ${totalMin % 60}m`;
}

const sinceLabel = (ts: string) =>
  new Date(`${ts.replace(' ', 'T')}Z`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

export function ReadingTimeSection({ stats }: { stats: ReadingTimeStats | undefined }) {
  // Loading: same layout with skeleton values
  if (!stats) {
    return (
      <StatGrid>
        {['Avg. per chapter', 'Time read (30 days)', 'Total time read', 'Chapters timed'].map(
          (label) => (
            <StatCard key={label} label={label} value={null} />
          )
        )}
      </StatGrid>
    );
  }

  if (stats.timedChapters === 0 && stats.excludedChapters === 0) {
    return (
      <Card sx={{ p: 2, display: 'flex', gap: 1.5, alignItems: 'center' }}>
        <ExtensionIcon color="primary" />
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            No reading time yet
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Time is recorded when you finish a chapter with the browser extension.
          </Typography>
        </Box>
      </Card>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <StatGrid>
        <StatCard
          icon={<TimerIcon />}
          label="Avg. per chapter"
          value={stats.avgPerChapter30Ms ?? stats.avgPerChapterMs}
          compareValue={stats.avgPerChapter30Ms !== null ? stats.priorAvgPerChapter30Ms : null}
          compareLabel="vs prior 30 days"
          format={formatDuration}
          neutralCompare
        />
        <StatCard
          icon={<ScheduleIcon />}
          label="Time read (30 days)"
          value={stats.time30Ms}
          format={formatDuration}
        />
        <StatCard
          icon={<HourglassTopIcon />}
          label="Total time read"
          value={stats.totalMs}
          format={formatDuration}
        />
        <StatCard icon={<FactCheckIcon />} label="Chapters timed" value={stats.timedChapters} />
      </StatGrid>

      {stats.topSeries.length > 0 && (
        <ChartCard
          title="Where your time goes"
          subtitle="Series you've spent the most time reading"
        >
          <RankedMangaList
            format={formatDuration}
            items={stats.topSeries.map((s) => ({
              mangaId: s.mangaId,
              name: s.name,
              value: s.totalMs,
              detail: `${s.chapters} ${s.chapters === 1 ? 'chapter' : 'chapters'} · ${formatDuration(s.avgMs)} avg`,
            }))}
          />
        </ChartCard>
      )}

      {stats.trackingSince && (
        <Typography variant="caption" color="text.secondary">
          Timed since {sinceLabel(stats.trackingSince)} using the browser extension.
          {stats.excludedChapters > 0 &&
            ` ${stats.excludedChapters} ${stats.excludedChapters === 1 ? 'read was' : 'reads were'} left out for taking much longer than usual (e.g. a tab left open).`}
        </Typography>
      )}
    </Box>
  );
}
