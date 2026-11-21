import ErrorState from '../../../components/ErrorState';
import Box from '@mui/material/Box';
import FriendCard from '../../../components/friends/FriendCard';
import { useFriends } from '../../../hooks/useFriends';
import { useState } from 'react';
import FriendModal from '../../../components/friends/FriendModal';
import FriendCardSkeleton from '../../../components/friends/FriendCardSkeleton';
import { friendGridSx } from '../../../components/friends/FriendCardShell';
import FriendsEmptyState from '../../../components/friends/FriendsEmptyState';
import GroupOutlinedIcon from '@mui/icons-material/GroupOutlined';

export default function FriendsPanel() {
  const { data, isLoading, isError, refetch } = useFriends();

  const [friendOpen, setFriendOpen] = useState<string | undefined>(undefined);

  if (isLoading)
    return (
      <Box sx={friendGridSx}>
        {Array.from({ length: 8 }).map((_, index) => (
          <FriendCardSkeleton key={index} />
        ))}
      </Box>
    );

  if (isError) return <ErrorState onRetry={() => refetch()} />;

  if (!data?.data.length)
    return (
      <FriendsEmptyState
        icon={<GroupOutlinedIcon />}
        title="No friends yet"
        body="Send a request from the Outgoing tab to see what your friends are reading."
      />
    );

  return (
    <>
      {/* Outside the grid: FriendModal renders a placeholder <div> while loading,
          which would otherwise take the first grid cell and shift the cards. */}
      <FriendModal
        open={Boolean(friendOpen)}
        onCloseFriend={() => setFriendOpen(undefined)}
        friend={data?.data.find((f) => f.userID === friendOpen)}
      />
      <Box sx={friendGridSx}>
        {data?.data.map((friend) => (
          <FriendCard friend={friend} openFriend={setFriendOpen} key={friend.userID} />
        ))}
      </Box>
    </>
  );
}
