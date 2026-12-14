import * as React from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Link,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { adminApi } from './adminApi';
import MangaDetailsDialog, { MangaLink } from './MangaDetailsDialog';

/** Matches TRACKING_ISSUE_REASONS (server zodSchemas.ts, extension shared/trackingIssues.ts) */
const REASONS: Record<string, { label: string; hint: string }> = {
  chapter_not_in_list: {
    label: 'Not in chapter list',
    hint: "The finished chapter wasn't found in the stored list, by id or by number. If it looked newer than the list, the extension asked for a refresh first (details: refreshed). Otherwise the scraper and the page disagree on numbering.",
  },
  progress_rejected: {
    label: 'Rejected by progress setting',
    hint: 'Found, but the user\'s "update my saved chapter" setting refused it (e.g. not the next chapter). A save landing on the wrong chapter shows up here.',
  },
  save_failed: {
    label: 'Save failed',
    hint: 'The website answered the progress save with an error.',
  },
  tracking_check_failed: {
    label: 'Tracking check failed',
    hint: 'isTracking returned an error. The page shows "Couldn\'t check tracking" (no add prompt), and a chapter finished meanwhile is kept and retried.',
  },
  no_source_id: {
    label: 'No manga id',
    hint: "The adapter couldn't read the manga id from the page.",
  },
  tracker_not_found: {
    label: 'End of chapter not found',
    hint: "The tracker found nothing to watch, so the chapter could never complete. Usually the site's layout changed.",
  },
  server_unreachable: {
    label: 'Server unreachable',
    hint: "The extension couldn't reach the website (or got a 5xx). The chapter was kept and retried until it went through (details: queued); a later save_failed means it gave up.",
  },
};

interface TrackingIssue {
  id: string;
  reason: string;
  site: string;
  sourceId: string | null;
  chapterId: string | null;
  chapterNumber: number | null;
  url: string | null;
  details: Record<string, unknown> | null;
  extensionVersion: string | null;
  occurredAt: number;
  receivedAt: number;
  userID: string;
  userName: string | null;
  mangaId: string | null;
  mangaName: string | null;
}

interface Counted {
  key: string | null;
  count: number;
}

interface TrackingIssuesResponse {
  days: number;
  total: number;
  byReason: Counted[];
  bySite: Counted[];
  byVersion: Counted[];
  issues: TrackingIssue[];
}

export default function TrackingIssues() {
  const [days, setDays] = React.useState(7);
  const [reason, setReason] = React.useState<string | null>(null);
  const [site, setSite] = React.useState<string | null>(null);
  const [data, setData] = React.useState<TrackingIssuesResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [openManga, setOpenManga] = React.useState<string | null>(null);

  const load = React.useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      setError(null);
      try {
        const query = new URLSearchParams({ days: String(days) });
        if (reason) query.set('reason', reason);
        if (site) query.set('site', site);
        setData(await adminApi<TrackingIssuesResponse>(`/trackingIssues?${query}`));
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [days, reason, site]
  );

  React.useEffect(() => {
    load();
  }, [load]);

  const dismiss = async (ids: string[]) => {
    if (ids.length === 0) return;
    setBusy(true);
    try {
      await adminApi('/trackingIssues/dismiss', { method: 'POST', body: JSON.stringify({ ids }) });
      await load(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const issues = data?.issues ?? [];

  return (
    <Card>
      <CardContent>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 1.5 }}>
          <Typography variant="h6" sx={{ flex: 1 }}>
            Tracking issues
            {!!data?.total && (
              <Chip size="small" label={data.total} color="warning" sx={{ ml: 1 }} />
            )}
          </Typography>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={days}
            onChange={(_, v) => v && setDays(v)}
          >
            <ToggleButton value={1}>24 h</ToggleButton>
            <ToggleButton value={7}>7 d</ToggleButton>
            <ToggleButton value={30}>30 d</ToggleButton>
          </ToggleButtonGroup>
          <Button size="small" onClick={() => load()} disabled={loading}>
            Refresh
          </Button>
        </Box>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Chapters the extension couldn't save, reported as they happen. Kept 30 days.
        </Typography>

        {error && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}

        {data && data.total > 0 && (
          <Stack spacing={1} sx={{ mb: 2 }}>
            <FilterChips
              label="Reason"
              counts={data.byReason}
              selected={reason}
              onSelect={setReason}
              name={(key) => REASONS[key]?.label ?? key}
            />
            <FilterChips label="Site" counts={data.bySite} selected={site} onSelect={setSite} />
            {data.byVersion.length > 1 && (
              <Typography variant="caption" color="text.secondary">
                Extension versions:{' '}
                {data.byVersion.map((v) => `${v.key ?? 'unknown'} (${v.count})`).join(', ')}
              </Typography>
            )}
          </Stack>
        )}

        {reason && REASONS[reason] && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {REASONS[reason].hint}
          </Alert>
        )}

        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
            <CircularProgress size={24} />
          </Box>
        ) : issues.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            No tracking issues in this period.
          </Typography>
        ) : (
          <>
            <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
              <Button
                size="small"
                color="inherit"
                disabled={busy}
                onClick={() => dismiss(issues.map((i) => i.id))}
              >
                Dismiss {issues.length === 1 ? 'this' : `these ${issues.length}`}
              </Button>
            </Box>
            <Stack spacing={1} sx={{ maxHeight: 640, overflow: 'auto' }}>
              {issues.map((issue) => (
                <IssueRow
                  key={issue.id}
                  issue={issue}
                  busy={busy}
                  onDismiss={() => dismiss([issue.id])}
                  onOpenManga={setOpenManga}
                />
              ))}
            </Stack>
          </>
        )}
      </CardContent>
      <MangaDetailsDialog mangaId={openManga} onClose={() => setOpenManga(null)} />
    </Card>
  );
}

