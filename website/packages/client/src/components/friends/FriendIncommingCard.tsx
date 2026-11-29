import { timeAgo } from '../../utils';
import { toast } from 'react-toastify';
import { finishToast } from '../../notify';
import { fetchPath } from '../../vars';
import { useQueryClient } from '@tanstack/react-query';

import Button from '@mui/material/Button';
import FriendCardShell from './FriendCardShell';
import CloseIcon from '@mui/icons-material/Close';
import CheckIcon from '@mui/icons-material/Check';

export default function FriendIncommingCard(userData: {
  userId: string;
  userName: string;
  sentAt: Date;
  imgUrl: string;
  requestId: number;
}) {
  const queryClient = useQueryClient();

  async function updateRequest(requestId: number, newStatus: string) {
    const notif = toast.loading('Accepting Request!', { closeOnClick: true, draggable: true });

    const results = await fetch(`${fetchPath}/api/friends/updateStatus`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requestId: requestId,
        newStatus: newStatus,
      }),
    });

    if (!results.ok) {
      return finishToast(notif, 'error', ((await results.json()) as any).message);
    }

    finishToast(notif, 'success', `Request ${newStatus}!`);

    queryClient.invalidateQueries({ queryKey: ['friends'] });
  }

  return (
    <FriendCardShell
      name={userData.userName}
      imageUrl={userData.imgUrl}
      subtitle={`Sent ${timeAgo(userData.sentAt)}`}
      actions={
        <>
          <Button
            variant="contained"
            startIcon={<CheckIcon />}
            sx={{ flex: 1 }}
            onClick={() => updateRequest(userData.requestId, 'accepted')}
          >
            Accept
          </Button>
          <Button
            variant="outlined"
            color="inherit"
            startIcon={<CloseIcon />}
            sx={{ flex: 1 }}
            onClick={() => updateRequest(userData.requestId, 'declined')}
          >
            Decline
          </Button>
        </>
      }
    />
  );
}
