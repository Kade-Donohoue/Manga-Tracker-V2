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
  Typography,
} from '@mui/material';
import AppDialog from '../../components/AppDialog';
import { adminApi } from './adminApi';
import ChapterDiffTable from './ChapterDiffTable';
import { explainPlacement, type Placement } from './readerPlacement';

type Side = {
  mangaId: string;
  mangaName: string;
  source: string;
  urlBase: string;
  sourceId: string | null;
  updateTime: string;
  authors: string[];
  titles: string[];
  description: string;
  latestChapterText: number;
  coverCount: number;
  readerCount: number;
  chapterCount: number;
  firstChapter: string | null;
  latestChapter: string | null;
  chapters: { slug: string; text: string }[];
};

interface MergePreview {
  keep: Side;
  remove: Side;
  readers: {
    userID: string;
    userName: string | null;
    currentIndex: number;
    currentChap: string;
    keptIndex: number | null;
    keptChap: string | null;
    newIndex: number;
    textAtNewIndex: string | null;
    outcome: 'moved' | 'keptPosition' | 'movedForward';
    method: Placement;
    mappedIndex: number;
    mappedChap: string | null;
    matches: boolean;
  }[];
}

const FIELDS: [keyof Side, string][] = [
  ['mangaName', 'Name'],
  ['mangaId', 'Manga ID'],
  ['source', 'Source'],
  ['urlBase', 'URL base'],
  ['sourceId', 'Source ID'],
  ['chapterCount', 'Chapters'],
  ['firstChapter', 'First chapter'],
  ['latestChapter', 'Latest chapter'],
  ['latestChapterText', 'Stats ceiling'],
  ['readerCount', 'Readers'],
  ['coverCount', 'Covers'],
  ['updateTime', 'Updated'],
  ['authors', 'Authors'],
  ['titles', 'Titles'],
  ['description', 'Description'],
];

const show = (v: unknown) =>
  v == null || v === ''
    ? '—'
    : Array.isArray(v)
      ? v.length
        ? v.join(' · ')
        : '(none)'
      : String(v);

