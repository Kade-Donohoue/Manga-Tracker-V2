import React, { useEffect, useMemo, useRef } from 'react';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import LinearProgress from '@mui/material/LinearProgress';
import Skeleton from '@mui/material/Skeleton';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { alpha, useTheme, type SxProps, type Theme } from '@mui/material/styles';
import { useMeasure } from 'react-use';
import { ActivityCalendar } from 'react-activity-calendar';
import { BarChart } from '@mui/x-charts/BarChart';
import { LineChart, lineClasses } from '@mui/x-charts/LineChart';
import { SparkLineChart } from '@mui/x-charts/SparkLineChart';
import { chartsGridClasses } from '@mui/x-charts/ChartsGrid';

const fmt = (n: number, decimals = 0) =>
  n.toLocaleString(undefined, { maximumFractionDigits: decimals });

const parseDay = (iso: string) => new Date(`${iso}T12:00:00`);
const fmtDay = (iso: string, opts: Intl.DateTimeFormatOptions = {}) =>
  parseDay(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...opts });

/* -------------------------------------------------------------------------- */
/* Layout                                                                     */
/* -------------------------------------------------------------------------- */

export function ChartCard({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card sx={{ p: { xs: 1.5, sm: 2 }, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, mb: 1.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 600, lineHeight: 1.3 }}>
            {title}
          </Typography>
          {subtitle && (
            <Typography variant="caption" color="text.secondary">
              {subtitle}
            </Typography>
          )}
        </Box>
        {action}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>{children}</Box>
    </Card>
  );
}

/** Two equal columns on desktop, stacked on mobile. */
export function ChartRow({ children }: { children: React.ReactNode }) {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' },
        gap: { xs: 1.5, sm: 2 },
      }}
    >
      {children}
    </Box>
  );
}

/* -------------------------------------------------------------------------- */
/* Activity heatmap (react-activity-calendar)                                 */
/* -------------------------------------------------------------------------- */

/** Chapter-count thresholds for levels 1–4 (0 = no reading). */
const LEVELS = [1, 4, 8, 15];
const BLOCK_MARGIN = 3;
const WEEKDAY_LABEL_WIDTH = 32;

/** `data` undefined shows the calendar's loading state. */
export function ActivityHeatmap({ data }: { data: { date: string; value: number }[] | undefined }) {
  const theme = useTheme();
  const [measureRef, { width }] = useMeasure<HTMLDivElement>();
  const calendarRef = useRef<HTMLElement>(null);

  // On narrow screens the calendar scrolls; start at the most recent weeks, not a year ago
  useEffect(() => {
    const root = calendarRef.current;
    if (!root) return;
    // Wait a frame: the calendar finishes sizing its blocks after this effect runs
    const frame = requestAnimationFrame(() => {
      const scroller = [root, ...root.querySelectorAll<HTMLElement>('*')].find(
        (el) => getComputedStyle(el).overflowX === 'auto'
      );
      if (scroller) scroller.scrollLeft = scroller.scrollWidth;
    });
    return () => cancelAnimationFrame(frame);
  }, [width, data]);

  const levelColors = useMemo(
    () => [
      alpha(theme.palette.text.secondary, 0.12),
      alpha(theme.palette.primary.main, 0.3),
      alpha(theme.palette.primary.main, 0.5),
      alpha(theme.palette.primary.main, 0.75),
      theme.palette.primary.main,
    ],
    [theme]
  );

  const activities = useMemo(
    () =>
      (data ?? []).map((d) => ({
        date: d.date,
        count: d.value,
        level: LEVELS.filter((t) => d.value >= t).length,
      })),
    [data]
  );

  // Grow blocks to fill wide cards; the calendar scrolls horizontally on narrow ones
  const weeks = Math.ceil((data?.length ?? 365) / 7) + 1;
  const blockSize = Math.max(
    10,
    Math.min(18, Math.floor((width - WEEKDAY_LABEL_WIDTH) / weeks) - BLOCK_MARGIN)
  );
  const active = data?.filter((d) => d.value > 0).length ?? 0;

  const levelLabel = (level: number) =>
    level === 0
      ? 'No reading'
      : level === LEVELS.length
        ? `${LEVELS[level - 1]}+ chapters`
        : `${LEVELS[level - 1]}–${LEVELS[level] - 1} chapters`;

  return (
    <Box
      ref={measureRef}
      sx={{
        minWidth: 0,
        color: 'text.secondary',
        '& .react-activity-calendar__footer': { typography: 'caption' },
      }}
    >
      {!data ? (
        <Skeleton variant="rounded" height={7 * (blockSize + BLOCK_MARGIN) + 48} />
      ) : (
        width > 0 && (
          <ActivityCalendar
            ref={calendarRef}
            data={activities}
            blockSize={blockSize}
            blockMargin={BLOCK_MARGIN}
            blockRadius={2}
            fontSize={11}
            maxLevel={LEVELS.length}
            colorScheme={theme.palette.mode}
            theme={{ light: levelColors, dark: levelColors }}
            showWeekdayLabels={['mon', 'wed', 'fri']}
            labels={{ totalCount: `{{count}} chapters · ${active} active days` }}
            // MUI tooltips so they match the rest of the app
            renderBlock={(block, activity) => (
              <Tooltip
                disableInteractive
                title={`${activity.count ? `${fmt(activity.count)} chapters` : 'No reading'} · ${fmtDay(activity.date, { weekday: 'short', year: 'numeric' })}`}
              >
                {block}
              </Tooltip>
            )}
            renderColorLegend={(block, level) => (
              <Tooltip disableInteractive title={levelLabel(level)}>
                {block}
              </Tooltip>
            )}
          />
        )
      )}
    </Box>
  );
}