function FilterChips({
  label,
  counts,
  selected,
  onSelect,
  name = (key) => key,
}: {
  label: string;
  counts: Counted[];
  selected: string | null;
  onSelect: (key: string | null) => void;
  name?: (key: string) => string;
}) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
      <Typography variant="caption" color="text.secondary" sx={{ minWidth: 48 }}>
        {label}
      </Typography>
      {counts.map(({ key, count }) => {
        const k = key ?? '';
        const active = selected === k;
        return (
          <Chip
            key={k}
            size="small"
            label={`${name(k)} · ${count}`}
            color={active ? 'primary' : 'default'}
            variant={active ? 'filled' : 'outlined'}
            onClick={() => onSelect(active ? null : k)}
          />
        );
      })}
    </Box>
  );
}

function IssueRow({
  issue,
  busy,
  onDismiss,
  onOpenManga,
}: {
  issue: TrackingIssue;
  busy: boolean;
  onDismiss: () => void;
  onOpenManga: (mangaId: string) => void;
}) {
  const reason = REASONS[issue.reason];
  const details = Object.entries(issue.details ?? {});
  return (
    <Box sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <Typography variant="subtitle2" title={reason?.hint}>
          {reason?.label ?? issue.reason}
        </Typography>
        <Chip size="small" variant="outlined" label={issue.site} />
        <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
          {new Date(issue.occurredAt).toLocaleString()}
        </Typography>
        <Button size="small" color="inherit" disabled={busy} onClick={onDismiss}>
          Dismiss
        </Button>
      </Box>
      <Typography variant="body2" component="div" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
        {issue.mangaId ? (
          <MangaLink
            name={issue.mangaName ?? issue.mangaId}
            onOpen={() => onOpenManga(issue.mangaId!)}
          />
        ) : (
          <span>{issue.sourceId ?? 'Unknown manga'}</span>
        )}
        {issue.chapterNumber != null && ` · Ch. ${issue.chapterNumber}`}
        {issue.chapterId && (
          <Typography component="span" variant="caption" color="text.secondary">
            {' '}
            ({issue.chapterId})
          </Typography>
        )}
        {issue.url && (
          <>
            {' · '}
            <Link href={issue.url} target="_blank" rel="noreferrer">
              open chapter
            </Link>
          </>
        )}
      </Typography>
      <Typography variant="caption" color="text.secondary" component="div">
        {issue.userName ?? issue.userID}
        {issue.extensionVersion && ` · extension ${issue.extensionVersion}`}
      </Typography>
      {details.length > 0 && (
        <Box
          component="dl"
          sx={{
            m: 0,
            mt: 0.75,
            display: 'grid',
            gridTemplateColumns: 'max-content 1fr',
            columnGap: 1.5,
            typography: 'caption',
            '& dt': { color: 'text.secondary' },
            '& dd': { m: 0, minWidth: 0, overflowWrap: 'anywhere', fontFamily: 'monospace' },
          }}
        >
          {details.map(([key, value]) => (
            <React.Fragment key={key}>
              <dt>{key}</dt>
              <dd>{String(value)}</dd>
            </React.Fragment>
          ))}
        </Box>
      )}
    </Box>
  );
}
