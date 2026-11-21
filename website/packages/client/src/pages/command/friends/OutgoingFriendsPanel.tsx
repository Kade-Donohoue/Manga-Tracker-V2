import ErrorState from '../../../components/ErrorState';
import FriendOutgoingCard from '../../../components/friends/FriendOutgoingCard';
import { friend } from '../../../types';
import { fetchPath } from '../../../vars';
import { useQuery } from '@tanstack/react-query';
import React from 'react';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1';
import OutboxOutlinedIcon from '@mui/icons-material/OutboxOutlined';
import AddFriendModal from '../../../components/friends/AddFriendModal';
import FriendCardSkeleton from '../../../components/friends/FriendCardSkeleton';
import { friendGridSx } from '../../../components/friends/FriendCardShell';
import FriendsEmptyState from '../../../components/friends/FriendsEmptyState';

async function fetchRequests(): Promise<{ message: string; data: friend[] }> {
  const resp = await fetch(`${fetchPath}/api/friends/getSent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
  });
  if (!resp.ok) {
    // toast.error('Unable To fetch friends!');
    throw new Error('Unable to fetch Outgoing Friend Requests!');
  }
  return resp.json();
}

export default function OutgoingFriendsPanel() {
  const [addOpen, setAddOpen] = React.useState<boolean>(false);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['friends', 'outgoing'],
    queryFn: fetchRequests,
    meta: {
      errorMessage: 'Failed to get Outgoing Friend Requests!',
    },
    staleTime: 60 * 1000,
  });

  if (isLoading)
    return (
      <Box sx={friendGridSx}>
        {Array.from({ length: 3 }).map((_, i) => (
          <FriendCardSkeleton key={i} />
        ))}
      </Box>
    );
  if (isError) return <ErrorState onRetry={() => refetch()} />;

  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', mb: 2, gap: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          Requests you've sent that are waiting for a response.
        </Typography>
        <Button variant="contained" startIcon={<PersonAddIcon />} onClick={() => setAddOpen(true)}>
          Add friend
        </Button>
      </Box>

      {data?.data.length ? (
        <Box sx={friendGridSx}>
          {data.data.map((friend) => (
            <FriendOutgoingCard
              key={friend.friendId}
              userId={friend.userID}
              userName={friend.userName}
              imgUrl={friend.imageURl}
              sentAt={new Date(friend.sentAt.replace(' ', 'T') + 'Z')}
              requestId={friend.friendId}
            />
          ))}
        </Box>
      ) : (
        <FriendsEmptyState
          icon={<OutboxOutlinedIcon />}
          title="No pending requests"
          body="Add a friend by username to start sharing what you're reading."
        />
      )}

      <AddFriendModal open={addOpen} onClose={() => setAddOpen(false)} />
    </>
  );
}
