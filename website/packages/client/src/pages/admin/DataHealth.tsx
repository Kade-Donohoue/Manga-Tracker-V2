import * as React from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  Radio,
  Stack,
  Typography,
} from '@mui/material';
import { adminApi } from './adminApi';
import { siteNameForUrl } from '../../supportedSites';
import MangaDetailsDialog, { MangaLink } from './MangaDetailsDialog';
import MergeCompareDialog from './MergeCompareDialog';

interface DuplicateManga {
  mangaId: string;
  mangaName: string;
  source: string;
  urlBase: string;
  updateTime: string;
  chapterCount: number;
  readers: number;
  linkLocked: boolean;
  /** Entries with the same value are linked as one series */
  linkGroup: string;
}

interface HealthReport {
  statCeilings: { mangaId: string; mangaName: string; stored: number; ceiling: number }[];
  positionsPastEnd: {
    userID: string;
    userName: string | null;
    mangaId: string;
    mangaName: string;
    currentIndex: number;
    chapterCount: number;
  }[];
  duplicateGroups: DuplicateManga[][];
  unlinkedGroups: DuplicateManga[][];
}

type Feedback = { severity: 'success' | 'error'; text: string } | null;

/** Checks for data problems seen in practice, each with a fix. Click a manga to see all its data. */
export default function DataHealth({
  onOpenInEditor,
}: {
  /** Open a manga in Manga Tools (to refetch it) */
  onOpenInEditor?: (mangaId: string) => void;
}) {
  const [detailsId, setDetailsId] = React.useState<string | null>(null);
  // Details opened on the Links tab (from the unlinked check)
  const [linksId, setLinksId] = React.useState<string | null>(null);
  const [report, setReport] = React.useState<HealthReport | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<Feedback>(null);

  /** Fixes re-run the checks afterwards and keep their own message showing */
  const runChecks = async ({ clearFeedback = false } = {}) => {
    setLoading(true);
    if (clearFeedback) setFeedback(null);
    try {
      setReport(await adminApi<HealthReport>('/dataHealth'));
    } catch (err) {
      setFeedback({ severity: 'error', text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  };

  const fix = async (key: string, path: string, describe: (r: any) => string) => {
    setBusy(key);
    setFeedback(null);
    try {
      const result = await adminApi<any>(path, { method: 'POST', body: '{}' });
      setFeedback({ severity: 'success', text: describe(result) });
      await runChecks();
    } catch (err) {
      setFeedback({ severity: 'error', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardContent>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Box sx={{ flex: 1, minWidth: 200 }}>
            <Typography variant="h6">Data health</Typography>
            <Typography variant="body2" color="text.secondary">
              Finds stats ceilings out of date, read positions past the end of a chapter list,
              series on other sites that aren't linked, and likely duplicate manga.
            </Typography>
          </Box>
          <Button
            variant="contained"
            onClick={() => runChecks({ clearFeedback: true })}
            disabled={loading}
          >
            {loading ? 'Checking…' : report ? 'Check again' : 'Run checks'}
          </Button>
        </Box>

        {feedback && (
          <Alert severity={feedback.severity} sx={{ mt: 2 }} onClose={() => setFeedback(null)}>
            {feedback.text}
          </Alert>
        )}

        {loading && !report && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
            <CircularProgress size={24} />
          </Box>
        )}

        {report && (
          <Stack spacing={2.5} sx={{ mt: 2 }} divider={<Divider flexItem />}>
            <Section
              title="Stats ceilings"
              count={report.statCeilings.length}
              help="The chapter number stats count up to. Out of date for manga saved before extras (e.g. a chapter 9000) were ignored, or whose chapter list changed without an update."
              action={
                <Button
                  size="small"
                  variant="outlined"
                  disabled={busy !== null}
                  onClick={() =>
                    fix(
                      'ceilings',
                      '/dataHealth/fixStatCeilings',
                      (r) => `Updated ${r.fixed} manga.`
                    )
                  }
                >
                  Recalculate all
                </Button>
              }
            >
              {report.statCeilings.slice(0, 50).map((m) => (
                <Row
                  key={m.mangaId}
                  primary={<MangaLink name={m.mangaName} onOpen={() => setDetailsId(m.mangaId)} />}
                  secondary={`${m.stored} → ${m.ceiling}`}
                />
              ))}
              <More shown={50} total={report.statCeilings.length} />
            </Section>

            <Section
              title="Read positions past the end"
              count={report.positionsPastEnd.length}
              help="The reader's chapter list got shorter than their position. Fixing moves them to the latest chapter."
              action={
                <Button
                  size="small"
                  variant="outlined"
                  disabled={busy !== null}
                  onClick={() =>
                    fix(
                      'positions',
                      '/dataHealth/fixReadPositions',
                      (r) => `Moved ${r.fixed} readers to their latest chapter.`
                    )
                  }
                >
                  Fix all
                </Button>
              }
            >
              {report.positionsPastEnd.slice(0, 50).map((p) => (
                <Row
                  key={p.userID + p.mangaId}
                  primary={<MangaLink name={p.mangaName} onOpen={() => setDetailsId(p.mangaId)} />}
                  secondary={`${p.userName ?? p.userID}: position ${p.currentIndex + 1} of ${p.chapterCount}`}
                />
              ))}
              <More shown={50} total={report.positionsPastEnd.length} />
            </Section>

            <Section
              title="Same title on other sites, not linked"
              count={report.unlinkedGroups.length}
              help="Entries on different sites sharing a title that aren't linked as one series (automatic linking needs a shared tracker ID, or the same title and author; run it from Auto updates). Link them, or keep one separate so it stops showing here."
            >
              <Stack spacing={1.5}>
                {report.unlinkedGroups.map((group) => (
                  <UnlinkedGroup
                    key={group.map((m) => m.mangaId).join()}
                    group={group}
                    disabled={busy !== null}
                    onOpenLinks={setLinksId}
                    run={async (path, body) => {
                      setBusy('link');
                      setFeedback(null);
                      try {
                        const r = await adminApi<{ message: string }>(path, {
                          method: 'POST',
                          body: JSON.stringify(body),
                        });
                        return r.message;
                      } finally {
                        setBusy(null);
                      }
                    }}
                    onDone={async (text, ok) => {
                      setFeedback({ severity: ok ? 'success' : 'error', text });
                      if (ok) await runChecks();
                    }}
                  />
                ))}
              </Stack>
            </Section>

            <Section
              title="Possible duplicates"
              count={report.duplicateGroups.length}
              help="Manga on the same site sharing a title. Merge real duplicates (e.g. the site re-id'd the manga)."
            >
              <Stack spacing={1.5}>
                {report.duplicateGroups.map((group) => (
                  <DuplicateGroup
                    key={group.map((m) => m.mangaId).join()}
                    group={group}
                    disabled={busy !== null}
                    onOpenDetails={setDetailsId}
                    onMerge={async (keep, remove) => {
                      setBusy('merge');
                      setFeedback(null);
                      try {
                        const r = await adminApi<{
                          message: string;
                          readersMoved: number;
                          readersCombined: number;
                          coversDeleted: number;
                        }>('/mergeManga', {
                          method: 'POST',
                          body: JSON.stringify({ keepId: keep, removeId: remove }),
                        });
                        setFeedback({
                          severity: 'success',
                          text: `${r.message}. ${r.readersMoved} readers moved, ${r.readersCombined} combined, ${r.coversDeleted} cover files deleted.`,
                        });
                        await runChecks();
                      } catch (err) {
                        setFeedback({ severity: 'error', text: (err as Error).message });
                      } finally {
                        setBusy(null);
                      }
                    }}
                  />
                ))}
              </Stack>
            </Section>
          </Stack>
        )}
      </CardContent>
      <MangaDetailsDialog
        mangaId={linksId}
        initialTab={5}
        onClose={() => {
          setLinksId(null);
          runChecks();
        }}
      />
      <MangaDetailsDialog
        mangaId={detailsId}
        onClose={() => setDetailsId(null)}
        actions={
          onOpenInEditor
            ? (d) => (
                <Button
                  onClick={() => {
                    setDetailsId(null);
                    onOpenInEditor(d.manga.mangaId);
                  }}
                >
                  Open in Manga Tools
                </Button>
              )
            : undefined
        }
      />
    </Card>
  );
}

function Section({
  title,
  count,
  help,
  action,
  children,
}: {
  title: string;
  count: number;
  help: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
          {title}
        </Typography>
        <Chip size="small" label={count} color={count ? 'warning' : 'success'} variant="outlined" />
        <Box sx={{ flex: 1 }} />
        {count > 0 && action}
      </Box>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
        {help}
      </Typography>
      {count === 0 ? (
        <Typography variant="body2" color="text.secondary">
          Nothing to fix.
        </Typography>
      ) : (
        <Box sx={{ maxHeight: 320, overflowY: 'auto' }}>{children}</Box>
      )}
    </Box>
  );
}

function Row({ primary, secondary }: { primary: React.ReactNode; secondary: string }) {
  return (
    <Box sx={{ display: 'flex', gap: 1, py: 0.25, typography: 'body2', flexWrap: 'wrap' }}>
      <Box sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{primary}</Box>
      <Box sx={{ color: 'text.secondary' }}>{secondary}</Box>
    </Box>
  );
}

function More({ shown, total }: { shown: number; total: number }) {
  if (total <= shown) return null;
  return (
    <Typography variant="caption" color="text.secondary">
      …and {total - shown} more
    </Typography>
  );
}

function DuplicateGroup({
  group,
  disabled,
  onMerge,
  onOpenDetails,
}: {
  group: DuplicateManga[];
  disabled: boolean;
  onOpenDetails: (mangaId: string) => void;
  onMerge: (keepId: string, removeId: string) => Promise<void>;
}) {
  // Default to keeping the one most readers use, then the most recently updated
  const preferred = [...group].sort(
    (a, b) => b.readers - a.readers || b.updateTime.localeCompare(a.updateTime)
  )[0];
  const [keepId, setKeepId] = React.useState(preferred.mangaId);
  // Merging deletes a manga, so it takes a second click
  const [confirming, setConfirming] = React.useState<string | null>(null);
  // The one being compared with the kept one
  const [comparing, setComparing] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(null), 6000);
    return () => clearTimeout(t);
  }, [confirming]);

  const keep = group.find((m) => m.mangaId === keepId)!;

  return (
    <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 }}>
      {group.map((m) => (
        <Box
          key={m.mangaId}
          sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', py: 0.25 }}
        >
          <Radio
            size="small"
            checked={keepId === m.mangaId}
            onChange={() => {
              setKeepId(m.mangaId);
              setConfirming(null);
            }}
            slotProps={{ input: { 'aria-label': `Keep ${m.mangaName}` } }}
          />
          <Box sx={{ flex: 1, minWidth: 180 }}>
            <Typography variant="body2" sx={{ fontWeight: 500 }}>
              <MangaLink name={m.mangaName} onOpen={() => onOpenDetails(m.mangaId)} />
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              {siteNameForUrl(m.urlBase)} · {m.chapterCount} chapters · {m.readers} readers ·
              updated {m.updateTime.slice(0, 10)} · {m.mangaId}
            </Typography>
          </Box>
          {m.mangaId === keepId ? (
            <Chip size="small" label="Keep" color="primary" variant="outlined" />
          ) : (
            <>
              <Button size="small" onClick={() => setComparing(m.mangaId)}>
                Compare
              </Button>
              <Button
                size="small"
                color={confirming === m.mangaId ? 'error' : 'primary'}
                variant={confirming === m.mangaId ? 'contained' : 'outlined'}
                disabled={disabled}
                onClick={() => {
                  if (confirming !== m.mangaId) return setConfirming(m.mangaId);
                  setConfirming(null);
                  onMerge(keep.mangaId, m.mangaId);
                }}
              >
                {confirming === m.mangaId ? 'Confirm: delete this one' : 'Merge into kept'}
              </Button>
            </>
          )}
        </Box>
      ))}
      <MergeCompareDialog
        pair={comparing ? { keepId, removeId: comparing } : null}
        onClose={() => setComparing(null)}
        onSwap={() => {
          setKeepId(comparing!);
          setComparing(keepId);
          setConfirming(null);
        }}
        onMerge={() => {
          const removeId = comparing!;
          setComparing(null);
          onMerge(keepId, removeId);
        }}
        disabled={disabled}
      />
    </Box>
  );
}

