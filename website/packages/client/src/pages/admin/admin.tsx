import * as React from 'react';
import {
  Box,
  Typography,
  Card,
  CardContent,
  CardActions,
  Button,
  TextField,
  Grid,
  Alert,
  Divider,
  Stack,
  Chip,
  Link,
} from '@mui/material';
import { authClient, useAuthStatus } from '../../hooks/useAuthStatus'; // adjust import
import { useNavigate } from 'react-router';
import { fetchPath } from '../../vars';
import MangaCorrection from './MangaCorrection';

/** Request types handled with the correction tool (refetching the manga) */
const REFETCH_REQUEST_TYPES = ['fullUpdate', 'updateCoverImage', 'linkSites'];

export default function AdminTools() {
  const navigate = useNavigate();
  const { isLoading, session, user, refresh } = useAuthStatus();

  const [impersonateId, setImpersonateId] = React.useState('');
  const [status, setStatus] = React.useState<string | null>(null);

  const isImpersonating = Boolean(session?.impersonatedBy);

  const [banUserId, setBanUserId] = React.useState('');
  const [banReason, setBanReason] = React.useState('');
  const [banFeedback, setBanFeedback] = React.useState<string | null>(null);
  interface UserRequestItem {
    requestID: string;
    userID: string;
    mangaId: string;
    type: string;
    submittedTime: number;
    status: string;
    notes?: string;
    chapterUrl?: string | null;
  }

  const [requests, setRequests] = React.useState<UserRequestItem[]>([]);
  const [requestsLoading, setRequestsLoading] = React.useState(false);
  const [requestActionLoading, setRequestActionLoading] = React.useState<string | null>(null);
  const [requestFeedback, setRequestFeedback] = React.useState<string | null>(null);
  // Manga opened in the correction tool from a request; the counter re-opens the same manga
  const [correctionTarget, setCorrectionTarget] = React.useState<{
    mangaId: string;
    url?: string | null;
    n: number;
  } | null>(null);

  const handleImpersonate = async () => {
    try {
      setStatus(null);
      await authClient.admin.impersonateUser({ userId: impersonateId });
      refresh();
    } catch {
      setStatus('Failed to impersonate user');
    }
  };

  const handleStopImpersonating = async () => {
    try {
      setStatus(null);
      await authClient.admin.stopImpersonating();
      refresh();
    } catch {
      setStatus('Failed to stop impersonation');
    }
  };

  const handleBan = async () => {
    try {
      setBanFeedback(null);
      await authClient.admin.banUser({
        userId: banUserId,
        banReason: banReason || undefined,
      });
      setBanFeedback('User banned successfully');
    } catch (err) {
      console.error(err);
      setBanFeedback('Error banning user');
    }
  };

  const handleUnban = async () => {
    try {
      setBanFeedback(null);
      await authClient.admin.unbanUser({ userId: banUserId });
      setBanFeedback('User unbanned successfully');
    } catch (err) {
      console.error(err);
      setBanFeedback('Error unbanning user');
    }
  };

  const loadRequests = async () => {
    setRequestsLoading(true);
    setRequestFeedback(null);

    try {
      const response = await fetch(`${fetchPath}/api/serverReq/data/getUserRequests`);
      if (!response.ok) {
        throw new Error('Unable to fetch user requests');
      }
      const json = (await response.json()) as { requests?: UserRequestItem[] };
      setRequests(json.requests || []);
    } catch (err) {
      console.error(err);
      setRequestFeedback('Failed to load user requests.');
    } finally {
      setRequestsLoading(false);
    }
  };

  const handleRequestAction = async (requestId: string, action: 'approve' | 'reject') => {
    setRequestActionLoading(requestId);
    setRequestFeedback(null);

    const requestItem = requests.find((r) => r.requestID === requestId);
    if (!requestItem) {
      setRequestFeedback('Request not found');
      setRequestActionLoading(null);
      return;
    }

    try {
      if (action === 'approve') {
        // type-specific admin actions
        if (requestItem.type === 'altStats') {
          const resp = await fetch(
            `${fetchPath}/api/serverReq/data/enableAltStatCalc/${requestItem.mangaId}`,
            { method: 'POST' }
          );
          if (!resp.ok) {
            const body = await resp.json().catch(() => ({}));
            const msg =
              typeof body === 'object' && body && 'message' in body
                ? (body as any).message
                : undefined;
            throw new Error(msg || 'Failed to enable alt stat calc');
          }
        }

        // mark request completed
        const changeResp = await fetch(
          `${fetchPath}/api/serverReq/data/changeRequestStatus/${requestId}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ newStatus: 'completed' }),
          }
        );

        if (!changeResp.ok) {
          const body = await changeResp.json().catch(() => ({}));
          const msg =
            typeof body === 'object' && body && 'message' in body
              ? (body as any).message
              : undefined;
          throw new Error(msg || 'Failed to update status');
        }

        setRequests((prev) =>
          prev.map((r) => (r.requestID === requestId ? { ...r, status: 'completed' } : r))
        );
        setRequestFeedback('Request approved successfully.');
      } else {
        const changeResp = await fetch(
          `${fetchPath}/api/serverReq/data/changeRequestStatus/${requestId}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ newStatus: 'denied' }),
          }
        );

        if (!changeResp.ok) {
          const body = await changeResp.json().catch(() => ({}));
          const msg =
            typeof body === 'object' && body && 'message' in body
              ? (body as any).message
              : undefined;
          throw new Error(msg || 'Failed to update status');
        }

        setRequests((prev) =>
          prev.map((r) => (r.requestID === requestId ? { ...r, status: 'denied' } : r))
        );
        setRequestFeedback('Request rejected successfully.');
      }
    } catch (err) {
      console.error(err);
      setRequestFeedback((err as Error).message || 'Unable to update request status.');
    } finally {
      setRequestActionLoading(null);
    }
  };

  React.useEffect(() => {
    loadRequests();
  }, []);

  return (
    <Box sx={{ p: { xs: 2, sm: 3 }, maxWidth: 1200 }}>
      <Grid container spacing={3}>
        {/* Impersonate */}
        <Grid size={{ xs: 12, md: 6 }}>
          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                Impersonation
              </Typography>

              {isLoading && <Typography variant="body2">Loading session…</Typography>}

              {!isLoading && isImpersonating && user && (
                <Alert severity="warning" sx={{ mb: 2 }}>
                  <Typography variant="subtitle2">Currently impersonating</Typography>
                  <Typography variant="body2">
                    User: {user.name ?? user.email ?? 'Unknown'}
                  </Typography>
                  <Typography variant="body2">User ID: {user.id}</Typography>
                </Alert>
              )}

              {!isLoading && !isImpersonating && (
                <TextField
                  fullWidth
                  label="User ID to impersonate"
                  size="small"
                  value={impersonateId}
                  onChange={(e) => setImpersonateId(e.target.value)}
                />
              )}

              {status && (
                <Alert severity="error" sx={{ mt: 2 }}>
                  {status}
                </Alert>
              )}
            </CardContent>

            <CardActions>
              {!isImpersonating ? (
                <Button variant="contained" onClick={handleImpersonate} disabled={!impersonateId}>
                  Start Impersonation
                </Button>
              ) : (
                <Button variant="outlined" color="warning" onClick={handleStopImpersonating}>
                  End Impersonation
                </Button>
              )}
            </CardActions>
          </Card>
        </Grid>

        {/* Ban / Unban */}
        <Grid size={{ xs: 12, md: 6 }}>
          <Card>
            <CardContent>
              <Typography variant="h6">Ban / Unban User</Typography>

              <TextField
                fullWidth
                value={banUserId}
                onChange={(e) => setBanUserId(e.target.value)}
                label="User ID"
                size="small"
                sx={{ mb: 1 }}
              />

              <TextField
                fullWidth
                value={banReason}
                onChange={(e) => setBanReason(e.target.value)}
                label="Ban Reason"
                size="small"
                sx={{ mb: 1 }}
              />

              {banFeedback && (
                <Alert severity="info" sx={{ mt: 1 }}>
                  {banFeedback}
                </Alert>
              )}
            </CardContent>

            <CardActions>
              <Button color="error" onClick={handleBan}>
                Ban User
              </Button>
              <Button color="success" onClick={handleUnban}>
                Unban User
              </Button>
            </CardActions>
          </Card>
        </Grid>

        {/* User Requests */}
        <Grid size={{ xs: 12 }}>
          <Card>
            <CardContent>
              <Typography variant="h6">User Requests</Typography>
              <Divider sx={{ my: 2 }} />

              {requestFeedback && (
                <Alert severity="info" sx={{ mb: 2 }}>
                  {requestFeedback}
                </Alert>
              )}

              {requestsLoading ? (
                <Typography variant="body2">Loading requests…</Typography>
              ) : requests.length === 0 ? (
                <Typography variant="body2">No requests found.</Typography>
              ) : (
                <Stack spacing={2}>
                  {requests.map((request) => (
                    <Box
                      key={request.requestID}
                      sx={{
                        p: 2,
                        border: 1,
                        borderColor: 'divider',
                        borderRadius: 1,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 1.5,
                      }}
                    >
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                          {request.type}
                        </Typography>
                        <Chip
                          size="small"
                          label={request.status}
                          color={
                            request.status === 'pending'
                              ? 'warning'
                              : request.status === 'approved'
                                ? 'success'
                                : 'default'
                          }
                          variant="outlined"
                          sx={{ textTransform: 'capitalize' }}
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
                          '& dd': { m: 0, wordBreak: 'break-all' },
                        }}
                      >
                        <dt>Request</dt>
                        <dd>{request.requestID}</dd>
                        <dt>User</dt>
                        <dd>{request.userID}</dd>
                        <dt>Manga</dt>
                        <dd>{request.mangaId}</dd>
                        {request.chapterUrl && (
                          <>
                            <dt>Chapter URL</dt>
                            <dd>
                              <Link
                                href={request.chapterUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                {request.chapterUrl}
                              </Link>
                            </dd>
                          </>
                        )}
                        {request.notes && (
                          <>
                            <dt>Reason</dt>
                            <dd style={{ wordBreak: 'normal' }}>{request.notes}</dd>
                          </>
                        )}
                      </Box>

                      {request.status === 'pending' && (
                        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                          {REFETCH_REQUEST_TYPES.includes(request.type) && (
                            <Button
                              size="small"
                              variant="outlined"
                              onClick={() =>
                                setCorrectionTarget((prev) => ({
                                  mangaId: request.mangaId,
                                  url: request.chapterUrl,
                                  n: (prev?.n ?? 0) + 1,
                                }))
                              }
                            >
                              Open in editor
                            </Button>
                          )}
                          <Button
                            size="small"
                            variant="contained"
                            onClick={() => handleRequestAction(request.requestID, 'approve')}
                            disabled={requestActionLoading === request.requestID}
                          >
                            Approve
                          </Button>
                          <Button
                            size="small"
                            variant="outlined"
                            color="error"
                            onClick={() => handleRequestAction(request.requestID, 'reject')}
                            disabled={requestActionLoading === request.requestID}
                          >
                            Reject
                          </Button>
                        </Stack>
                      )}
                    </Box>
                  ))}
                </Stack>
              )}
            </CardContent>
          </Card>
        </Grid>

        {/* Correct manga data */}
        <Grid size={{ xs: 12 }}>
          <MangaCorrection key={correctionTarget?.n ?? 0} open={correctionTarget} />
        </Grid>

        {/* Reports / Placeholder */}
        <Grid size={{ xs: 12 }}>
          <Card>
            <CardContent>
              {/* <Button onClick={() => navigate('/admin/users')}>User Management</Button>
              <Button onClick={() => navigate('/admin/audit-log')}>Audit Logs</Button>
              <Button onClick={() => navigate('/admin/stats')}>Statistics</Button> */}
              <Button
                onClick={() =>
                  new Notification('Test', { body: 'This is a Local Notification Test' })
                }
              >
                Test Notif
              </Button>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </Box>
  );
}
