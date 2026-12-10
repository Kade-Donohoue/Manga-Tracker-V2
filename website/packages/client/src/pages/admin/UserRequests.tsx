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

const LINKS_TAB = 5;

export interface UserRequestItem {
  requestID: string;
  userID: string;
  userName: string | null;
  mangaId: string;
  mangaName: string | null;
  type: 'altStats' | 'updateCoverImage' | 'fullUpdate' | 'linkSites' | 'unlinkSites';
  chapterUrl: string | null;
  /**
   * Link requests: the entry chapterUrl points at (null: not in the database). `linked`: it's
   * in the same group as the request's manga now.
   */
  other?: {
    mangaId: string;
    mangaName: string;
    source: string;
    urlBase: string;
    linked: boolean;
  } | null;
  notes: string | null;
  status: 'pending' | 'inProgress' | 'completed' | 'denied';
  submittedTime: number;
  completedTime: number | null;
  resultMessage: string | null;
  useAltStatCalc: boolean | null;
}

/** What approving each type does, shown next to the button so it's never a surprise. */
const TYPE_INFO: Record<
  UserRequestItem['type'],
  { label: string; approveLabel: string; effect: (r: UserRequestItem) => string }
> = {
  altStats: {
    label: 'Alternative stats',
    approveLabel: 'Approve',
    effect: (r) =>
      r.useAltStatCalc
        ? 'Already enabled for this manga; approving just closes the request.'
        : 'Turns on alternative stats (count chapters instead of chapter numbers).',
  },
  updateCoverImage: {
    label: 'Update cover image',
    approveLabel: 'Approve & refetch',
    effect: () => 'Re-scrapes the cover, author, description and titles from the current link.',
  },
  fullUpdate: {
    label: 'Full update',
    approveLabel: 'Approve & refetch',
    effect: (r) =>
      r.chapterUrl
        ? 'Refetches everything from the chapter URL the user gave (its link, chapters and cover).'
        : 'Refetches everything (chapters, cover, details) from the current link.',
  },
  linkSites: {
    label: 'Link sites',
    approveLabel: 'Link',
    effect: (r) =>
      r.other?.linked
        ? 'Already linked; approving locks the link and closes the request.'
        : r.other
          ? 'Links the two entries as one series (and everything already linked to either), locked against automatic linking.'
          : r.chapterUrl
            ? "The other site's entry isn't in the database yet: add it from the link (any account), then approve. Or link it by hand from Open links."
            : 'No link to the other site given: link it by hand from Open links.',
  },
  unlinkSites: {
    label: 'Not the same series',
    approveLabel: 'Unlink',
    effect: (r) =>
      r.other && !r.other.linked
        ? 'Already not linked; approving just closes the request.'
        : 'Takes this entry out of its series group and locks it, so automatic linking leaves it alone.',
  },
};

const STATUS_CHIP: Record<
  UserRequestItem['status'],
  { label: string; color: 'warning' | 'info' | 'success' | 'default' }
> = {
  pending: { label: 'Pending', color: 'warning' },
  inProgress: { label: 'In progress', color: 'info' },
  completed: { label: 'Completed', color: 'success' },
  denied: { label: 'Rejected', color: 'default' },
};

const POLL_MS = 5000;

