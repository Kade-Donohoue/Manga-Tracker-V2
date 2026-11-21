import { toast } from 'react-toastify';
import { fetchPath } from '../vars';
import { useQueryClient } from '@tanstack/react-query';

import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogActions from '@mui/material/DialogActions';
import Button from '@mui/material/Button';

interface ConfirmRemovalDialogProps {
  open: boolean;
  onClose: () => void;
  mangaIds: string[];
  afterRemove?: () => void; // optional callback after successful removal
}

export default function ConfirmRemovalModal({
  open,
  onClose,
  mangaIds,
  afterRemove,
}: ConfirmRemovalDialogProps) {
  const queryClient = useQueryClient();

  async function removeManga(mangaId: string) {
    let notif = toast.loading('Removing Manga!');

    try {
      if (!mangaId) {
        toast.update(notif, {
          render: 'No Manga Selected!',
          type: 'error',
          isLoading: false,
          autoClose: 5000,
        });
        return;
      }

      const reply = await fetch(`${fetchPath}/api/data/remove/userManga/${mangaId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      });

      if (reply.ok) {
        afterRemove?.();
        toast.update(notif, {
          render: 'Manga Successfully Removed!',
          type: 'success',
          isLoading: false,
          autoClose: 5000,
        });

        queryClient.invalidateQueries({ queryKey: ['userManga'] });
      } else {
        const data: { message?: string } = await reply.json();
        toast.update(notif, {
          render: data?.message || 'Failed to remove manga.',
          type: 'error',
          isLoading: false,
          autoClose: 5000,
        });
      }
    } catch (error) {
      console.error('Remove manga error:', error);
      toast.update(notif, {
        render: 'An Unknown Error has Occurred',
        type: 'error',
        isLoading: false,
        autoClose: 5000,
      });
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      aria-labelledby="remove-dialog-title"
      aria-describedby="remove-dialog-description"
    >
      <DialogTitle id="remove-dialog-title">
        {mangaIds.length > 1 ? `Remove ${mangaIds.length} manga?` : 'Remove manga?'}
      </DialogTitle>
      <DialogContent>
        <DialogContentText id="remove-dialog-description">
          You'll stop tracking {mangaIds.length > 1 ? 'these manga' : 'this manga'}, and your
          progress for {mangaIds.length > 1 ? 'them' : 'it'} will be permanently deleted.
        </DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} autoFocus>
          Cancel
        </Button>
        <Button
          onClick={async () => {
            for (const mangaId of mangaIds) {
              await removeManga(mangaId);
            }
            onClose();
          }}
          variant="contained"
          color="error"
        >
          Remove
        </Button>
      </DialogActions>
    </Dialog>
  );
}
