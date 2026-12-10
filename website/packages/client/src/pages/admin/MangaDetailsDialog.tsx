import * as React from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import AppDialog from '../../components/AppDialog';
import { adminApi } from './adminApi';

export interface MangaDetails {
  manga: Record<string, unknown> & {
    mangaId: string;
    mangaName: string;
    urlBase: string;
    authors: string[];
    titles: string[];
  };
  chapters: { slug: string; text: string }[];
  chapterTextCount: number;
  readers: {
    userID: string;
    userName: string | null;
    userTitle: string | null;
    currentIndex: number;
    currentChap: string;
    category: string | null;
    userCat: string;
    interactTime: number;
    addedAt: number | string;
    userCoverIndex: number;
    textAtIndex: string | null;
    consistent: boolean;
  }[];
  covers: { id: number; coverIndex: number; savedAt: string; hash: string | null }[];
  requests: {
    requestID: string | null;
    userName: string | null;
    type: string;
    status: string;
    chapterUrl: string | null;
    notes: string | null;
    submittedTime: number;
    resultMessage: string | null;
  }[];
  stats: { timestamp: string; value: number; type: string }[];
  recommendationCount: number;
  /** Tracker pages (MyAnimeList, AniList, ...) the manga's site links to */
  externalIds: { site: string; label: string; id: string; url: string }[];
  /** Other entries of the same series (same mangaGroupId) */
  linked: {
    mangaId: string;
    mangaName: string;
    source: string;
    urlBase: string;
    linkLocked: boolean;
  }[];
}

const formatTime = (value: unknown) => {
  if (value == null || value === '') return '—';
  const date = typeof value === 'number' ? new Date(value) : new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
};

const formatValue = (value: unknown): string => {
  if (value == null) return '—';
  if (Array.isArray(value)) return value.length ? value.join(' · ') : '(none)';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  const text = String(value);
  return text === '' ? '(empty)' : text;
};

/** Every stored column of a manga, plus its chapters, readers, covers, requests and stats. */
export default function MangaDetailsDialog({
  mangaId,
  onClose,
  actions,
  initialTab = 0,
}: {
  mangaId: string | null;
  onClose: () => void;
  /** The tab to open on (5: Links) */
  initialTab?: number;
  /** Extra footer buttons, e.g. "Open in Manga Tools" */
  actions?: (details: MangaDetails) => React.ReactNode;
}) {
  const [details, setDetails] = React.useState<MangaDetails | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState(initialTab);
  // Bumped to reload after a change made from a tab
  const [version, setVersion] = React.useState(0);

  React.useEffect(() => {
    if (!mangaId) return;
    setTab(initialTab);
  }, [mangaId, initialTab]);

  React.useEffect(() => {
    if (!mangaId) return;
    let cancelled = false;
    setError(null);
    adminApi<MangaDetails>(`/mangaDetails/${encodeURIComponent(mangaId)}`)
      .then((d) => !cancelled && setDetails(d))
      .catch((err) => !cancelled && setError((err as Error).message));
    return () => {
      cancelled = true;
    };
  }, [mangaId, version]);

  // A different manga starts from the spinner; a reload keeps showing the old details meanwhile
  React.useEffect(() => setDetails(null), [mangaId]);

  const inconsistent = details?.readers.filter((r) => !r.consistent).length ?? 0;

  return (
    <AppDialog
      open={mangaId !== null}
      onClose={onClose}
      maxWidth="lg"
      title={details?.manga.mangaName ?? 'Manga details'}
      subtitle={mangaId}
      actions={details && actions ? actions(details) : undefined}
    >
      {error && <Alert severity="error">{error}</Alert>}
      {!details && !error && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress size={24} />
        </Box>
      )}
      {details && (
        <>
          <Tabs
            value={tab}
            onChange={(_, v) => setTab(v)}
            variant="scrollable"
            allowScrollButtonsMobile
            sx={{ borderBottom: 1, borderColor: 'divider' }}
          >
            <Tab label="Fields" />
            <Tab label={`Chapters (${details.chapters.length})`} />
            <Tab
              label={
                <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
                  Readers ({details.readers.length})
                  {inconsistent > 0 && (
                    <Chip size="small" color="warning" label={`${inconsistent} off`} />
                  )}
                </Box>
              }
            />
            <Tab label={`Covers (${details.covers.length})`} />
            <Tab label={`Requests & stats`} />
            <Tab label={`Links (${details.linked.length})`} />
          </Tabs>
          {tab === 0 && <FieldsTab details={details} />}
          {tab === 1 && (
            <ChapterTable
              chapters={details.chapters}
              urlBase={details.manga.urlBase}
              mismatch={
                details.chapters.length !== details.chapterTextCount
                  ? `${details.chapters.length} chapter links but ${details.chapterTextCount} chapter numbers stored.`
                  : null
              }
            />
          )}
          {tab === 2 && <ReadersTab details={details} />}
          {tab === 3 && <CoversTab details={details} />}
          {tab === 4 && <RequestsTab details={details} />}
          {tab === 5 && <LinksTab details={details} onChanged={() => setVersion((v) => v + 1)} />}
        </>
      )}
    </AppDialog>
  );
}