/**
 * One title shared across sites without being one series. Entries already linked together are
 * shown as a bracket of the same color.
 */
function UnlinkedGroup({
  group,
  disabled,
  onOpenLinks,
  run,
  onDone,
}: {
  group: DuplicateManga[];
  disabled: boolean;
  onOpenLinks: (mangaId: string) => void;
  /** POST to an admin endpoint; resolves with its message, throws with the error */
  run: (path: string, body: object) => Promise<string>;
  onDone: (text: string, ok: boolean) => Promise<void>;
}) {
  // Biggest linked set first: the others join it
  const clusters = React.useMemo(() => {
    const map = new Map<string, DuplicateManga[]>();
    for (const m of group) map.set(m.linkGroup, [...(map.get(m.linkGroup) ?? []), m]);
    return [...map.values()].sort((a, b) => b.length - a.length);
  }, [group]);

  const linkAll = async () => {
    const anchor = clusters[0][0];
    try {
      for (const cluster of clusters.slice(1)) {
        await run('/mangaLinks/link', { mangaId: cluster[0].mangaId, withMangaId: anchor.mangaId });
      }
      await onDone(`Linked ${group.length} entries as one series`, true);
    } catch (err) {
      await onDone(
        `${(err as Error).message} Open its links to link it anyway or keep it separate.`,
        false
      );
    }
  };

  const keepSeparate = async (m: DuplicateManga) => {
    try {
      await run('/mangaLinks/unlink', { mangaId: m.mangaId });
      await onDone(`Kept "${m.mangaName}" on ${siteNameForUrl(m.urlBase)} separate`, true);
    } catch (err) {
      await onDone((err as Error).message, false);
    }
  };

  return (
    <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 }}>
      {clusters.map((cluster, i) => (
        <Box
          key={cluster[0].linkGroup}
          sx={{
            borderLeft: 3,
            borderColor: cluster.length > 1 ? 'primary.main' : 'transparent',
            pl: 1,
            mb: i < clusters.length - 1 ? 0.75 : 0,
          }}
        >
          {cluster.length > 1 && (
            <Typography variant="caption" color="primary">
              Linked together
            </Typography>
          )}
          {cluster.map((m) => (
            <Box
              key={m.mangaId}
              sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', py: 0.25 }}
            >
              <Box sx={{ flex: 1, minWidth: 180 }}>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>
                  <MangaLink name={m.mangaName} onOpen={() => onOpenLinks(m.mangaId)} />
                </Typography>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ overflowWrap: 'anywhere' }}
                >
                  {siteNameForUrl(m.urlBase)} · {m.chapterCount} chapters · {m.readers} readers ·{' '}
                  {m.mangaId}
                </Typography>
              </Box>
              {cluster.length === 1 && (
                <Button size="small" disabled={disabled} onClick={() => keepSeparate(m)}>
                  Keep separate
                </Button>
              )}
            </Box>
          ))}
        </Box>
      ))}
      <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
        <Button size="small" variant="outlined" disabled={disabled} onClick={linkAll}>
          Link all
        </Button>
        <Button size="small" onClick={() => onOpenLinks(clusters[0][0].mangaId)}>
          Open links
        </Button>
      </Box>
    </Box>
  );
}
