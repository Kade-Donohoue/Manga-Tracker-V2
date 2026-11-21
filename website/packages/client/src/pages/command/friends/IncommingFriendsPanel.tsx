import ErrorState from '../../../components/ErrorState';
import Box from '@mui/material/Box';
import FriendIncommingCard from '../../../components/friends/FriendIncommingCard';
import { fetchPath } from '../../../vars';
import FriendCardSkeleton from '../../../components/friends/FriendCardSkeleton';
import { friendGridSx } from '../../../components/friends/FriendCardShell';
import FriendsEmptyState from '../../../components/friends/FriendsEmptyState';
import InboxOutlinedIcon from '@mui/icons-material/InboxOutlined';
import { useQuery } from '@tanstack/react-query';
import { friend } from '../../../types';

async function fetchRequests(): Promise<{ message: string; data: friend[] }> {
  const resp = await fetch(`${fetchPath}/api/friends/getRecieved`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
  });
  if (!resp.ok) {
    // toast.error('Unable To fetch friends!');
    throw new Error('Unable to fetch Incomming user requests!');
  }
  return resp.json();
}

export default function IncommingFriendsPanel() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['friends', 'incomming'],
    queryFn: fetchRequests,
    meta: {
      errorMessage: 'Failed to get Incomming friend Requests!',
    },
    staleTime: 20 * 1000,
  });

  if (isLoading)
    return (
      <Box sx={friendGridSx}>
        {Array.from({ length: 3 }).map((_, i) => (
          <FriendCardSkeleton key={i} />
        ))}
      </Box>
    );
  if (isError || !data) return <ErrorState onRetry={() => refetch()} />;

  if (data.data.length === 0)
    return (
      <FriendsEmptyState
        icon={<InboxOutlinedIcon />}
        title="No incoming requests"
        body="When someone sends you a friend request, it'll show up here."
      />
    );

  return (
    <Box sx={friendGridSx}>
      {data.data.map((friend) => (
        <FriendIncommingCard
          key={friend.friendId}
          userId={friend.userID}
          userName={friend.userName}
          imgUrl={friend.imageURl}
          sentAt={new Date(friend.sentAt.replace(' ', 'T') + 'Z')}
          requestId={friend.friendId}
        />
      ))}
    </Box>
  );
}