export default function UserRequests({
  onOpenInEditor,
}: {
  onOpenInEditor: (mangaId: string, url?: string | null) => void;
}) {
  const [filter, setFilter] = React.useState<'open' | 'all'>('open');
  const [requests, setRequests] = React.useState<UserRequestItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<{
    severity: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const load = React.useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const { requests } = await adminApi<{ requests: UserRequestItem[] }>(
          `/userRequests?status=${filter === 'all' ? 'all' : 'open'}`
        );
        setRequests(requests);
      } catch (err) {
        setFeedback({ severity: 'error', text: (err as Error).message });
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [filter]
  );

  React.useEffect(() => {
    load();
  }, [load]);

  // While refetches run, re-check so they flip to completed (or back to pending on failure)
  const anyInProgress = requests.some((r) => r.status === 'inProgress');
  React.useEffect(() => {
    if (!anyInProgress) return;
    const timer = setInterval(() => load(true), POLL_MS);
    return () => clearInterval(timer);
  }, [anyInProgress, load]);

  // A link refused over disagreeing tracker IDs, offered again as "Link anyway"
  const [conflicted, setConflicted] = React.useState<string | null>(null);
  // Manga details opened on the Links tab, for linking a request by hand
  const [linksOf, setLinksOf] = React.useState<string | null>(null);

  const act = async (request: UserRequestItem, action: 'approve' | 'reject', force = false) => {
    setBusy(request.requestID);
    setFeedback(null);
    setConflicted(null);
    try {
      const result = await adminApi<{ status: string; resultMessage?: string }>(
        `/userRequests/${encodeURIComponent(request.requestID)}/${action}`,
        { method: 'POST', body: JSON.stringify(force ? { force: true } : {}) }
      );
      setFeedback({
        severity: 'success',
        text:
          action === 'reject'
            ? 'Request rejected.'
            : result.status === 'inProgress'
              ? `${result.resultMessage ?? 'Refetch started'}. It will show as completed when done.`
              : (result.resultMessage ?? 'Request approved.'),
      });
    } catch (err) {
      const text = (err as Error).message;
      if (request.type === 'linkSites' && /tracker IDs disagree/.test(text)) {
        setConflicted(request.requestID);
      }
      setFeedback({ severity: 'error', text });
    } finally {
      setBusy(null);
      load(true);
    }
  };

  const pendingCount = requests.filter((r) => r.status === 'pending').length;

  return (
    <Card>
      <CardContent>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 2 }}>
          <Typography variant="h6" sx={{ flex: 1 }}>
            User requests
            {pendingCount > 0 && filter === 'open' && (
              <Chip size="small" label={pendingCount} color="warning" sx={{ ml: 1 }} />
            )}
          </Typography>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={filter}
            onChange={(_, v) => v && setFilter(v)}
          >
            <ToggleButton value="open">Open</ToggleButton>
            <ToggleButton value="all">All</ToggleButton>
          </ToggleButtonGroup>
          <Button size="small" onClick={() => load()} disabled={loading}>
            Refresh
          </Button>
        </Box>

        {feedback && (
          <Alert severity={feedback.severity} sx={{ mb: 2 }} onClose={() => setFeedback(null)}>
            {feedback.text}
          </Alert>
        )}

        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
            <CircularProgress size={24} />
          </Box>
        ) : requests.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {filter === 'open' ? 'No open requests.' : 'No requests yet.'}
          </Typography>
        ) : (
          <Stack spacing={1.5}>
            {requests.map((request) => {
              const info = TYPE_INFO[request.type];
              const chip = STATUS_CHIP[request.status];
              return (
                <Box
                  key={request.requestID}
                  sx={{
                    p: 2,
                    border: 1,
                    borderColor: 'divider',
                    borderRadius: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 1,
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                    <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                      {info?.label ?? request.type}
                    </Typography>
                    <Chip
                      size="small"
                      variant="outlined"
                      label={chip.label}
                      color={chip.color}
                      icon={
                        request.status === 'inProgress' ? (
                          <CircularProgress size={12} sx={{ ml: '6px !important' }} />
                        ) : undefined
                      }
                    />
                    <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
                      {new Date(request.submittedTime).toLocaleString()}
                    </Typography>
                  </Box>

                  <Box
                    component="dl"
                    sx={{
                      m: 0,
                      display: 'grid',
                      gridTemplateColumns: 'max-content 1fr',
                      columnGap: 2,
                      rowGap: 0.5,
                      typography: 'body2',
                      '& dt': { color: 'text.secondary' },
                      '& dd': { m: 0, minWidth: 0, overflowWrap: 'anywhere' },
                    }}
                  >
                    <dt>Manga</dt>
                    <dd>
                      {request.mangaName ?? <em>deleted</em>}{' '}
                      <Typography component="span" variant="caption" color="text.secondary">
                        {request.mangaId}
                      </Typography>
                    </dd>
                    <dt>From</dt>
                    <dd>
                      {request.userName ?? 'Unknown user'}{' '}
                      <Typography component="span" variant="caption" color="text.secondary">
                        {request.userID}
                      </Typography>
                    </dd>
                    {request.other !== undefined && (
                      <>
                        <dt>
                          {request.type === 'unlinkSites' ? 'Wrongly linked to' : 'Link with'}
                        </dt>
                        <dd>
                          {request.other ? (
                            <>
                              <MangaLink
                                name={request.other.mangaName}
                                onOpen={() => setLinksOf(request.other!.mangaId)}
                              />{' '}
                              <Typography component="span" variant="caption" color="text.secondary">
                                on {request.other.source}
                              </Typography>{' '}
                              <Chip
                                size="small"
                                variant="outlined"
                                label={request.other.linked ? 'Linked now' : 'Not linked'}
                                color={request.other.linked ? 'info' : 'default'}
                              />
                            </>
                          ) : (
                            <em>Not in the database</em>
                          )}
                        </dd>
                      </>
                    )}
                    {request.chapterUrl && (
                      <>
                        <dt>Chapter URL</dt>
                        <dd>
                          <Link href={request.chapterUrl} target="_blank" rel="noopener noreferrer">
                            {request.chapterUrl}
                          </Link>
                        </dd>
                      </>
                    )}
                    {request.notes && (
                      <>
                        <dt>Reason</dt>
                        <dd>{request.notes}</dd>
                      </>
                    )}
                    {request.resultMessage && (
                      <>
                        <dt>Result</dt>
                        <dd>{request.resultMessage}</dd>
                      </>
                    )}
                  </Box>

                  {request.status === 'pending' && (
                    <>
                      <Typography variant="caption" color="text.secondary">
                        {info?.effect(request)}
                      </Typography>
                      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                        <Button
                          size="small"
                          variant="contained"
                          onClick={() => act(request, 'approve')}
                          disabled={
                            busy === request.requestID ||
                            !request.mangaName ||
                            (request.type === 'linkSites' && !request.other)
                          }
                        >
                          {request.type === 'linkSites' && request.other?.linked
                            ? 'Mark done'
                            : request.type === 'unlinkSites' &&
                                request.other &&
                                !request.other.linked
                              ? 'Close'
                              : (info?.approveLabel ?? 'Approve')}
                        </Button>
                        {conflicted === request.requestID && (
                          <Button
                            size="small"
                            color="warning"
                            variant="outlined"
                            onClick={() => act(request, 'approve', true)}
                            disabled={busy === request.requestID}
                          >
                            Link anyway
                          </Button>
                        )}
                        <Button
                          size="small"
                          variant="outlined"
                          color="error"
                          onClick={() => act(request, 'reject')}
                          disabled={busy === request.requestID}
                        >
                          Reject
                        </Button>
                        {request.mangaName &&
                          (request.type === 'linkSites' || request.type === 'unlinkSites' ? (
                            <Button size="small" onClick={() => setLinksOf(request.mangaId)}>
                              Open links
                            </Button>
                          ) : (
                            <Button
                              size="small"
                              onClick={() => onOpenInEditor(request.mangaId, request.chapterUrl)}
                            >
                              Open in Manga Tools
                            </Button>
                          ))}
                      </Stack>
                    </>
                  )}
                </Box>
              );
            })}
          </Stack>
        )}
      </CardContent>
      <MangaDetailsDialog
        mangaId={linksOf}
        initialTab={LINKS_TAB}
        onClose={() => {
          setLinksOf(null);
          load(true);
        }}
      />
    </Card>
  );
}
