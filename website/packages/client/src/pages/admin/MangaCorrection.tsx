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
import { fetchPath } from '../../vars';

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
}

type RefetchState =
  | { phase: 'idle' }
  | { phase: 'queuing' }
  | { phase: 'running'; jobId: string; url: string; site: string }
  | { phase: 'done'; message: string }
  | { phase: 'failed'; message: string };

const POLL_MS = 3000;
const POLL_LIMIT_MS = 15 * 60 * 1000;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${fetchPath}/api/serverReq/data${path}`, {
    credentials: 'include',
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((body as any)?.message || (body as any)?.error || `Request failed (${resp.status})`);
  }
  return body as T;
}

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
            (failedImages ? `Cover upload failed (${failedImages}).` : images ? 'Cover updated.' : 'No cover was returned.'),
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
        message: 'Still running after 15 minutes; check the queue viewer.',
      });
    }
  };

  const startRefetch = async () => {
    if (!selected) return;
    const token = ++pollToken.current;
    setRefetch({ phase: 'queuing' });
    try {
      const { jobId, url: fetchUrl, site } = await api<{ jobId: string; url: string; site: string }>(
        '/refetchManga',
        {
          method: 'POST',
          body: JSON.stringify({ mangaId: selected.mangaId, url: url.trim() }),
        }
      );
      if (pollToken.current !== token) return;
      setRefetch({ phase: 'running', jobId, url: fetchUrl, site });
      pollStatus(jobId, token);
    } catch (err) {
      if (pollToken.current === token) setRefetch({ phase: 'failed', message: (err as Error).message });
    }
  };

  const busy = refetch.phase === 'queuing' || refetch.phase === 'running';
  const validUrl = /^https?:\/\/\S+$/i.test(url.trim());

  return (
    <Card ref={cardRef}>
      <CardContent>
        <Typography variant="h6">Correct Manga Data</Typography>
        <Typography variant="body2" color="text.secondary">
          When a site changes a manga's link: paste any working chapter URL and refetch. The chapter
          list, URL, source id and cover are all fetched again from it. Nothing is saved unless the
          refetch succeeds.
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
            <Button type="submit" variant="outlined" disabled={searching || query.trim().length < 2}>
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

            <Stack spacing={1.5} sx={{ mt: 2 }}>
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
              <Button variant="contained" onClick={startRefetch} disabled={busy || !validUrl}>
                Refetch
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
    </Card>
  );
}
