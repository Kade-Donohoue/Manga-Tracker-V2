import * as React from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Divider,
  List,
  ListItemButton,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { adminApi } from './adminApi';
import MangaDetailsDialog from './MangaDetailsDialog';
import RefetchPreview, { type RefetchPreviewData } from './RefetchPreview';

export interface AdminManga {
  mangaId: string;
  mangaName: string;
  urlBase: string;
  firstSlug: string;
  /** urlBase + first slug: where the manga is currently fetched from */
  firstChapterUrl: string;
  chapterCount: number;
  source: string;
  sourceId: string | null;
  updateTime: string;
  authors: string[];
  /** Every title, main one first */
  titles: string[];
  description: string;
}

/** Column defaults that mean "not scraped yet". */
const isPlaceholder = (value: string | null | undefined) =>
  !value?.trim() ||
  ['unknown', 'unknown author', 'no description available'].includes(value.trim().toLowerCase());

type RefetchState =
  | { phase: 'idle' }
  | { phase: 'queuing' }
  | { phase: 'running'; jobId: string; url: string; site: string }
  /** Scraping for a preview; nothing will be saved */
  | { phase: 'previewing'; jobId: string; url: string; site: string }
  | { phase: 'preview'; jobId: string; url: string; data: RefetchPreviewData }
  | { phase: 'applying'; jobId: string; url: string; data: RefetchPreviewData }
  | { phase: 'done'; message: string }
  | { phase: 'failed'; message: string };

const POLL_MS = 3000;
const POLL_LIMIT_MS = 15 * 60 * 1000;

const api = adminApi;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fix a manga whose site changed its ids: give a working chapter URL and re-scrape everything
 * (URL base, chapters, source id, cover) from it. Nothing is saved unless the refetch succeeds.
 */