function FieldsTab({ details }: { details: MangaDetails }) {
  const { manga } = details;
  const timeFields = new Set(['updateTime', 'coverCheckedAt', 'chaptersCheckedAt']);
  const rows: [string, string][] = Object.entries(manga).map(([key, value]) => [
    key,
    timeFields.has(key) && value
      ? `${formatValue(value)} (${formatTime(value)})`
      : formatValue(value),
  ]);
  rows.push(
    ['chapters', String(details.chapters.length)],
    [
      'firstChapter',
      details.chapters[0] ? `${details.chapters[0].text} (${details.chapters[0].slug})` : '—',
    ],
    [
      'latestChapter',
      details.chapters.at(-1)
        ? `${details.chapters.at(-1)!.text} (${details.chapters.at(-1)!.slug})`
        : '—',
    ],
    ['readers', String(details.readers.length)],
    ['recommendations', String(details.recommendationCount)]
  );
  return (
    <TableContainer>
      <Table size="small">
        <TableBody>
          {rows.map(([key, value]) => (
            <TableRow key={key}>
              <TableCell
                sx={{ fontWeight: 500, whiteSpace: 'nowrap', verticalAlign: 'top', width: '1%' }}
              >
                {key}
              </TableCell>
              <TableCell sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>
                {key === 'urlBase' && typeof manga.urlBase === 'string' ? (
                  <a href={manga.urlBase} target="_blank" rel="noopener noreferrer">
                    {value}
                  </a>
                ) : (
                  value
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/** A chapter list with a filter; `highlight` marks rows (e.g. chapters new in a refetch). */
export function ChapterTable({
  chapters,
  urlBase,
  mismatch,
  highlight,
  maxHeight = 480,
}: {
  chapters: { slug: string; text: string; isNew?: boolean }[];
  urlBase?: string;
  mismatch?: string | null;
  highlight?: string;
  maxHeight?: number;
}) {
  const [filter, setFilter] = React.useState('');
  const q = filter.trim().toLowerCase();
  const rows = chapters
    .map((c, index) => ({ ...c, index }))
    .filter(
      (c) =>
        !q ||
        c.text.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        String(c.index) === q
    );
  return (
    <Box>
      {mismatch && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {mismatch}
        </Alert>
      )}
      <TextField
        size="small"
        label="Filter by number, link or index"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        sx={{ mb: 1, minWidth: 260 }}
      />
      <TableContainer sx={{ maxHeight }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: '1%' }}>Index</TableCell>
              <TableCell sx={{ width: '1%', whiteSpace: 'nowrap' }}>Chapter</TableCell>
              <TableCell>Link</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((c) => (
              <TableRow
                key={c.index}
                sx={c.isNew ? { bgcolor: 'action.selected' } : undefined}
                title={c.isNew ? highlight : undefined}
              >
                <TableCell>{c.index}</TableCell>
                <TableCell>{c.text || <em>(blank)</em>}</TableCell>
                <TableCell sx={{ overflowWrap: 'anywhere' }}>
                  {urlBase ? (
                    <a href={`${urlBase}${c.slug}`} target="_blank" rel="noopener noreferrer">
                      {c.slug}
                    </a>
                  ) : (
                    c.slug
                  )}
                  {c.isNew && highlight && (
                    <Chip size="small" label={highlight} sx={{ ml: 1 }} variant="outlined" />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {q && (
        <Typography variant="caption" color="text.secondary">
          {rows.length} of {chapters.length} chapters
        </Typography>
      )}
    </Box>
  );
}

function ReadersTab({ details }: { details: MangaDetails }) {
  if (details.readers.length === 0) {
    return <Typography color="text.secondary">Nobody tracks this manga.</Typography>;
  }
  return (
    <TableContainer sx={{ maxHeight: 520 }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell>User</TableCell>
            <TableCell>Index</TableCell>
            <TableCell>Stored chapter</TableCell>
            <TableCell>Chapter at index</TableCell>
            <TableCell>Category</TableCell>
            <TableCell>Last read</TableCell>
            <TableCell>Own title</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {details.readers.map((r) => (
            <TableRow key={r.userID}>
              <TableCell>
                {r.userName ?? '—'}
                <Typography variant="caption" color="text.secondary" component="div">
                  {r.userID}
                </Typography>
              </TableCell>
              <TableCell>{r.currentIndex}</TableCell>
              <TableCell>{r.currentChap}</TableCell>
              <TableCell>
                {r.textAtIndex ?? <em>past the end</em>}
                {!r.consistent && (
                  <Chip size="small" color="warning" label="doesn't match" sx={{ ml: 1 }} />
                )}
              </TableCell>
              <TableCell>{r.category ?? r.userCat}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatTime(r.interactTime)}</TableCell>
              <TableCell>{r.userTitle ?? '—'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function CoversTab({ details }: { details: MangaDetails }) {
  if (details.covers.length === 0) {
    return <Typography color="text.secondary">No covers stored.</Typography>;
  }
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
      {details.covers.map((cover) => (
        <Box key={cover.id} sx={{ width: 140 }}>
          <Box
            component="img"
            src={`${import.meta.env.VITE_IMG_URL}/${details.manga.mangaId}/${cover.coverIndex}`}
            alt={`Cover ${cover.coverIndex}`}
            loading="lazy"
            sx={{
              width: '100%',
              aspectRatio: '2 / 3',
              objectFit: 'cover',
              borderRadius: 1,
              bgcolor: 'action.hover',
            }}
          />
          <Typography variant="caption" component="div">
            Index {cover.coverIndex} · {formatTime(cover.savedAt)}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
            {cover.hash ?? 'no hash'}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}

function RequestsTab({ details }: { details: MangaDetails }) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
          User requests
        </Typography>
        {details.requests.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            None.
          </Typography>
        ) : (
          <Table size="small">
            <TableBody>
              {details.requests.map((r, i) => (
                <TableRow key={r.requestID ?? i}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatTime(r.submittedTime)}</TableCell>
                  <TableCell>{r.userName ?? '—'}</TableCell>
                  <TableCell>{r.type}</TableCell>
                  <TableCell>{r.status}</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>
                    {[r.chapterUrl, r.notes, r.resultMessage].filter(Boolean).join(' · ') || '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Box>
      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
          Recent manga stats
        </Typography>
        {details.stats.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            None.
          </Typography>
        ) : (
          <Table size="small">
            <TableBody>
              {details.stats.map((s, i) => (
                <TableRow key={i}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatTime(s.timestamp)}</TableCell>
                  <TableCell>{s.type}</TableCell>
                  <TableCell>{s.value}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Box>
    </Box>
  );
}

/**
 * The series on other sites (src/lib/mangaLinks.ts on the server). Automatic linking matches
 * tracker IDs, then same title + author; anything linked or unlinked here is locked against it.
 */
function LinksTab({ details, onChanged }: { details: MangaDetails; onChanged: () => void }) {
  const { manga } = details;
  const locked = manga.linkLocked === true;
  const [query, setQuery] = React.useState('');
  const [results, setResults] = React.useState<SearchResult[] | null>(null);
  const [suggestions, setSuggestions] = React.useState<LinkSuggestion[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ ok: boolean; text: string } | null>(null);
  // A link refused because tracker IDs disagree, offered again with force
  const [refused, setRefused] = React.useState<{ withMangaId?: string; withUrl?: string } | null>(
    null
  );

  const linkedIds = React.useMemo(
    () => new Set([manga.mangaId, ...details.linked.map((m) => m.mangaId)]),
    [manga.mangaId, details.linked]
  );

  React.useEffect(() => {
    let cancelled = false;
    setSuggestions(null);
    adminApi<{ suggestions: LinkSuggestion[] }>(
      `/mangaLinks/suggestions/${encodeURIComponent(manga.mangaId)}`
    )
      .then((r) => !cancelled && setSuggestions(r.suggestions))
      .catch(() => !cancelled && setSuggestions([]));
    return () => {
      cancelled = true;
    };
  }, [manga.mangaId, details]);

  const run = async (path: string, body: object) => {
    setBusy(true);
    setMessage(null);
    setRefused(null);
    try {
      const result = await adminApi<{ message: string }>(path, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setMessage({ ok: true, text: result.message });
      onChanged();
      return true;
    } catch (err) {
      const text = (err as Error).message;
      setMessage({ ok: false, text });
      return /tracker IDs disagree/.test(text) ? 'conflict' : false;
    } finally {
      setBusy(false);
    }
  };

  const link = async (target: { withMangaId?: string; withUrl?: string }, force = false) => {
    const result = await run('/mangaLinks/link', { mangaId: manga.mangaId, ...target, force });
    if (result === 'conflict') setRefused(target);
    if (result === true) setResults(null);
  };

  const isUrl = /^https?:\/\//i.test(query.trim());
  const search = async () => {
    const q = query.trim();
    if (q.length < 2) return;
    setBusy(true);
    try {
      const { data } = await adminApi<{ data: SearchResult[] }>(
        `/searchManga?q=${encodeURIComponent(q)}`
      );
      setResults(data.filter((m) => m.mangaId !== manga.mangaId));
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const candidateRow = (
    m: { mangaId: string; mangaName: string; source: string; urlBase: string },
    extra?: React.ReactNode
  ) => {
    const isLinked = linkedIds.has(m.mangaId);
    return (
      <TableRow key={m.mangaId}>
        <TableCell>
          {m.mangaName}
          <Typography variant="caption" color="text.secondary" component="div">
            {m.mangaId}
          </Typography>
        </TableCell>
        <TableCell>
          <a href={m.urlBase} target="_blank" rel="noopener noreferrer">
            {m.source}
          </a>
        </TableCell>
        <TableCell>{extra}</TableCell>
        <TableCell align="right">
          {isLinked ? (
            <Typography variant="caption" color="text.secondary">
              linked
            </Typography>
          ) : (
            <Button size="small" disabled={busy} onClick={() => link({ withMangaId: m.mangaId })}>
              Link
            </Button>
          )}
        </TableCell>
      </TableRow>
    );
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
      {message && (
        <Alert
          severity={message.ok ? 'success' : 'error'}
          action={
            refused ? (
              <Button
                color="inherit"
                size="small"
                disabled={busy}
                onClick={() => link(refused, true)}
              >
                Link anyway
              </Button>
            ) : undefined
          }
        >
          {message.text}
        </Alert>
      )}
      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
          Tracker IDs
        </Typography>
        {details.externalIds.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            None reported by {String(manga.source)} yet (they're read with the cover).
          </Typography>
        ) : (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
            {details.externalIds.map((t) => (
              <Chip
                key={t.site}
                size="small"
                variant="outlined"
                label={`${t.label}: ${t.id}`}
                component="a"
                href={t.url}
                target="_blank"
                rel="noopener noreferrer"
                clickable
              />
            ))}
          </Box>
        )}
      </Box>

      <Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5, flexWrap: 'wrap' }}>
          <Typography variant="subtitle2">Linked entries</Typography>
          {locked && <Chip size="small" color="warning" label="This one is locked (set by hand)" />}
          <Box sx={{ ml: 'auto', display: 'flex', gap: 1 }}>
            {locked && (
              <Button
                size="small"
                disabled={busy}
                onClick={() => run('/mangaLinks/unlock', { mangaId: manga.mangaId })}
              >
                Unlock (back to automatic)
              </Button>
            )}
            {details.linked.length > 0 && (
              <Button
                size="small"
                color="warning"
                disabled={busy}
                onClick={() => run('/mangaLinks/unlink', { mangaId: manga.mangaId })}
              >
                Unlink this one
              </Button>
            )}
          </Box>
        </Box>
        {details.linked.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            Not linked to anything.
          </Typography>
        ) : (
          <Table size="small">
            <TableBody>
              {details.linked.map((m) => (
                <TableRow key={m.mangaId}>
                  <TableCell>
                    {m.mangaName}
                    <Typography variant="caption" color="text.secondary" component="div">
                      {m.mangaId}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <a href={m.urlBase} target="_blank" rel="noopener noreferrer">
                      {m.source}
                    </a>
                  </TableCell>
                  <TableCell>{m.linkLocked ? 'locked' : 'automatic'}</TableCell>
                  <TableCell align="right">
                    <Button
                      size="small"
                      color="warning"
                      disabled={busy}
                      onClick={() => run('/mangaLinks/unlink', { mangaId: m.mangaId })}
                    >
                      Unlink
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Box>

      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
          Possibly the same series
        </Typography>
        {suggestions === null ? (
          <CircularProgress size={18} />
        ) : suggestions.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            Nothing else shares a tracker ID or title with it.
          </Typography>
        ) : (
          <Table size="small">
            <TableBody>
              {suggestions.map((s) =>
                candidateRow(
                  s,
                  <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                    {s.reasons.map((r) => (
                      <Chip key={r} size="small" variant="outlined" label={r} />
                    ))}
                    {s.conflict && (
                      <Chip
                        size="small"
                        color="warning"
                        variant="outlined"
                        label="tracker IDs differ"
                      />
                    )}
                  </Box>
                )
              )}
            </TableBody>
          </Table>
        )}
      </Box>

      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
          Link by hand
        </Typography>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            size="small"
            label="Name, manga ID or chapter link"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !isUrl && search()}
            sx={{ minWidth: 360, flex: 1 }}
          />
          {isUrl ? (
            <Button
              variant="outlined"
              disabled={busy}
              onClick={() => link({ withUrl: query.trim() })}
            >
              Link with this chapter's manga
            </Button>
          ) : (
            <Button variant="outlined" disabled={busy || query.trim().length < 2} onClick={search}>
              Search
            </Button>
          )}
        </Box>
        {results &&
          (results.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              No matches.
            </Typography>
          ) : (
            <Table size="small" sx={{ mt: 1 }}>
              <TableBody>
                {results.map((m) =>
                  candidateRow(
                    m,
                    <Typography variant="caption" color="text.secondary">
                      {m.chapterCount} chapters
                    </Typography>
                  )
                )}
              </TableBody>
            </Table>
          ))}
      </Box>

      <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button
          disabled={busy || locked}
          onClick={() => run('/mangaLinks/relink', { mangaId: manga.mangaId })}
        >
          Run automatic linking on this manga
        </Button>
      </Box>
    </Box>
  );
}

type SearchResult = {
  mangaId: string;
  mangaName: string;
  source: string;
  urlBase: string;
  chapterCount: number;
};

type LinkSuggestion = {
  mangaId: string;
  mangaName: string;
  source: string;
  urlBase: string;
  reasons: string[];
  conflict: boolean;
};

/** A manga name that opens its details. */
export function MangaLink({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <Button
      variant="text"
      size="small"
      onClick={onOpen}
      sx={{
        p: 0,
        minWidth: 0,
        textTransform: 'none',
        textAlign: 'left',
        justifyContent: 'flex-start',
        fontWeight: 'inherit',
        fontSize: 'inherit',
        lineHeight: 'inherit',
        overflowWrap: 'anywhere',
      }}
    >
      {name}
    </Button>
  );
}
