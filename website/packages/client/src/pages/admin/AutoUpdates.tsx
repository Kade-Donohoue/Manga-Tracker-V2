import * as React from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  LinearProgress,
  Stack,
  Typography,
  Tooltip,
} from '@mui/material';
import { adminApi } from './adminApi';
import { clockTime, formatCountdown, useNow } from '../../hooks/useNextRefresh';

/** Options of one run, as Kumo's POST /autoUpdate takes them */
interface RunOptions {
  covers?: boolean;
  fullChapterLists?: boolean;
  resendChapters?: boolean;
  sendUnchanged?: boolean;
  updateSourceIds?: boolean;
  sites?: string[];
}

interface Status {
  running: {
    id: string;
    name: string;
    startedAt: number;
    options: RunOptions;
    total: number;
    done: number;
    remaining: number;
    /** All scraped; the results and covers are being sent to the site */
    saving?: boolean;
  } | null;
  starting: boolean;
  last: {
    name: string;
    state: string | null;
    startedAt: number;
    finishedOn: number | null;
    options: RunOptions;
    result: {
      total?: number;
      successfulCount?: number;
      failedCount?: number;
      savedImageCount?: number;
      failedImageCount?: number;
    } | null;
    error: string | null;
  } | null;
  schedule: {
    repeat: boolean;
    /** Cron pattern (with seconds) and its time zone, as stored in Kumo's scheduler */
    pattern: string | null;
    timezone: string | null;
    /** Gap between the next two runs */
    intervalMs: number | null;
    next: number | null;
  };
  sites: string[];
  defaults: { updateSourceIds: boolean; checkCoversEveryRun: boolean; sendUnchangedManga: boolean };
}

type Feedback = { severity: 'success' | 'error' | 'info'; text: string } | null;

/** The on/off options, with what each costs */
const FLAGS: { key: keyof RunOptions; label: string; help: string }[] = [
  {
    key: 'covers',
    label: 'Covers & details',
    help: 'Fetch every cover, plus description, authors and alt titles (normally weekly per manga). Slower; new covers are saved.',
  },
  {
    key: 'fullChapterLists',
    label: 'Re-check whole chapter lists',
    help: 'Walk every list in full instead of stopping at the first known chapter (only Comix takes that shortcut). Catches chapters inserted below the newest one.',
  },
  {
    key: 'resendChapters',
    label: 'Resend full chapter lists',
    help: 'Repair: every chapter list is sent to the site in full and replaces what is stored. Read positions are kept on the right chapter.',
  },
  {
    key: 'sendUnchanged',
    label: 'Send unchanged manga',
    help: 'Send every manga even with nothing new, refreshing names, URLs and update times.',
  },
  {
    key: 'updateSourceIds',
    label: 'Allow source ID changes',
    help: "Let this run change a manga's source and source ID when a site re-ids it (a clash with another manga is reported as a duplicate instead).",
  },
];

const siteLabel = (queueName: string) => queueName.replace(/-site$/i, '');

function timeAgo(ms: number) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleString();
}

/** The next scheduled run, counting down every second (its own component, so only it re-renders) */
function NextRunCountdown({ schedule }: { schedule: Status['schedule'] }) {
  const now = useNow(1000);
  const gap = schedule.intervalMs;
  const every = gap
    ? gap < 3_600_000
      ? `every ${Math.round(gap / 60_000)} min`
      : `every ${(gap / 3_600_000).toFixed(1).replace(/\.0$/, '')} h`
    : 'on a schedule';
  if (!schedule.repeat)
    return (
      <Typography variant="body2" color="text.secondary">
        No schedule (autoUpdate.repeat is off in Kumo): runs only at startup or when started here.
      </Typography>
    );
  if (schedule.next == null)
    return (
      <Typography variant="body2" color="text.secondary">
        The next run time shows once Kumo (restarted with this version) has set up its schedule.
      </Typography>
    );
  return (
    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, flexWrap: 'wrap' }}>
      <Typography variant="body2" color="text.secondary">
        Next scheduled run
      </Typography>
      <Typography variant="h6" component="span" sx={{ fontVariantNumeric: 'tabular-nums' }}>
        {schedule.next <= now ? 'starting…' : formatCountdown(schedule.next - now, true)}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        at {clockTime(schedule.next)}, {every}
      </Typography>
      {schedule.pattern && (
        <Typography variant="caption" color="text.secondary" sx={{ width: '100%' }}>
          Schedule <code>{schedule.pattern}</code> ({schedule.timezone}); set with
          autoUpdate.schedule in Kumo&apos;s config
        </Typography>
      )}
    </Box>
  );
}

