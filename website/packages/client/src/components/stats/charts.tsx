import React, { useEffect, useMemo, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import LinearProgress from '@mui/material/LinearProgress';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { alpha, useTheme, type SxProps, type Theme } from '@mui/material/styles';
import { useMeasure } from 'react-use';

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

/** Floating tooltip positioned inside a `position: relative` parent. */
function ChartTooltip({
  x,
  y,
  containerWidth,
  children,
}: {
  x: number;
  y: number;
  containerWidth: number;
  children: React.ReactNode;
}) {
  const flip = x > containerWidth - 140;
  return (
    <Box
      role="status"
      sx={{
        position: 'absolute',
        left: x,
        top: y,
        transform: `translate(${flip ? 'calc(-100% - 12px)' : '12px'}, -50%)`,
        pointerEvents: 'none',
        bgcolor: 'background.raised',
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
        px: 1,
        py: 0.5,
        boxShadow: 3,
        whiteSpace: 'nowrap',
        zIndex: 2,
      }}
    >
      {children}
    </Box>
  );
}

/* -------------------------------------------------------------------------- */
/* Activity heatmap                                                           */
/* -------------------------------------------------------------------------- */

const GAP = 3;
const MIN_STEP = 14;
const MAX_STEP = 22;
const LEFT = 28;
const TOP = 16;
/** Chapter-count thresholds for levels 1–4 (0 = no reading). */
const LEVELS = [1, 4, 8, 15];

export function ActivityHeatmap({ data }: { data: { date: string; value: number }[] }) {
  const theme = useTheme();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [measureRef, { width: available }] = useMeasure<HTMLDivElement>();
  const [hover, setHover] = useState<{ x: number; y: number; i: number } | null>(null);

  const colors = useMemo(
    () => [
      alpha(theme.palette.text.secondary, 0.12),
      alpha(theme.palette.primary.main, 0.3),
      alpha(theme.palette.primary.main, 0.5),
      alpha(theme.palette.primary.main, 0.75),
      theme.palette.primary.main,
    ],
    [theme]
  );
  const level = (v: number) => LEVELS.filter((t) => v >= t).length;

  const offset = data.length ? parseDay(data[0].date).getDay() : 0;
  const weeks = Math.ceil((data.length + offset) / 7);
  // Grow cells to fill the card on wide screens; scroll horizontally on narrow ones.
  const STEP = Math.max(MIN_STEP, Math.min(MAX_STEP, Math.floor((available - LEFT) / weeks) || 0));
  const CELL = STEP - GAP;
  const width = LEFT + weeks * STEP;
  const height = TOP + 7 * STEP;

  const months = useMemo(() => {
    const out: { x: number; label: string }[] = [];
    let last = -1;
    data.forEach((d, i) => {
      const date = parseDay(d.date);
      const col = Math.floor((i + offset) / 7);
      if (date.getMonth() !== last && date.getDate() <= 7) {
        last = date.getMonth();
        out.push({
          x: LEFT + col * STEP,
          label: date.toLocaleString(undefined, { month: 'short' }),
        });
      }
    });
    return out;
  }, [data, offset, STEP]);

  // Most recent weeks matter most — start scrolled to the right on narrow screens.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [available]);

  const total = data.reduce((s, d) => s + d.value, 0);
  const active = data.filter((d) => d.value > 0).length;
  const hovered = hover ? data[hover.i] : null;

  return (
    <Box ref={measureRef} sx={{ minWidth: 0 }}>
      <Box sx={{ position: 'relative' }}>
        <Box ref={scrollRef} sx={{ overflowX: 'auto', pb: 0.5 }}>
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`Reading activity: ${fmt(total)} chapters over ${active} active days in the last year`}
            onMouseLeave={() => setHover(null)}
            style={{ display: 'block' }}
          >
            {months.map((m) => (
              <text
                key={`${m.label}-${m.x}`}
                x={m.x}
                y={10}
                fontSize={10}
                fill={theme.palette.text.secondary}
              >
                {m.label}
              </text>
            ))}
            {['Mon', 'Wed', 'Fri'].map((d, i) => (
              <text
                key={d}
                x={0}
                y={TOP + (i * 2 + 1) * STEP + CELL - 2}
                fontSize={10}
                fill={theme.palette.text.secondary}
              >
                {d}
              </text>
            ))}
            {data.map((d, i) => {
              const col = Math.floor((i + offset) / 7);
              const row = (i + offset) % 7;
              const x = LEFT + col * STEP;
              const y = TOP + row * STEP;
              return (
                <rect
                  key={d.date}
                  x={x}
                  y={y}
                  width={CELL}
                  height={CELL}
                  rx={2}
                  fill={colors[level(d.value)]}
                  stroke={hover?.i === i ? theme.palette.text.primary : 'none'}
                  strokeWidth={1}
                  onMouseEnter={() => {
                    const scroll = scrollRef.current?.scrollLeft ?? 0;
                    setHover({ x: x - scroll + CELL, y: y + CELL / 2, i });
                  }}
                />
              );
            })}
          </svg>
        </Box>
        {hover && hovered && (
          <ChartTooltip
            x={hover.x}
            y={hover.y}
            containerWidth={scrollRef.current?.clientWidth ?? 0}
          >
            <Typography variant="caption" sx={{ fontWeight: 600, display: 'block' }}>
              {hovered.value ? `${fmt(hovered.value)} chapters` : 'No reading'}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {fmtDay(hovered.date, { weekday: 'short', year: 'numeric' })}
            </Typography>
          </ChartTooltip>
        )}
      </Box>

      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 1,
          mt: 1,
        }}
      >
        <Typography variant="caption" color="text.secondary">
          {fmt(total)} chapters · {active} active days
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <Typography variant="caption" color="text.secondary" sx={{ mr: 0.5 }}>
            Less
          </Typography>
          {colors.map((c, i) => (
            <Tooltip
              key={c}
              title={
                i === 0
                  ? 'No reading'
                  : i === LEVELS.length
                    ? `${LEVELS[i - 1]}+ chapters`
                    : `${LEVELS[i - 1]}–${LEVELS[i] - 1} chapters`
              }
            >
              <Box sx={{ width: 11, height: 11, borderRadius: '2px', bgcolor: c }} />
            </Tooltip>
          ))}
          <Typography variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
            More
          </Typography>
        </Box>
      </Box>
    </Box>
  );
}