/** Two manga side by side before merging one into the other. */
export default function MergeCompareDialog({
  pair,
  onClose,
  onSwap,
  onMerge,
  disabled,
}: {
  pair: { keepId: string; removeId: string } | null;
  onClose: () => void;
  /** Keep the other one instead */
  onSwap: () => void;
  onMerge: () => void;
  disabled: boolean;
}) {
  const [data, setData] = React.useState<MergePreview | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState(0);
  const [confirming, setConfirming] = React.useState(false);

  React.useEffect(() => {
    if (!pair) return;
    let cancelled = false;
    setData(null);
    setError(null);
    setConfirming(false);
    adminApi<MergePreview>(
      `/mergePreview?keepId=${encodeURIComponent(pair.keepId)}&removeId=${encodeURIComponent(pair.removeId)}`
    )
      .then((d) => !cancelled && setData(d))
      .catch((err) => !cancelled && setError((err as Error).message));
    return () => {
      cancelled = true;
    };
  }, [pair?.keepId, pair?.removeId]);

  const mismatched = data?.readers.filter((r) => !r.matches).length ?? 0;

  return (
    <AppDialog
      open={pair !== null}
      onClose={onClose}
      maxWidth="lg"
      title="Compare before merging"
      subtitle={
        data ? `Keep "${data.keep.mangaName}", delete "${data.remove.mangaName}"` : undefined
      }
      actions={
        <>
          <Button onClick={onSwap} disabled={disabled || !data}>
            Keep the other one instead
          </Button>
          <Button
            variant="contained"
            color={confirming ? 'error' : 'primary'}
            disabled={disabled || !data}
            onClick={() => {
              if (!confirming) return setConfirming(true);
              onMerge();
            }}
          >
            {confirming ? 'Confirm: delete the right-hand one' : 'Merge'}
          </Button>
        </>
      }
    >
      {error && <Alert severity="error">{error}</Alert>}
      {!data && !error && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress size={24} />
        </Box>
      )}
      {data && (
        <>
          <Tabs
            value={tab}
            onChange={(_, v) => setTab(v)}
            variant="scrollable"
            allowScrollButtonsMobile
            sx={{ borderBottom: 1, borderColor: 'divider' }}
          >
            <Tab label="Fields" />
            <Tab label="Chapters" />
            <Tab
              label={
                <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
                  Readers moving ({data.readers.length})
                  {mismatched > 0 && (
                    <Chip size="small" color="warning" label={`${mismatched} different`} />
                  )}
                </Box>
              }
            />
          </Tabs>

          {tab === 0 && (
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ width: '1%' }} />
                    <TableCell sx={{ width: '45%' }}>Kept</TableCell>
                    <TableCell sx={{ width: '45%' }}>Deleted</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {FIELDS.map(([key, label]) => {
                    const a = show(data.keep[key]);
                    const b = show(data.remove[key]);
                    return (
                      <TableRow key={key} sx={a !== b ? { bgcolor: 'action.selected' } : undefined}>
                        <TableCell
                          sx={{ fontWeight: 500, whiteSpace: 'nowrap', verticalAlign: 'top' }}
                        >
                          {label}
                        </TableCell>
                        {[a, b].map((v, i) => (
                          <TableCell
                            key={i}
                            sx={{
                              overflowWrap: 'anywhere',
                              verticalAlign: 'top',
                              ...(key === 'description' && { whiteSpace: 'pre-line' }),
                            }}
                          >
                            {v}
                          </TableCell>
                        ))}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}

          {tab === 1 && (
            <ChapterDiffTable
              left={{ label: 'Kept', chapters: data.keep.chapters, urlBase: data.keep.urlBase }}
              right={{
                label: 'Deleted',
                chapters: data.remove.chapters,
                urlBase: data.remove.urlBase,
              }}
            />
          )}

          {tab === 2 && <ReadersTab readers={data.readers} />}
        </>
      )}
    </AppDialog>
  );
}

function ReadersTab({ readers }: { readers: MergePreview['readers'] }) {
  if (readers.length === 0) {
    return (
      <Typography color="text.secondary">
        Nobody tracks the copy being deleted, so nobody's progress changes.
      </Typography>
    );
  }
  const both = readers.filter((r) => r.keptIndex != null).length;
  return (
    <>
      <Alert severity="info">
        {readers.length} {readers.length === 1 ? 'reader tracks' : 'readers track'} the copy being
        deleted and will be moved to the kept copy.
        {both > 0 &&
          ` ${both} of them already track${both === 1 ? 's' : ''} the kept copy as well; they end up with whichever of their two positions is further along.`}
      </Alert>
      <TableContainer sx={{ maxHeight: 480 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell>Reader</TableCell>
              <TableCell>On the deleted copy</TableCell>
              <TableCell>On the kept copy</TableCell>
              <TableCell sx={{ width: '45%' }}>After merging</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {readers.map((r) => (
              <TableRow key={r.userID}>
                <TableCell sx={{ verticalAlign: 'top' }}>
                  {r.userName ?? r.userID}
                  {r.keptIndex != null && (
                    <Box>
                      <Chip size="small" label="Tracks both copies" sx={{ mt: 0.5 }} />
                    </Box>
                  )}
                </TableCell>
                <TableCell sx={{ verticalAlign: 'top' }}>
                  <Position chap={r.currentChap} index={r.currentIndex} />
                </TableCell>
                <TableCell sx={{ verticalAlign: 'top' }}>
                  {r.keptIndex == null ? (
                    <Typography variant="body2" color="text.secondary">
                      Not tracking
                    </Typography>
                  ) : (
                    <Position chap={r.keptChap} index={r.keptIndex} />
                  )}
                </TableCell>
                <TableCell sx={{ verticalAlign: 'top' }}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {r.textAtNewIndex != null ? `Ch. ${r.textAtNewIndex}` : 'The beginning'}
                    </Typography>
                    {!r.matches && (
                      <Chip
                        size="small"
                        color="warning"
                        variant="outlined"
                        label="Different chapter"
                      />
                    )}
                  </Box>
                  <Typography variant="caption" color="text.secondary" component="div">
                    {afterMerging(r)}
                  </Typography>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </>
  );
}

function Position({ chap, index }: { chap: string | null; index: number }) {
  return (
    <>
      {index < 0 ? 'Not started' : `Ch. ${chap ?? '?'}`}
      <Typography variant="caption" color="text.secondary" component="div">
        index {index}
      </Typography>
    </>
  );
}

/** Why a reader ends up where they do. */
function afterMerging(r: MergePreview['readers'][number]) {
  const mapping = explainPlacement(r.method, r.currentChap, r.mappedChap, 'the kept copy');
  switch (r.outcome) {
    case 'moved':
      return mapping;
    case 'keptPosition':
      return r.mappedIndex === r.keptIndex
        ? `Both copies already have them on ch. ${r.keptChap}; nothing changes.`
        : `They're further along on the kept copy (ch. ${r.keptChap}), so that position stays. Their place on the deleted copy (ch. ${r.currentChap}) is dropped.`;
    case 'movedForward':
      return `They're further along on the deleted copy, so they move up from ch. ${r.keptChap} on the kept copy. ${mapping}`;
  }
}
