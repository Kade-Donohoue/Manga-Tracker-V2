import React from 'react';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Skeleton from '@mui/material/Skeleton';
import Typography from '@mui/material/Typography';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import MenuBookIcon from '@mui/icons-material/MenuBookOutlined';
import MarkunreadIcon from '@mui/icons-material/MarkunreadOutlined';
import LibraryBooksIcon from '@mui/icons-material/LibraryBooksOutlined';
import NewReleasesIcon from '@mui/icons-material/NewReleasesOutlined';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import SpeedIcon from '@mui/icons-material/Speed';
import { Sparkline } from './stats/charts';

const fmt = (n: number, decimals = 0) =>
  n.toLocaleString(undefined, { maximumFractionDigits: decimals });

/** Responsive grid for StatCards: 2 columns on phones, as many as fit above that. */
export function StatGrid({ children }: { children: React.ReactNode }) {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: {
          xs: 'repeat(2, minmax(0, 1fr))',
          sm: 'repeat(auto-fill, minmax(190px, 1fr))',
        },
        gap: { xs: 1.5, sm: 2 },
      }}
    >
      {children}
    </Box>
  );
}

export const StatCard = ({
  label,
  value,
  compareValue,
  icon,
  compareLabel = 'vs prior',
  decimals = 0,
  trend,
  format,
  neutralCompare = false,
}: {
  label: string;
  value: number | null;
  compareValue?: number | null;
  icon?: React.ReactNode;
  compareLabel?: string;
  /** Max decimal places; counts are whole numbers, averages may use 1–2. */
  decimals?: number;
  /** Optional recent history, drawn as a sparkline under the value. */
  trend?: number[];
  /** Custom display for the value and the change, e.g. durations. Overrides `decimals`. */
  format?: (n: number) => string;
  /** Grey instead of green/red, for changes that are neither good nor bad. */
  neutralCompare?: boolean;
}) => {
  const show = (n: number) => (format ? format(n) : fmt(n, decimals));
  const hasValue = typeof value === 'number';
  const hasCompare = hasValue && typeof compareValue === 'number' && compareValue !== value;
  const diff = hasCompare ? value! - compareValue! : 0;
  const isUp = diff > 0;

  return (
    <Card
      sx={{
        p: { xs: 1.5, sm: 2 },
        display: 'flex',
        flexDirection: 'column',
        gap: 0.5,
        minWidth: 0,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, color: 'text.secondary' }}>
        {icon && (
          <Box component="span" sx={{ display: 'flex', '& svg': { fontSize: 18 } }}>
            {icon}
          </Box>
        )}
        <Typography variant="caption" sx={{ fontWeight: 500, lineHeight: 1.3 }}>
          {label}
        </Typography>
      </Box>

      <Typography
        component="div"
        sx={{ fontSize: { xs: '1.5rem', sm: '1.9rem' }, fontWeight: 700, lineHeight: 1.15 }}
      >
        {hasValue ? show(value!) : <Skeleton variant="text" width="60%" />}
      </Typography>

      {trend && trend.length > 1 && <Sparkline values={trend} />}

      {hasCompare && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.5,
            color: neutralCompare ? 'text.secondary' : isUp ? 'success.main' : 'error.main',
          }}
        >
          {isUp ? (
            <TrendingUpIcon sx={{ fontSize: 16 }} />
          ) : (
            <TrendingDownIcon sx={{ fontSize: 16 }} />
          )}
          <Typography variant="caption" sx={{ fontWeight: 600 }}>
            {isUp ? '+' : '−'}
            {show(Math.abs(diff))}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {compareLabel}
          </Typography>
        </Box>
      )}
    </Card>
  );
};

/** Per-user reading stats, as returned by the server's `getLiveUserStats`. */
export interface UserStats {
  readChapters: number | null;
  trackedChapters?: number | null;
  chaptersUnread?: number | null;
  unreadManga?: number | null;
  readManga?: number | null;
  readThisMonth: number | null;
  averagePerDay: number | null;
  priorAveragePerDay?: number | null;
}

/** The standard set of user stat cards, shared by the Stats page and the friend dialog. */
export function UserStatCards({ stats }: { stats: Partial<UserStats> | null | undefined }) {
  const v = (n: number | null | undefined) => (typeof n === 'number' ? n : null);
  return (
    <StatGrid>
      <StatCard icon={<MenuBookIcon />} label="Chapters read" value={v(stats?.readChapters)} />
      <StatCard
        icon={<MarkunreadIcon />}
        label="Chapters unread"
        value={v(stats?.chaptersUnread)}
      />
      <StatCard icon={<LibraryBooksIcon />} label="Tracked manga" value={v(stats?.readManga)} />
      <StatCard
        icon={<NewReleasesIcon />}
        label="Manga with unread"
        value={v(stats?.unreadManga)}
      />
      <StatCard
        icon={<CalendarMonthIcon />}
        label="Read this month"
        value={v(stats?.readThisMonth)}
      />
      <StatCard
        icon={<SpeedIcon />}
        label="Avg. chapters / day"
        value={v(stats?.averagePerDay)}
        compareValue={v(stats?.priorAveragePerDay)}
        compareLabel="vs last period"
        decimals={1}
      />
    </StatGrid>
  );
}
