import * as React from 'react';
import {
  Alert,
  Box,
  Chip,
  FormControlLabel,
  Stack,
  Switch,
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
import ChapterDiffTable from './ChapterDiffTable';
import { explainPlacement, type Placement } from './readerPlacement';

type Field<T> = { before: T; after: T; kept: boolean };

/** What GET /refetchPreview/:jobId returns once the scrape is done. Nothing is saved yet. */
export interface RefetchPreviewData {
  state: 'completed';
  expiresAt: number;
  newCovers: number[];
  unchangedCovers: number;
  issues: { level: 'error' | 'warning' | 'info'; text: string }[];
  chapterMode: 'full' | 'append' | 'unchanged';
  fields: {
    mangaName: Field<string>;
    urlBase: Field<string>;
    source: Field<string>;
    sourceId: Field<string | null>;
    chapterCount: Field<number>;
    firstChapter: Field<string | null>;
    latestChapter: Field<string | null>;
    statCeiling: Field<number>;
    authors: Field<string[]>;
    titles: Field<string[]>;
    description: Field<string>;
  };
  chapters: {
    old: { slug: string; text: string }[];
    next: { slug: string; text: string; isNew: boolean }[];
    keptSlugs: number;
  };
  readers: {
    userID: string;
    userName: string | null;
    category: string | null;
    interactTime: number;
    currentIndex: number;
    currentChap: string;
    oldTextAtIndex: string | null;
    newIndex: number;
    textAtNewIndex: string | null;
    newChap: string;
    method: Placement;
    matches: boolean;
    wasInconsistent: boolean;
  }[];
}

const FIELD_LABELS: Record<keyof RefetchPreviewData['fields'], string> = {
  mangaName: 'Name',
  urlBase: 'URL base',
  source: 'Source',
  sourceId: 'Source ID',
  chapterCount: 'Chapters',
  firstChapter: 'First chapter',
  latestChapter: 'Latest chapter',
  statCeiling: 'Stats ceiling',
  authors: 'Authors',
  titles: 'Titles',
  description: 'Description',
};

const show = (v: unknown) =>
  v == null || v === ''
    ? '—'
    : Array.isArray(v)
      ? v.length
        ? v.join(' · ')
        : '(none)'
      : String(v);

/** The comparison of a previewed refetch with what's stored: checks, fields, readers, chapters. */
export default function RefetchPreview({
  data,
  urlBase,
}: {
  data: RefetchPreviewData;
  /** Current URL base, for the old chapter links */
  urlBase: string;
}) {
  const [tab, setTab] = React.useState(0);
  const [onlyProblems, setOnlyProblems] = React.useState(false);
  const mismatched = data.readers.filter((r) => !r.matches).length;
  const readers = onlyProblems ? data.readers.filter((r) => !r.matches) : data.readers;

  return (
    <Box sx={{ mt: 2, border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 }}>
      <Typography variant="subtitle2">Preview: nothing has been saved yet</Typography>
      <Typography variant="caption" color="text.secondary">
        Can be applied until {new Date(data.expiresAt).toLocaleTimeString()}. Chapter list:{' '}
        {data.chapterMode === 'full'
          ? 'replaced in full'
          : data.chapterMode === 'append'
            ? 'new chapters appended'
            : 'unchanged'}
        . Cover:{' '}
        {data.newCovers.length
          ? `new, saved as index ${data.newCovers.join(', ')}`
          : data.unchangedCovers
            ? 'same as a stored one'
            : 'none returned'}
        .
      </Typography>

      <Stack spacing={1} sx={{ mt: 1.5 }}>
        {data.issues.length === 0 ? (
          <Alert severity="success">No problems found.</Alert>
        ) : (
          data.issues.map((issue, i) => (
            <Alert key={i} severity={issue.level}>
              {issue.text}
            </Alert>
          ))
        )}
      </Stack>

      <Tabs
        value={tab}
        onChange={(_, v) => setTab(v)}
        variant="scrollable"
        allowScrollButtonsMobile
        sx={{ mt: 1.5, borderBottom: 1, borderColor: 'divider' }}
      >
        <Tab label="Changes" />
        <Tab
          label={
            <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
              Readers ({data.readers.length})
              {mismatched > 0 && <Chip size="small" color="warning" label={mismatched} />}
            </Box>
          }
        />
        <Tab label="Chapters" />
      </Tabs>

      {tab === 0 && (
        <TableContainer sx={{ mt: 1 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ width: '1%' }} />
                <TableCell sx={{ width: '45%' }}>Now</TableCell>
                <TableCell sx={{ width: '45%' }}>After</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {(Object.keys(FIELD_LABELS) as (keyof RefetchPreviewData['fields'])[]).map((key) => {
                const f = data.fields[key];
                const changed = show(f.before) !== show(f.after);
                return (
                  <TableRow key={key} sx={changed ? { bgcolor: 'action.selected' } : undefined}>
                    <TableCell sx={{ fontWeight: 500, whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                      {FIELD_LABELS[key]}
                    </TableCell>
                    <TableCell sx={cellSx(key)}>{show(f.before)}</TableCell>
                    <TableCell sx={cellSx(key)}>
                      {f.kept ? (
                        <Typography variant="body2" color="text.secondary" component="span">
                          kept (not found on the site)
                        </Typography>
                      ) : (
                        show(f.after)
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {tab === 1 && (
        <Box sx={{ mt: 1 }}>
          {data.readers.length === 0 ? (
            <Typography color="text.secondary">Nobody tracks this manga.</Typography>
          ) : (
            <>
              <FormControlLabel
                control={
                  <Switch
                    size="small"
                    checked={onlyProblems}
                    onChange={(e) => setOnlyProblems(e.target.checked)}
                  />
                }
                label="Only readers who'd land on a different chapter"
              />
              <TableContainer sx={{ maxHeight: 480 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>User</TableCell>
                      <TableCell>Their chapter</TableCell>
                      <TableCell>Index now → after</TableCell>
                      <TableCell sx={{ width: '45%' }}>After the refetch</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {readers.map((r) => (
                      <TableRow key={r.userID}>
                        <TableCell>
                          {r.userName ?? r.userID}
                          {r.category && (
                            <Typography variant="caption" color="text.secondary" component="div">
                              {r.category}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell>
                          {r.currentChap}
                          {r.wasInconsistent && (
                            <Typography variant="caption" color="warning.main" component="div">
                              already off: index {r.currentIndex} is ch.{' '}
                              {r.oldTextAtIndex ?? 'past the end'}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          {r.currentIndex} → {r.newIndex}
                        </TableCell>
                        <TableCell>
                          {r.textAtNewIndex ?? <em>none</em>}{' '}
                          <Chip
                            size="small"
                            color={r.matches ? 'success' : 'warning'}
                            variant="outlined"
                            label={r.matches ? 'same chapter' : 'different chapter'}
                          />
                          <Typography variant="caption" color="text.secondary" component="div">
                            {explainPlacement(
                              r.method,
                              r.oldTextAtIndex ?? r.currentChap,
                              r.textAtNewIndex,
                              'the new list'
                            )}
                          </Typography>
                          {r.newChap !== r.currentChap && (
                            <Typography variant="caption" color="text.secondary" component="div">
                              stored chapter becomes {r.newChap}
                            </Typography>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </>
          )}
        </Box>
      )}

      {tab === 2 && (
        <Box sx={{ mt: 1 }}>
          <ChapterDiffTable
            left={{ label: 'Now', chapters: data.chapters.old, urlBase }}
            right={{
              label: 'After',
              chapters: data.chapters.next,
              urlBase: data.fields.urlBase.after,
            }}
          />
        </Box>
      )}
    </Box>
  );
}

const cellSx = (key: string) => ({
  overflowWrap: 'anywhere' as const,
  verticalAlign: 'top',
  ...(key === 'description' && { whiteSpace: 'pre-line' }),
});
