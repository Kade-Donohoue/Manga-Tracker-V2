import * as React from 'react';
import {
  Box,
  Chip,
  FormControlLabel,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';

type Chapter = { slug: string; text: string };
type Side = { label: string; chapters: Chapter[]; urlBase?: string };
type Entry = Chapter & { index: number };

type Row = {
  key: string;
  /** Chapter number (or text) the row is aligned on */
  chapter: string;
  left: Entry | null;
  right: Entry | null;
  status: 'same' | 'link' | 'left' | 'right';
};

const STATUS: Record<
  Row['status'],
  { label: string; color: 'default' | 'info' | 'warning' | 'success' }
> = {
  same: { label: 'same', color: 'default' },
  link: { label: 'link differs', color: 'info' },
  left: { label: 'only left', color: 'warning' },
  right: { label: 'only right', color: 'success' },
};

/** "12", "12.0" and " 12 " are the same chapter; anything non-numeric aligns on its text. */
const chapterKey = (text: string) => {
  const n = parseFloat(text);
  return Number.isFinite(n) ? `n:${n}` : `t:${text.trim().toLowerCase()}`;
};

/**
 * Line two chapter lists up by chapter number, so gaps, extra chapters and changed links are
 * easy to spot. Repeated numbers pair up in order.
 */
function alignChapters(left: Chapter[], right: Chapter[]): Row[] {
  const group = (list: Chapter[]) => {
    const map = new Map<string, Entry[]>();
    list.forEach((c, index) => {
      const k = chapterKey(c.text);
      map.set(k, [...(map.get(k) ?? []), { ...c, index }]);
    });
    return map;
  };
  const l = group(left);
  const r = group(right);
  const keys = [...new Set([...l.keys(), ...r.keys()])];
  // Numbers ascending; text-only chapters after, by where they first appear
  const firstIndex = (k: string) => (l.get(k)?.[0] ?? r.get(k)?.[0])!.index;
  keys.sort((a, b) => {
    const an = a.startsWith('n:') ? parseFloat(a.slice(2)) : NaN;
    const bn = b.startsWith('n:') ? parseFloat(b.slice(2)) : NaN;
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    if (Number.isFinite(an)) return -1;
    if (Number.isFinite(bn)) return 1;
    return firstIndex(a) - firstIndex(b);
  });

  const rows: Row[] = [];
  for (const k of keys) {
    const ls = l.get(k) ?? [];
    const rs = r.get(k) ?? [];
    for (let i = 0; i < Math.max(ls.length, rs.length); i++) {
      const left = ls[i] ?? null;
      const right = rs[i] ?? null;
      rows.push({
        key: `${k}#${i}`,
        chapter: (left ?? right)!.text,
        left,
        right,
        status: !left ? 'right' : !right ? 'left' : left.slug === right.slug ? 'same' : 'link',
      });
    }
  }
  return rows;
}

function LinkCell({ entry, urlBase }: { entry: Entry | null; urlBase?: string }) {
  if (!entry) {
    return (
      <TableCell sx={{ color: 'text.disabled' }}>
        <em>missing</em>
      </TableCell>
    );
  }
  return (
    <TableCell sx={{ overflowWrap: 'anywhere' }}>
      <Typography variant="caption" color="text.secondary" sx={{ mr: 0.75 }}>
        #{entry.index}
      </Typography>
      {urlBase ? (
        <a href={`${urlBase}${entry.slug}`} target="_blank" rel="noopener noreferrer">
          {entry.slug}
        </a>
      ) : (
        entry.slug
      )}
    </TableCell>
  );
}

export default function ChapterDiffTable({
  left,
  right,
  maxHeight = 480,
}: {
  left: Side;
  right: Side;
  maxHeight?: number;
}) {
  const rows = React.useMemo(
    () => alignChapters(left.chapters, right.chapters),
    [left.chapters, right.chapters]
  );
  const counts = rows.reduce((acc, r) => ({ ...acc, [r.status]: acc[r.status] + 1 }), {
    same: 0,
    link: 0,
    left: 0,
    right: 0,
  } as Record<Row['status'], number>);
  const [onlyDiffs, setOnlyDiffs] = React.useState(counts.left + counts.right + counts.link > 0);
  const shown = onlyDiffs ? rows.filter((r) => r.status !== 'same') : rows;

  return (
    <Box>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center', mb: 1 }}>
        <Typography variant="body2">
          {left.label}: {left.chapters.length} · {right.label}: {right.chapters.length}
        </Typography>
        <Chip size="small" label={`${counts.same} same`} variant="outlined" />
        <Chip size="small" color="info" label={`${counts.link} link differs`} variant="outlined" />
        <Chip
          size="small"
          color="warning"
          label={`${counts.left} only in ${left.label.toLowerCase()}`}
          variant="outlined"
        />
        <Chip
          size="small"
          color="success"
          label={`${counts.right} only in ${right.label.toLowerCase()}`}
          variant="outlined"
        />
        <Box sx={{ flex: 1 }} />
        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={onlyDiffs}
              onChange={(e) => setOnlyDiffs(e.target.checked)}
            />
          }
          label="Only differences"
        />
      </Box>
      <TableContainer sx={{ maxHeight }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: '1%', whiteSpace: 'nowrap' }}>Chapter</TableCell>
              <TableCell sx={{ width: '42%' }}>{left.label}</TableCell>
              <TableCell sx={{ width: '42%' }}>{right.label}</TableCell>
              <TableCell sx={{ width: '1%' }} />
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.key}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.chapter || <em>(blank)</em>}</TableCell>
                <LinkCell entry={r.left} urlBase={left.urlBase} />
                <LinkCell entry={r.right} urlBase={right.urlBase} />
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {r.status !== 'same' && (
                    <Chip
                      size="small"
                      color={STATUS[r.status].color}
                      label={
                        r.status === 'left'
                          ? `only ${left.label.toLowerCase()}`
                          : r.status === 'right'
                            ? `only ${right.label.toLowerCase()}`
                            : STATUS[r.status].label
                      }
                    />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {shown.length === 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          The lists match.
        </Typography>
      )}
    </Box>
  );
}