const duration = (from: number, to: number) => {
  const m = Math.round((to - from) / 60000);
  return m < 1 ? 'under a minute' : m < 60 ? `${m} min` : `${(m / 60).toFixed(1)} h`;
};

function OptionChips({ options }: { options: RunOptions }) {
  const chips = [
    ...FLAGS.filter((f) => f.key !== 'updateSourceIds' && options[f.key]).map((f) => f.label),
    ...(options.updateSourceIds !== undefined
      ? [`Source ID changes ${options.updateSourceIds ? 'on' : 'off'}`]
      : []),
    ...(options.sites?.length ? [`Only ${options.sites.map(siteLabel).join(', ')}`] : []),
  ];
  if (!chips.length) return null;
  return (
    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 0.5 }}>
      {chips.map((c) => (
        <Chip key={c} label={c} size="small" variant="outlined" />
      ))}
    </Box>
  );
}

/** Run Kumo's auto update now, with optional extra checks, and see how runs are going. */
export default function AutoUpdates() {
  const [status, setStatus] = React.useState<Status | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<Feedback>(null);
  const [starting, setStarting] = React.useState(false);
  const [linking, setLinking] = React.useState(false);
  const [options, setOptions] = React.useState<RunOptions>({});
  /** Sites left out of the run; empty = all */
  const [excluded, setExcluded] = React.useState<string[]>([]);

  const load = React.useCallback(async () => {
    try {
      setStatus(await adminApi<Status>('/autoUpdate/status'));
      setLoadError(null);
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  // Poll quickly while a run is going, slowly otherwise
  const busy = !!status?.running || !!status?.starting;
  React.useEffect(() => {
    const id = setInterval(load, busy ? 5_000 : 60_000);
    return () => clearInterval(id);
  }, [load, busy]);

  const sourceIdsOn = options.updateSourceIds ?? status?.defaults.updateSourceIds ?? false;
  const selectedSites = (status?.sites ?? []).filter((s) => !excluded.includes(s));

  /** Cross-site linking over every manga (src/lib/mangaLinks.ts); quick, no scraping */
  const relinkAll = async () => {
    setLinking(true);
    setFeedback(null);
    try {
      const r = await adminApi<{ changed: number }>('/mangaLinks/relinkAll', {
        method: 'POST',
        body: '{}',
      });
      setFeedback({
        severity: 'success',
        text: r.changed
          ? `Automatic linking linked ${r.changed} manga across sites.`
          : 'Automatic linking found nothing new to link.',
      });
    } catch (err) {
      setFeedback({ severity: 'error', text: (err as Error).message });
    } finally {
      setLinking(false);
    }
  };

  const start = async () => {
    setStarting(true);
    setFeedback(null);
    const body: RunOptions = { ...options };
    // Only send source IDs when it differs from Kumo's default, so the run uses its config otherwise
    if (body.updateSourceIds === status?.defaults.updateSourceIds) delete body.updateSourceIds;
    if (excluded.length) body.sites = selectedSites;
    try {
      await adminApi('/autoUpdate', { method: 'POST', body: JSON.stringify(body) });
      setFeedback({ severity: 'success', text: 'Auto update started. Progress shows below.' });
      await load();
    } catch (err) {
      setFeedback({ severity: 'error', text: (err as Error).message });
    } finally {
      setStarting(false);
    }
  };

  const running = status?.running;
  const last = status?.last;

  return (
    <Card>
      <CardContent>
        <Typography variant="h6">Auto updates</Typography>
        <Typography variant="body2" color="text.secondary">
          Kumo checks every tracked manga for new chapters on a schedule. Run one now, optionally
          with extra checks.
        </Typography>

        {loadError && (
          <Alert severity="error" sx={{ mt: 2 }}>
            Could not reach Kumo: {loadError}
          </Alert>
        )}
        {!status && !loadError && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
            <CircularProgress size={24} />
          </Box>
        )}

        {status && (
          <Stack spacing={2} sx={{ mt: 2 }} divider={<Divider flexItem />}>
            {/* Now */}
            <Box>
              {running ? (
                <>
                  <Typography variant="subtitle2">
                    {running.saving
                      ? `Saving results: all ${running.total} manga checked, sending updates and covers`
                      : `Running: ${running.done}/${running.total} manga checked`}
                  </Typography>
                  {running.saving ? (
                    <LinearProgress sx={{ my: 1 }} />
                  ) : (
                    <LinearProgress
                      variant="determinate"
                      value={running.total ? (100 * running.done) / running.total : 0}
                      sx={{ my: 1 }}
                    />
                  )}
                  <Typography variant="body2" color="text.secondary">
                    Started {timeAgo(running.startedAt)}
                  </Typography>
                  <OptionChips options={running.options} />
                </>
              ) : status.starting ? (
                <>
                  <Typography variant="subtitle2">Starting…</Typography>
                  <LinearProgress sx={{ my: 1 }} />
                </>
              ) : (
                <Typography variant="subtitle2">Idle</Typography>
              )}
              <Box sx={{ mt: 1 }}>
                <NextRunCountdown schedule={status.schedule} />
                {running && status.schedule.next != null && (
                  <Typography variant="caption" color="text.secondary">
                    If this run is still going then, that scheduled run is skipped.
                  </Typography>
                )}
              </Box>
            </Box>

            {/* Last run */}
            {last && (
              <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                  <Typography variant="subtitle2">Last run</Typography>
                  <Chip
                    size="small"
                    label={last.state ?? 'unknown'}
                    color={
                      last.state === 'completed'
                        ? 'success'
                        : last.state === 'failed'
                          ? 'error'
                          : 'default'
                    }
                  />
                </Box>
                <Typography variant="body2" color="text.secondary">
                  {last.finishedOn
                    ? `Finished ${timeAgo(last.finishedOn)}, took ${duration(last.startedAt, last.finishedOn)}`
                    : `Started ${timeAgo(last.startedAt)}`}
                </Typography>
                {last.result && (
                  <Typography variant="body2">
                    {/* Kumo's `total` counts only the successful ones; failures are on top */}
                    {last.result.successfulCount ?? 0}/
                    {(last.result.successfulCount ?? 0) + (last.result.failedCount ?? 0)} manga
                    checked
                    {last.result.failedCount ? `, ${last.result.failedCount} failed` : ''}
                    {last.result.savedImageCount
                      ? `, ${last.result.savedImageCount} covers saved`
                      : ''}
                    {last.result.failedImageCount
                      ? `, ${last.result.failedImageCount} cover uploads failed`
                      : ''}
                  </Typography>
                )}
                {last.error && (
                  <Typography variant="body2" color="error">
                    {last.error}
                  </Typography>
                )}
                <OptionChips options={last.options} />
              </Box>
            )}

            {/* Start one */}
            <Box>
              <Typography variant="subtitle2">Run now</Typography>
              <Stack spacing={0.5} sx={{ mt: 1 }}>
                {FLAGS.map((f) => (
                  <Box key={f.key}>
                    <FormControlLabel
                      control={
                        <Checkbox
                          size="small"
                          checked={f.key === 'updateSourceIds' ? sourceIdsOn : !!options[f.key]}
                          onChange={(e) => setOptions((o) => ({ ...o, [f.key]: e.target.checked }))}
                        />
                      }
                      label={f.label}
                    />
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      component="div"
                      sx={{ ml: 4, mt: -0.75 }}
                    >
                      {f.help}
                      {f.key === 'updateSourceIds' &&
                        ` Kumo's default: ${status.defaults.updateSourceIds ? 'on' : 'off'}.`}
                    </Typography>
                  </Box>
                ))}
              </Stack>

              <Typography variant="body2" sx={{ mt: 1.5, mb: 0.5 }}>
                Sites{' '}
                {excluded.length ? `(${selectedSites.length} of ${status.sites.length})` : '(all)'}
              </Typography>
              <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                {status.sites.map((site) => {
                  const on = !excluded.includes(site);
                  return (
                    <Chip
                      key={site}
                      label={siteLabel(site)}
                      color={on ? 'primary' : 'default'}
                      variant={on ? 'filled' : 'outlined'}
                      onClick={() =>
                        setExcluded((ex) => (on ? [...ex, site] : ex.filter((s) => s !== site)))
                      }
                    />
                  );
                })}
              </Box>

              {feedback && (
                <Alert
                  severity={feedback.severity}
                  sx={{ mt: 2 }}
                  onClose={() => setFeedback(null)}
                >
                  {feedback.text}
                </Alert>
              )}

              <Box sx={{ display: 'flex', gap: 1, mt: 2, flexWrap: 'wrap' }}>
                <Button
                  variant="contained"
                  onClick={start}
                  disabled={starting || busy || selectedSites.length === 0}
                >
                  {starting ? 'Starting…' : busy ? 'A run is in progress' : 'Start auto update'}
                </Button>
                <Button
                  onClick={() => {
                    setOptions({});
                    setExcluded([]);
                  }}
                  disabled={starting}
                >
                  Reset options
                </Button>
                <Tooltip title="Link the same series across sites by tracker IDs, then title and author. Runs on every manga, no scraping; entries locked by hand are left alone.">
                  <span style={{ marginLeft: 'auto' }}>
                    <Button variant="outlined" onClick={relinkAll} disabled={linking}>
                      {linking ? 'Linking…' : 'Run cross-site linking'}
                    </Button>
                  </span>
                </Tooltip>
              </Box>
            </Box>
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}