/* -------------------------------------------------------------------------- */
/* Trend (area) chart                                                         */
/* -------------------------------------------------------------------------- */

const compact = (n: number) =>
  n.toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 1 });

export function TrendChart({
  data,
  valueLabel,
  height = 200,
}: {
  data: { date: string; value: number }[];
  /** Unit shown in the tooltip, e.g. "chapters". */
  valueLabel: string;
  height?: number;
}) {
  const theme = useTheme();
  return (
    <LineChart
      height={height}
      hideLegend
      grid={{ horizontal: true }}
      margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
      xAxis={[
        {
          scaleType: 'time',
          data: data.map((d) => parseDay(d.date)),
          tickNumber: 4,
          disableLine: true,
          disableTicks: true,
          valueFormatter: (d: Date, ctx) =>
            d.toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
              ...(ctx.location === 'tooltip' && { year: 'numeric' }),
            }),
        },
      ]}
      yAxis={[
        {
          min: 0,
          width: 40,
          tickNumber: 4,
          disableLine: true,
          disableTicks: true,
          valueFormatter: (v: number) => compact(v),
        },
      ]}
      series={[
        {
          data: data.map((d) => d.value),
          area: true,
          showMark: false,
          color: theme.palette.primary.main,
          valueFormatter: (v) => (v === null ? '' : `${fmt(v)} ${valueLabel}`),
        },
      ]}
      sx={{
        [`& .${lineClasses.area}`]: { fillOpacity: 0.15 },
        [`& .${chartsGridClasses.line}`]: { strokeDasharray: '2 4', stroke: theme.palette.divider },
      }}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Sparkline (used inside stat tiles)                                         */
/* -------------------------------------------------------------------------- */

export function Sparkline({ values, height = 28 }: { values: number[]; height?: number }) {
  const theme = useTheme();
  return (
    <Box aria-hidden>
      <SparkLineChart
        data={values}
        height={height}
        curve="natural"
        color={theme.palette.primary.main}
        skipAnimation
      />
    </Box>
  );
}

/* -------------------------------------------------------------------------- */
/* Column chart (e.g. reads by hour)                                          */
/* -------------------------------------------------------------------------- */

export function ColumnChart({
  values,
  labels,
  tickEvery = 1,
  tooltip,
  height = 140,
  highlightMax = true,
}: {
  values: number[];
  labels: string[];
  /** Show every Nth label under the axis. */
  tickEvery?: number;
  /** Tooltip text for a bar. */
  tooltip: (value: number, i: number) => string;
  height?: number;
  highlightMax?: boolean;
}) {
  const theme = useTheme();
  const maxIdx = values.indexOf(Math.max(...values));
  return (
    <BarChart
      height={height}
      hideLegend
      borderRadius={4}
      margin={{ top: 4, right: 0, bottom: 0, left: 0 }}
      xAxis={[
        {
          scaleType: 'band',
          data: labels,
          categoryGapRatio: 0.15,
          disableTicks: true,
          tickLabelInterval: (_v, i) => i % tickEvery === 0,
          colorMap: {
            type: 'ordinal',
            values: labels,
            colors: labels.map((_, i) =>
              highlightMax && i === maxIdx
                ? theme.palette.primary.main
                : alpha(theme.palette.primary.main, 0.45)
            ),
          },
        },
      ]}
      yAxis={[{ position: 'none' }]}
      series={[
        {
          data: values,
          valueFormatter: (v, { dataIndex }) => (v === null ? '' : tooltip(v, dataIndex)),
        },
      ]}
    />
  );
}
/* -------------------------------------------------------------------------- */
/* Horizontal bar list (categories, sources, authors)                         */
/* -------------------------------------------------------------------------- */