/* -------------------------------------------------------------------------- */
/* Trend (area) chart with crosshair                                          */
/* -------------------------------------------------------------------------- */

function niceTicks(max: number, count = 4) {
  if (max <= 0) return [0];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(v);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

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
  const [ref, { width }] = useMeasure<HTMLDivElement>();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradientId = useMemo(() => `trend-${Math.random().toString(36).slice(2)}`, []);

  const pad = { l: 40, r: 8, t: 8, b: 22 };
  const innerW = Math.max(0, width - pad.l - pad.r);
  const innerH = height - pad.t - pad.b;
  const max = Math.max(...data.map((d) => d.value), 0);
  const ticks = niceTicks(max);
  const yMax = ticks[ticks.length - 1] || 1;

  const x = (i: number) => pad.l + (data.length > 1 ? (i / (data.length - 1)) * innerW : 0);
  const y = (v: number) => pad.t + innerH - (v / yMax) * innerH;

  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d.value)}`).join('');
  const area = `${line}L${x(data.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  const xLabelIdx = [
    0,
    Math.floor(data.length / 3),
    Math.floor((2 * data.length) / 3),
    data.length - 1,
  ];

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - rect.left) / rect.width;
    setHoverIdx(Math.max(0, Math.min(data.length - 1, Math.round(rel * (data.length - 1)))));
  };

  const h = hoverIdx !== null ? data[hoverIdx] : null;
  const first = data[0]?.value ?? 0;
  const last = data[data.length - 1]?.value ?? 0;

  return (
    <Box ref={ref} sx={{ position: 'relative', width: '100%' }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`${valueLabel} from ${fmt(first)} to ${fmt(last)} over ${data.length} days`}
          style={{ display: 'block' }}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={theme.palette.primary.main} stopOpacity={0.22} />
              <stop offset="100%" stopColor={theme.palette.primary.main} stopOpacity={0} />
            </linearGradient>
          </defs>

          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={pad.l}
                x2={width - pad.r}
                y1={y(t)}
                y2={y(t)}
                stroke={theme.palette.divider}
                strokeDasharray={t === 0 ? undefined : '2 4'}
              />
              <text
                x={pad.l - 6}
                y={y(t) + 3}
                fontSize={10}
                textAnchor="end"
                fill={theme.palette.text.secondary}
              >
                {compact(t)}
              </text>
            </g>
          ))}

          {xLabelIdx.map((i, n) => (
            <text
              key={i}
              x={x(i)}
              y={height - 6}
              fontSize={10}
              textAnchor={n === 0 ? 'start' : n === xLabelIdx.length - 1 ? 'end' : 'middle'}
              fill={theme.palette.text.secondary}
            >
              {data[i] && fmtDay(data[i].date)}
            </text>
          ))}

          <path d={area} fill={`url(#${gradientId})`} />
          <path
            d={line}
            fill="none"
            stroke={theme.palette.primary.main}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {h && hoverIdx !== null && (
            <g pointerEvents="none">
              <line
                x1={x(hoverIdx)}
                x2={x(hoverIdx)}
                y1={pad.t}
                y2={pad.t + innerH}
                stroke={theme.palette.text.secondary}
                strokeOpacity={0.5}
              />
              <circle
                cx={x(hoverIdx)}
                cy={y(h.value)}
                r={4.5}
                fill={theme.palette.primary.main}
                stroke={theme.palette.background.paper}
                strokeWidth={2}
              />
            </g>
          )}

          <rect
            x={pad.l}
            y={0}
            width={innerW}
            height={height}
            fill="transparent"
            onPointerMove={onMove}
            onPointerLeave={() => setHoverIdx(null)}
          />
        </svg>
      )}
      {h && hoverIdx !== null && (
        <ChartTooltip x={x(hoverIdx)} y={y(h.value)} containerWidth={width}>
          <Typography variant="caption" sx={{ fontWeight: 600, display: 'block' }}>
            {fmt(h.value)} {valueLabel}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {fmtDay(h.date, { year: 'numeric' })}
          </Typography>
        </ChartTooltip>
      )}
    </Box>
  );
}