export default function MangaCorrection({
  open,
}: {
  /** Manga to load, e.g. from a user request, with the URL they suggested */
  open?: { mangaId: string; url?: string | null } | null;
}) {
  const [query, setQuery] = React.useState('');
  const [results, setResults] = React.useState<AdminManga[]>([]);
  const [searching, setSearching] = React.useState(false);
  const [searchError, setSearchError] = React.useState<string | null>(null);

  const [selected, setSelected] = React.useState<AdminManga | null>(null);
  const [url, setUrl] = React.useState('');
  const [refetch, setRefetch] = React.useState<RefetchState>({ phase: 'idle' });
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [confirmApply, setConfirmApply] = React.useState(false);
  const [applyError, setApplyError] = React.useState<string | null>(null);
  const cardRef = React.useRef<HTMLDivElement>(null);
  const pollToken = React.useRef(0);

  React.useEffect(() => () => void pollToken.current++, []);

  const select = (manga: AdminManga, suggestedUrl?: string | null) => {
    pollToken.current++;
    setSelected(manga);
    setUrl(suggestedUrl || manga.firstChapterUrl);
    setRefetch({ phase: 'idle' });
  };

  const fetchManga = async (mangaId: string) =>
    (await api<{ data: AdminManga }>(`/adminManga/${encodeURIComponent(mangaId)}`)).data;

  // Opened from a user request
  React.useEffect(() => {
    if (!open?.mangaId) return;
    fetchManga(open.mangaId)
      .then((manga) => {
        select(manga, open.url);
        cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      })
      .catch((err) => setSearchError((err as Error).message));
  }, [open?.mangaId, open?.url]);

  const search = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (query.trim().length < 2) return;
    setSearching(true);
    setSearchError(null);
    try {
      const { data } = await api<{ data: AdminManga[] }>(
        `/searchManga?q=${encodeURIComponent(query.trim())}`
      );
      setResults(data);
      if (data.length === 0) setSearchError('No manga matched.');
    } catch (err) {
      setSearchError((err as Error).message);
    } finally {
      setSearching(false);
    }
  };

  const pollStatus = async (jobId: string, token: number) => {
    const started = Date.now();
    while (pollToken.current === token && Date.now() - started < POLL_LIMIT_MS) {
      await sleep(POLL_MS);
      if (pollToken.current !== token) return;

      let status: { state: string; error?: string; result?: any; detail?: string };
      try {
        status = await api(`/refetchStatus/${encodeURIComponent(jobId)}`);
      } catch {
        continue; // transient; keep trying
      }

      if (status.state === 'completed') {
        const result = status.result ?? {};
        const images = result.savedImageCount ?? 0;
        const failedImages = result.failedImageCount ?? 0;
        let updated: AdminManga | null = null;
        if (selected) updated = await fetchManga(selected.mangaId).catch(() => null);
        if (updated) {
          setSelected(updated);
          setUrl(updated.firstChapterUrl);
        }
        setRefetch({
          phase: 'done',
          message:
            `Refetched${updated ? `: ${updated.chapterCount} chapters, now fetched from ${updated.firstChapterUrl}` : ''}. ` +
            (failedImages
              ? `Cover upload failed (${failedImages}).`
              : images
                ? 'Cover updated.'
                : 'No cover was returned.') +
            (updated
              ? ` Authors: ${updated.authors.length ? updated.authors.join(', ') : 'not found'}; ` +
                `${Math.max(0, updated.titles.length - 1)} alternative titles; description: ${
                  isPlaceholder(updated.description) ? 'not found' : 'saved'
                }.`
              : ''),
        });
        return;
      }
      if (status.state === 'failed') {
        setRefetch({ phase: 'failed', message: status.error || 'Refetch failed' });
        return;
      }
      if (status.state === 'unknown') {
        setRefetch({ phase: 'failed', message: 'The refetch job disappeared (server restarted?)' });
        return;
      }
    }
    if (pollToken.current === token) {
      setRefetch({
        phase: 'failed',
        message: 'Still running after 15 minutes; check the job board.',
      });
    }
  };

  /** Poll a preview scrape until Kumo has it, then show the comparison. */
  const pollPreview = async (jobId: string, url: string, token: number) => {
    const started = Date.now();
    while (pollToken.current === token && Date.now() - started < POLL_LIMIT_MS) {
      await sleep(POLL_MS);
      if (pollToken.current !== token) return;

      let status: { state: string; error?: string } | RefetchPreviewData;
      try {
        status = await api(`/refetchPreview/${encodeURIComponent(jobId)}`);
      } catch (err) {
        // A 400/404 won't fix itself; anything else is probably transient
        if (/not started as a preview|not found/i.test((err as Error).message)) {
          setRefetch({ phase: 'failed', message: (err as Error).message });
          return;
        }
        continue;
      }
      if (pollToken.current !== token) return;

      if (status.state === 'completed') {
        setConfirmApply(false);
        setRefetch({ phase: 'preview', jobId, url, data: status as RefetchPreviewData });
        return;
      }
      if (status.state === 'failed') {
        setRefetch({ phase: 'failed', message: (status as any).error || 'Fetching failed' });
        return;
      }
      if (status.state === 'unknown') {
        setRefetch({ phase: 'failed', message: 'The preview job disappeared (server restarted?)' });
        return;
      }
    }
    if (pollToken.current === token) {
      setRefetch({
        phase: 'failed',
        message: 'Still running after 15 minutes; check the job board.',
      });
    }
  };

  /** Save the previewed scrape as it is. */
  const applyPreview = async () => {
    if (refetch.phase !== 'preview' || !selected) return;
    const token = ++pollToken.current;
    const { jobId, url: fetchUrl, data } = refetch;
    setRefetch({ phase: 'applying', jobId, url: fetchUrl, data });
    try {
      const result = await api<{
        server?: {
          chaptersWritten?: number;
          chapterConflicts?: string[];
          sourceIdConflicts?: { wanted: string; kept: string }[];
        };
        savedImageCount: number;
        failedImageCount: number;
      }>(`/refetchApply/${encodeURIComponent(jobId)}`, { method: 'POST' });
      if (pollToken.current !== token) return;
      const updated = await fetchManga(selected.mangaId).catch(() => null);
      if (updated) {
        setSelected(updated);
        setUrl(updated.firstChapterUrl);
      }
      const notes = [
        result.server?.chapterConflicts?.length
          ? 'The chapter list changed in the meantime, so new chapters were not added.'
          : null,
        result.server?.sourceIdConflicts?.length
          ? `Source ID ${result.server.sourceIdConflicts[0].wanted} belongs to another manga; kept ${result.server.sourceIdConflicts[0].kept}.`
          : null,
        result.failedImageCount
          ? `Cover upload failed (${result.failedImageCount}).`
          : result.savedImageCount
            ? 'Cover updated.'
            : null,
      ].filter(Boolean);
      setRefetch({
        phase: 'done',
        message:
          `Saved${updated ? `: ${updated.chapterCount} chapters, now fetched from ${updated.firstChapterUrl}` : ''}. ` +
          notes.join(' '),
      });
    } catch (err) {
      if (pollToken.current !== token) return;
      // Kumo keeps the preview when saving fails, so it can be retried; an expired one can't
      const message = (err as Error).message;
      if (/expired|already applied/i.test(message)) {
        setRefetch({ phase: 'failed', message });
      } else {
        setRefetch({ phase: 'preview', jobId, url: fetchUrl, data });
        setApplyError(message);
      }
    }
  };
  /** 'url': full refetch from the URL field. 'cover': refresh cover + author/description in place. */
  const startRefetch = async (mode: 'url' | 'cover' | 'preview') => {
    if (!selected) return;
    const token = ++pollToken.current;
    setApplyError(null);
    setRefetch({ phase: 'queuing' });
    try {
      const {
        jobId,
        url: fetchUrl,
        site,
      } = await api<{ jobId: string; url: string; site: string }>(
        mode === 'cover'
          ? `/refreshMangaCover/${encodeURIComponent(selected.mangaId)}`
          : '/refetchManga',
        mode === 'cover'
          ? { method: 'POST' }
          : {
              method: 'POST',
              body: JSON.stringify({
                mangaId: selected.mangaId,
                url: url.trim(),
                preview: mode === 'preview',
              }),
            }
      );
      if (pollToken.current !== token) return;
      if (mode === 'preview') {
        setRefetch({ phase: 'previewing', jobId, url: fetchUrl, site });
        pollPreview(jobId, fetchUrl, token);
        return;
      }
      setRefetch({ phase: 'running', jobId, url: fetchUrl, site });
      pollStatus(jobId, token);
    } catch (err) {
      if (pollToken.current === token)
        setRefetch({ phase: 'failed', message: (err as Error).message });
    }
  };

  const busy =
    refetch.phase === 'queuing' ||
    refetch.phase === 'running' ||
    refetch.phase === 'previewing' ||
    refetch.phase === 'applying';
  const previewData =
    refetch.phase === 'preview' || refetch.phase === 'applying' ? refetch.data : null;
  const previewErrors = previewData?.issues.some((i) => i.level === 'error') ?? false;
  const validUrl = /^https?:\/\/\S+$/i.test(url.trim());

  return (
    <Card ref={cardRef}>
      <CardContent>
        <Typography variant="h6">Manga Tools</Typography>
        <Typography variant="body2" color="text.secondary">
          Find a manga, then either refresh its cover, author and description from its current link,
          or, if a site changed the manga's link, paste any working chapter URL and refetch
          everything from it. Preview a refetch to check the scraped data and where every reader
          would end up before anything is saved.
        </Typography>
        <Divider sx={{ my: 2 }} />

        <Box component="form" onSubmit={search}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField
              fullWidth
              size="small"
              label="Search by name, URL, manga ID or source ID"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Button
              type="submit"
              variant="outlined"
              disabled={searching || query.trim().length < 2}
            >
              {searching ? 'Searching…' : 'Search'}
            </Button>
          </Stack>
        </Box>

        {searchError && (
          <Alert severity="info" sx={{ mt: 2 }}>
            {searchError}
          </Alert>
        )}

        {results.length > 0 && (
          <List dense sx={{ mt: 1, maxHeight: 260, overflowY: 'auto' }}>
            {results.map((manga) => (
              <ListItemButton
                key={manga.mangaId}
                selected={selected?.mangaId === manga.mangaId}
                onClick={() => select(manga)}
              >
                <ListItemText
                  primary={manga.mangaName}
                  secondary={`${manga.source} · ${manga.chapterCount} chapters · ${manga.firstChapterUrl}`}
                  slotProps={{ secondary: { sx: { wordBreak: 'break-all' } } }}
                />
              </ListItemButton>
            ))}
          </List>
        )}

        {selected && (
          <Box sx={{ mt: 2 }}>
            <Typography variant="subtitle1">{selected.mangaName}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-all' }}>
              Manga ID: {selected.mangaId} · Source: {selected.source} · Source ID:{' '}
              {selected.sourceId ?? 'none'} · {selected.chapterCount} chapters · Updated{' '}
              {selected.updateTime}
            </Typography>
            <Button size="small" sx={{ mt: 0.5, px: 0 }} onClick={() => setDetailsOpen(true)}>
              View all data
            </Button>

            <Box
              sx={{
                mt: 1.5,
                p: 1.5,
                border: 1,
                borderColor: 'divider',
                borderRadius: 1,
                display: 'flex',
                flexDirection: 'column',
                gap: 0.75,
              }}
            >
              <Typography variant="body2">
                <Box component="span" sx={{ color: 'text.secondary' }}>
                  Authors:{' '}
                </Box>
                {selected.authors.length ? selected.authors.join(', ') : <em>not set</em>}
              </Typography>
              <Typography variant="body2">
                <Box component="span" sx={{ color: 'text.secondary' }}>
                  Alternative titles:{' '}
                </Box>
                {selected.titles.length > 1 ? selected.titles.slice(1).join(' · ') : <em>none</em>}
              </Typography>
              <Typography
                variant="body2"
                sx={{
                  display: '-webkit-box',
                  WebkitLineClamp: 3,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  whiteSpace: 'pre-line',
                }}
              >
                <Box component="span" sx={{ color: 'text.secondary' }}>
                  Description:{' '}
                </Box>
                {isPlaceholder(selected.description) ? <em>not set</em> : selected.description}
              </Typography>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mt: 0.5 }}>
                <Button
                  variant="outlined"
                  size="small"
                  onClick={() => startRefetch('cover')}
                  disabled={busy}
                >
                  Refresh cover &amp; details
                </Button>
                <Typography variant="caption" color="text.secondary">
                  Re-scrapes from the current link; also picks up new chapters.
                </Typography>
              </Stack>
            </Box>

            <Typography variant="subtitle2" sx={{ mt: 2.5 }}>
              Refetch from a different link
            </Typography>

            <Stack spacing={1.5} sx={{ mt: 1 }}>
              <TextField
                size="small"
                label="Chapter URL"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={busy}
                error={url.trim() !== '' && !validUrl}
                helperText={
                  url.trim() !== '' && !validUrl
                    ? 'Enter a full http(s) URL'
                    : 'Any chapter of this manga on a supported site'
                }
              />
              {validUrl && (
                <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
                  Open:{' '}
                  <a href={url.trim()} target="_blank" rel="noopener noreferrer">
                    {url.trim()}
                  </a>
                </Typography>
              )}
            </Stack>

            <Stack direction="row" spacing={1} sx={{ mt: 2, alignItems: 'center' }}>
              <Button
                variant="contained"
                onClick={() => startRefetch('preview')}
                disabled={busy || !validUrl}
              >
                Preview refetch
              </Button>
              <Button
                variant="outlined"
                onClick={() => startRefetch('url')}
                disabled={busy || !validUrl}
                title="Scrape and save straight away, without a preview"
              >
                Refetch now
              </Button>
              <Button
                onClick={() => setUrl(selected.firstChapterUrl)}
                disabled={busy || url === selected.firstChapterUrl}
              >
                Reset
              </Button>
              {busy && <CircularProgress size={20} />}
            </Stack>

            {refetch.phase === 'running' && (
              <Alert severity="info" sx={{ mt: 2 }}>
                Refetching from {refetch.site} (job {refetch.jobId}). This can take a few minutes.
              </Alert>
            )}
            {refetch.phase === 'previewing' && (
              <Alert severity="info" sx={{ mt: 2 }}>
                Fetching a preview from {refetch.site} (job {refetch.jobId}). Nothing will be saved
                until you apply it.
              </Alert>
            )}
            {previewData && (
              <>
                <RefetchPreview data={previewData} urlBase={selected.urlBase} />
                {applyError && (
                  <Alert severity="error" sx={{ mt: 2 }} onClose={() => setApplyError(null)}>
                    {applyError}
                  </Alert>
                )}
                <Stack direction="row" spacing={1} sx={{ mt: 2, alignItems: 'center' }}>
                  <Button
                    variant="contained"
                    color={previewErrors || confirmApply ? 'error' : 'primary'}
                    disabled={refetch.phase === 'applying'}
                    onClick={() => {
                      // Problems found: take a second click
                      if (previewErrors && !confirmApply) return setConfirmApply(true);
                      applyPreview();
                    }}
                  >
                    {refetch.phase === 'applying'
                      ? 'Saving…'
                      : previewErrors
                        ? confirmApply
                          ? 'Confirm: save despite errors'
                          : 'Apply anyway'
                        : 'Apply'}
                  </Button>
                  <Button
                    disabled={refetch.phase === 'applying'}
                    onClick={() => {
                      pollToken.current++;
                      setApplyError(null);
                      setRefetch({ phase: 'idle' });
                    }}
                  >
                    Discard
                  </Button>
                  {refetch.phase === 'applying' && <CircularProgress size={20} />}
                </Stack>
              </>
            )}
            {refetch.phase === 'done' && (
              <Alert severity="success" sx={{ mt: 2 }}>
                {refetch.message}
              </Alert>
            )}
            {refetch.phase === 'failed' && (
              <Alert severity="error" sx={{ mt: 2 }}>
                {refetch.message}
              </Alert>
            )}
          </Box>
        )}
      </CardContent>
      <MangaDetailsDialog
        mangaId={detailsOpen && selected ? selected.mangaId : null}
        onClose={() => setDetailsOpen(false)}
      />
    </Card>
  );
}
