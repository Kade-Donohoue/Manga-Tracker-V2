import { timeAgo } from '../../utils';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-toastify';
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
      return toast.update(notif, {
        render: ((await results.json()) as any).message,
        type: 'error',
        isLoading: false,
        autoClose: 5000,
        hideProgressBar: false,
        closeOnClick: true,
        draggable: true,
        progress: 0,
      });
    }

    toast.update(notif, {
      render: 'Request Canceled!',
      type: 'success',
      isLoading: false,
      autoClose: 5000,
      hideProgressBar: false,
      closeOnClick: true,
      draggable: true,
      progress: 0,
    });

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