/* -------------------------------------------------------------------------- */
/* Sparkline (used inside stat tiles)                                         */
/* -------------------------------------------------------------------------- */

export function Sparkline({ values, height = 28 }: { values: number[]; height?: number }) {
  const theme = useTheme();
  const [ref, { width }] = useMeasure<HTMLDivElement>();
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values
    .map((v, i) => {
      const px = values.length > 1 ? (i / (values.length - 1)) * (width - 4) + 2 : 0;
      const py = height - 3 - ((v - min) / span) * (height - 6);
      return `${px},${py}`;
    })
    .join(' ');
  return (
    <Box ref={ref} sx={{ width: '100%', height }} aria-hidden>
      {width > 0 && (
        <svg width={width} height={height} style={{ display: 'block' }}>
          <polyline
            points={pts}
            fill="none"
            stroke={theme.palette.primary.main}
            strokeWidth={1.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
      )}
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
  height = 120,
  highlightMax = true,
}: {
  values: number[];
  labels: string[];
  /** Show every Nth label under the axis. */
  tickEvery?: number;
  tooltip: (value: number, i: number) => string;
  height?: number;
  highlightMax?: boolean;
}) {
  const max = Math.max(...values, 1);
  const maxIdx = values.indexOf(max);
  return (
    <Box>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'flex-end',
          gap: '2px',
          height,
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        {values.map((v, i) => (
          <Tooltip key={i} title={tooltip(v, i)} placement="top" disableInteractive>
            <Box
              sx={{
                flex: 1,
                height: '100%',
                display: 'flex',
                alignItems: 'flex-end',
                cursor: 'default',
                '&:hover > div': { opacity: 1 },
              }}
            >
              <Box
                sx={(t) => ({
                  width: '100%',
                  height: `${Math.max((v / max) * 100, v > 0 ? 2 : 0)}%`,
                  borderRadius: '4px 4px 0 0',
                  bgcolor:
                    highlightMax && i === maxIdx
                      ? t.palette.primary.main
                      : alpha(t.palette.primary.main, 0.45),
                  opacity: 0.9,
                  transition: 'opacity 120ms',
                })}
              />
            </Box>
          </Tooltip>
        ))}
      </Box>
      <Box sx={{ display: 'flex', gap: '2px', mt: 0.5 }}>
        {labels.map((l, i) => (
          <Typography
            key={i}
            variant="caption"
            color="text.secondary"
            sx={{
              flex: 1,
              textAlign: 'center',
              fontSize: 10,
              overflow: 'visible',
              whiteSpace: 'nowrap',
            }}
          >
            {i % tickEvery === 0 ? l : ''}
          </Typography>
        ))}
      </Box>
    </Box>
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
  items: { label: string; value: number }[];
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
            <ShareBar value={(item.value / max) * 100} height={6} sx={{ gridColumn: '1 / -1' }} />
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
}: {
  items: { mangaId: string; name: string; value: number; detail?: string; cover?: string }[];
  unit: string;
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
                {fmt(item.value)}
                <Typography
                  component="span"
                  variant="caption"
                  color="text.secondary"
                  sx={{ ml: 0.5 }}
                >
                  {unit}
                </Typography>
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
function ShareBar({ value, height, sx }: { value: number; height: number; sx?: SxProps<Theme> }) {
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
          '& .MuiLinearProgress-bar': { borderRadius: 4 },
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
