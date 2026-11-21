import { friend } from '../../types';
import { fetchPath } from '../../vars';
import { toast } from 'react-toastify';

import Box from '@mui/material/Box';
import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import ConfirmRemoveDialog from '../ConfirmRemoveDialog';

import Divider from '@mui/material/Divider';
import FriendCardShell, { FriendStat } from './FriendCardShell';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Menu from '@mui/material/Menu';
import MoreVertIcon from '@mui/icons-material/MoreVert';

export default function FriendCard({
  friend,
  openFriend,
}: {
  friend: friend;
  openFriend: (friendId: string) => void;
}) {
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  const queryClient = useQueryClient();

  const [anchorEl, setAnchorEl] = React.useState<null | HTMLElement>(null);
  const menuOpen = Boolean(anchorEl);
  const handleMenuClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setAnchorEl(event.currentTarget);
  };
  const handleMenuClose = () => {
    setAnchorEl(null);
  };

  async function removeFriend(requestId: number) {
    const notif = toast.loading('Sending Request!', { closeOnClick: true, draggable: true });
    const resp = await fetch(`${fetchPath}/api/friends/remove`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requestId: requestId,
      }),
    });
    if (!resp.ok) {
      return toast.update(notif, {
        render: ((await resp.json()) as any).message,
        type: 'error',
        isLoading: false,
        autoClose: 5000,
        hideProgressBar: false,
        closeOnClick: true,
        draggable: true,
        progress: 0,
      });
    }
    queryClient.invalidateQueries({ queryKey: ['friends'] });
    toast.update(notif, {
      render: `Friendship Removed!`,
      type: 'success',
      isLoading: false,
      autoClose: 5000,
      hideProgressBar: false,
      closeOnClick: true,
      draggable: true,
      progress: 0,
    });
  }

  const since = new Date(friend.respondedAt.replace(' ', 'T') + 'Z').toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  return (
    <>
      <FriendCardShell
        name={friend.userName}
        imageUrl={friend.imageURl}
        subtitle={`Friends since ${since}`}
        onClick={() => openFriend(friend.userID)}
        headerAction={
          <>
            <IconButton aria-label="Friend options" size="small" onClick={handleMenuClick}>
              <MoreVertIcon fontSize="small" />
            </IconButton>
            <Menu anchorEl={anchorEl} open={menuOpen} onClose={handleMenuClose}>
              <MenuItem
                onClick={() => {
                  handleMenuClose();
                  openFriend(friend.userID);
                }}
              >
                Open
              </MenuItem>
              <MenuItem
                onClick={() => {
                  handleMenuClose();
                  setConfirmOpen(true);
                }}
                sx={{ color: 'error.main' }}
              >
                Remove friend
              </MenuItem>
            </Menu>
          </>
        }
      >
        <Box sx={{ display: 'flex', gap: 2 }}>
          <FriendStat label="Manga tracked" value={friend.mangaCount} />
          <Divider orientation="vertical" flexItem />
          <FriendStat label="Chapters read" value={friend.chaptersRead} />
        </Box>
      </FriendCardShell>

      <ConfirmRemoveDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          removeFriend(friend.friendId);
        }}
        itemName={`Friendship with ${friend.userName}`}
      />
    </>
  );
}