export function BarList({
  items,
  unit,
  showShare = false,
}: {
  /** `color` overrides the bar colour, e.g. a category's own colour. */
  items: { label: string; value: number; color?: string }[];
  unit?: string;
  /** Show each row's share of the total next to the value. */
  showShare?: boolean;
}) {
  const max = Math.max(...items.map((i) => i.value), 1);
  const total = items.reduce((s, i) => s + i.value, 0) || 1;
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      {items.map((item) => (
        <Tooltip
          key={item.label}
          title={`${item.label}: ${fmt(item.value)}${unit ? ` ${unit}` : ''} (${fmt((item.value / total) * 100)}%)`}
          placement="top"
          disableInteractive
        >
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 0.25, columnGap: 1 }}>
            <Typography variant="body2" noWrap>
              {item.label}
            </Typography>
            <Typography
              variant="body2"
              sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}
            >
              {fmt(item.value)}
              {showShare && (
                <Typography
                  component="span"
                  variant="caption"
                  color="text.secondary"
                  sx={{ ml: 0.75 }}
                >
                  {fmt((item.value / total) * 100)}%
                </Typography>
              )}
            </Typography>
            <ShareBar
              value={(item.value / max) * 100}
              height={6}
              color={item.color || undefined}
              sx={{ gridColumn: '1 / -1' }}
            />
          </Box>
        </Tooltip>
      ))}
    </Box>
  );
}

/* -------------------------------------------------------------------------- */
/* Ranked manga list                                                          */
/* -------------------------------------------------------------------------- */

export function RankedMangaList({
  items,
  unit,
  format = (n) => fmt(n),
}: {
  items: { mangaId: string; name: string; value: number; detail?: string; cover?: string }[];
  unit?: string;
  /** How to display each value; defaults to a plain number. */
  format?: (n: number) => string;
}) {
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <Box
      component="ol"
      sx={{ m: 0, p: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 1 }}
    >
      {items.map((item, idx) => (
        <Box
          component="li"
          key={item.mangaId}
          sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}
        >
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ width: 14, textAlign: 'right', fontWeight: 600, flexShrink: 0 }}
          >
            {idx + 1}
          </Typography>
          <CoverThumb name={item.name} src={item.cover} />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1 }}>
              <Typography variant="body2" noWrap sx={{ flex: 1, fontWeight: 500 }}>
                {item.name}
              </Typography>
              <Typography
                variant="body2"
                sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}
              >
                {format(item.value)}
                {unit && (
                  <Typography
                    component="span"
                    variant="caption"
                    color="text.secondary"
                    sx={{ ml: 0.5 }}
                  >
                    {unit}
                  </Typography>
                )}
              </Typography>
            </Box>
            {item.detail && (
              <Typography variant="caption" color="text.secondary" noWrap component="div">
                {item.detail}
              </Typography>
            )}
            <ShareBar value={(item.value / max) * 100} height={4} sx={{ mt: 0.5 }} />
          </Box>
        </Box>
      ))}
    </Box>
  );
}

/** Thin MUI progress bar used as a value bar against a neutral track. */
function ShareBar({
  value,
  height,
  color,
  sx,
}: {
  value: number;
  height: number;
  color?: string;
  sx?: SxProps<Theme>;
}) {
  return (
    <LinearProgress
      variant="determinate"
      value={value}
      aria-hidden
      sx={[
        (t) => ({
          height,
          borderRadius: 4,
          bgcolor: alpha(t.palette.text.secondary, 0.12),
          '& .MuiLinearProgress-bar': { borderRadius: 4, ...(color && { bgcolor: color }) },
        }),
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    />
  );
}

function CoverThumb({ name, src }: { name: string; src?: string }) {
  const initials = name
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
  return (
    <Box
      sx={{
        width: 32,
        height: 44,
        borderRadius: 1,
        flexShrink: 0,
        overflow: 'hidden',
        bgcolor: (t) => alpha(t.palette.primary.main, 0.15),
        color: 'primary.main',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 11,
        fontWeight: 700,
      }}
    >
      {src ? (
        <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      ) : (
        initials
      )}
    </Box>
  );
}

/* -------------------------------------------------------------------------- */
/* Highlight tile (streaks, records)                                          */
/* -------------------------------------------------------------------------- */

/** Grid for HighlightTiles — wider minimum than StatGrid so details fit. */
export function HighlightGrid({ children }: { children: React.ReactNode }) {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: {
          xs: 'repeat(2, minmax(0, 1fr))',
          sm: 'repeat(auto-fill, minmax(240px, 1fr))',
        },
        gap: { xs: 1.5, sm: 2 },
      }}
    >
      {children}
    </Box>
  );
}

export function HighlightTile({
  icon,
  label,
  value,
  detail,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
}) {
  return (
    <Card
      sx={{ p: { xs: 1.5, sm: 2 }, display: 'flex', gap: 1.5, alignItems: 'center', minWidth: 0 }}
    >
      <Box
        sx={{
          width: 40,
          height: 40,
          borderRadius: 1,
          flexShrink: 0,
          display: { xs: 'none', sm: 'flex' },
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: (t) => alpha(t.palette.primary.main, 0.12),
          color: 'primary.main',
          '& svg': { fontSize: 22 },
        }}
      >
        {icon}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 500 }}>
          {label}
        </Typography>
        <Typography
          sx={{ fontSize: { xs: '1.1rem', sm: '1.25rem' }, fontWeight: 700, lineHeight: 1.2 }}
        >
          {value}
        </Typography>
        {detail && (
          <Typography variant="caption" color="text.secondary" component="div">
            {detail}
          </Typography>
        )}
      </Box>
    </Card>
  );
}
