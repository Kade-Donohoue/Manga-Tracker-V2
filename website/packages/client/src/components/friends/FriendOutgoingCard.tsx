import { timeAgo } from '../../utils';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import { finishToast } from '../../notify';
import { fetchPath } from '../../vars';

import Button from '@mui/material/Button';
import CloseIcon from '@mui/icons-material/Close';
import FriendCardShell from './FriendCardShell';

export default function FriendOutgoingCard(userData: {
  userId: string;
  userName: string;
  sentAt: Date;
  imgUrl: string;
  requestId: number;
}) {
  const queryClient = useQueryClient();

  async function cancelRequest(requestId: number) {
    const notif = toast.loading('Sending Request!', { closeOnClick: true, draggable: true });

    const results = await fetch(`${fetchPath}/api/friends/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requestId: requestId,
      }),
    });

    if (!results.ok) {
      return finishToast(notif, 'error', ((await results.json()) as any).message);
    }

    finishToast(notif, 'success', 'Request Canceled!');

    queryClient.invalidateQueries({ queryKey: ['friends'] });
  }

  return (
    <FriendCardShell
      name={userData.userName}
      imageUrl={userData.imgUrl}
      subtitle={`Sent ${timeAgo(userData.sentAt)}`}
      actions={
        <Button
          variant="outlined"
          color="inherit"
          startIcon={<CloseIcon />}
          sx={{ flex: 1 }}
          onClick={() => cancelRequest(userData.requestId)}
        >
          Cancel request
        </Button>
      }
    />
  );
}
