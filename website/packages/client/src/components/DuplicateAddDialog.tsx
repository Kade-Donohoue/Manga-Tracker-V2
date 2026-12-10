import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import AppDialog from './AppDialog';
import { fetchPath } from '../vars';
import { siteForUrl } from '../supportedSites';
import { DuplicateAdd, onDuplicateAdd } from '../duplicateAdds';

type Choice = 'stay' | 'move' | 'report';

/**
 * Shown when an add turns out to be a series the user already reads on another site: stay on the
 * old site (the new entry is removed), move to the new one (switch, keeping place, category and
 * title), or report that they aren't the same series (both stay). Closing it keeps both for now;
 * the detail view's "Also on" row can still switch later.
 */
export default function DuplicateAddDialog() {
  const queryClient = useQueryClient();
  const [queue, setQueue] = useState<DuplicateAdd[]>([]);
  const [reporting, setReporting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(
    () =>
      onDuplicateAdd((add) =>
        setQueue((q) => (q.some((d) => d.fetchId === add.fetchId) ? q : [...q, add]))
      ),
    []
  );

  const current = queue[0] ?? null;

  const next = () => {
    setQueue((q) => q.slice(1));
    setReporting(false);
    setNote('');
  };

  if (!current) return null;

  const { duplicateOf } = current;
  const oldSite = siteForUrl(duplicateOf.urlBase).name;
  const newSite = siteForUrl(current.url).name;
  const name = duplicateOf.userTitle || duplicateOf.mangaName;

  const resolve = async (choice: Choice) => {
    setBusy(true);
    try {
      const resp = await fetch(`${fetchPath}/api/data/update/resolveDuplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          newMangaId: current.newMangaId,
          oldMangaId: duplicateOf.mangaId,
          choice,
          ...(choice === 'report' && note.trim() && { note: note.trim() }),
        }),
      });
      const body = (await resp.json().catch(() => ({}))) as { message?: string };
      if (!resp.ok) {
        toast.error(body.message || 'Something went wrong');
        return;
      }
      queryClient.invalidateQueries({ queryKey: ['userManga'] });
      queryClient.invalidateQueries({ queryKey: ['linkedSources'] });
      toast.success(
        choice === 'stay'
          ? `Kept reading on ${oldSite}`
          : choice === 'move'
            ? `Now reading on ${newSite}`
            : 'Thanks, an admin will take a look. Both stay in your list for now.'
      );
      next();
    } catch {
      toast.error('Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppDialog
      open
      onClose={busy ? () => {} : next}
      title="You're already reading this"
      subtitle={name}
      maxWidth="sm"
      actions={
        reporting ? (
          <>
            <Button onClick={() => setReporting(false)} disabled={busy}>
              Back
            </Button>
            <Button variant="contained" onClick={() => resolve('report')} disabled={busy}>
              Send report
            </Button>
          </>
        ) : (
          <>
            <Button color="inherit" onClick={() => setReporting(true)} sx={{ mr: 'auto' }}>
              Report issue
            </Button>
            <Button variant="outlined" onClick={() => resolve('stay')} disabled={busy}>
              Stay on {oldSite}
            </Button>
            <Button variant="contained" onClick={() => resolve('move')} disabled={busy}>
              Move to {newSite}
            </Button>
          </>
        )
      }
    >
      {reporting ? (
        <Box sx={{ display: 'grid', gap: 2 }}>
          <Typography variant="body2" color="text.secondary">
            If these aren't the same series, tell us and an admin will unlink them. Both stay in
            your list until then.
          </Typography>
          <TextField
            autoFocus
            multiline
            minRows={2}
            size="small"
            label="What's wrong? (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 400 } }}
          />
        </Box>
      ) : (
        <Box sx={{ display: 'grid', gap: 1.5 }}>
          <Typography variant="body2">
            You already read “{name}” on{' '}
            {duplicateOf.readUrl ? (
              <Link href={duplicateOf.readUrl} target="_blank" rel="noopener noreferrer">
                {oldSite}
                <OpenInNewIcon sx={{ fontSize: 14, ml: 0.25, verticalAlign: 'middle' }} />
              </Link>
            ) : (
              oldSite
            )}
            {duplicateOf.currentChap ? ` (Ch. ${duplicateOf.currentChap})` : ''}, and just added it
            from {newSite}.
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Stay on {oldSite} to drop the new entry, or move to {newSite} to read it there from now
            on. Your place, category and title carry over.
          </Typography>
          {queue.length > 1 && (
            <Typography variant="caption" color="text.secondary">
              {queue.length - 1} more after this one
            </Typography>
          )}
        </Box>
      )}
    </AppDialog>
  );
}
