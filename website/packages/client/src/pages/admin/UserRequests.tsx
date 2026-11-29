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

export interface UserRequestItem {
  requestID: string;
  userID: string;
  userName: string | null;
  mangaId: string;
  mangaName: string | null;
  type: 'altStats' | 'updateCoverImage' | 'fullUpdate' | 'linkSites';
  chapterUrl: string | null;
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
    approveLabel: 'Mark done',
    effect: () =>
      'No automatic action: linking a series across sites is done by hand. Marks the request done.',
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

  const act = async (request: UserRequestItem, action: 'approve' | 'reject') => {
    setBusy(request.requestID);
    setFeedback(null);
    try {
      const result = await adminApi<{ status: string; resultMessage?: string }>(
        `/userRequests/${encodeURIComponent(request.requestID)}/${action}`,
        { method: 'POST', body: '{}' }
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
      setFeedback({ severity: 'error', text: (err as Error).message });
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
                          disabled={busy === request.requestID || !request.mangaName}
                        >
                          {info?.approveLabel ?? 'Approve'}
                        </Button>
                        <Button
                          size="small"
                          variant="outlined"
                          color="error"
                          onClick={() => act(request, 'reject')}
                          disabled={busy === request.requestID}
                        >
                          Reject
                        </Button>
                        {request.mangaName && (
                          <Button
                            size="small"
                            onClick={() => onOpenInEditor(request.mangaId, request.chapterUrl)}
                          >
                            Open in Manga Tools
                          </Button>
                        )}
                      </Stack>
                    </>
                  )}
                </Box>
              );
            })}
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}
