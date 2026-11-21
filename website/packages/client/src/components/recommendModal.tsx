import React from 'react';
import { toast } from 'react-toastify';
import { fetchPath } from '../vars';
import { dropdownOption, mangaDetails } from '../types';
import { useFriends } from '../hooks/useFriends';

import Button from '@mui/material/Button';
import AppDialog from './AppDialog';
import { OptionSelect, SearchSelect } from './inputs/OptionSelect';

interface RecommendModalProps {
  open: boolean;
  onClose: () => void;
  mangaIds: string[];
  onSuccess: () => void;
}

const sendRecommendation = async (mangaId: string, friendId: string | undefined) => {
  if (!friendId) toast.error('Select a Friend!', { closeOnClick: true, draggable: true });
  const notif = toast.loading('Sending Recommendation!', { closeOnClick: true, draggable: true });

  const result = await fetch(`${fetchPath}/api/friends/recomendManga`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      mangaId: mangaId,
      friendId: friendId,
    }),
  });

  if (!result.ok) {
    return toast.update(notif, {
      render: ((await result.json()) as any).message,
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
    render: 'Recommendation Sent!',
    type: 'success',
    isLoading: false,
    autoClose: 5000,
    hideProgressBar: false,
    closeOnClick: true,
    draggable: true,
    progress: 0,
  });
};

export default function RecommendModal({
  open,
  onClose,
  mangaIds,
  onSuccess,
}: RecommendModalProps) {
  const { data: friends, isLoading, isError } = useFriends();

  const friendOptions: dropdownOption[] | undefined = friends?.data.map((f) => {
    return { label: f.userName, value: f.userID } as dropdownOption;
  });

  const [friend, setFriend] = React.useState<dropdownOption | null>();

  friends?.data;
  if (!mangaIds || mangaIds.length === 0) return <div />;

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title="Recommend to a friend"
      subtitle={mangaIds.length > 1 ? `${mangaIds.length} manga selected` : undefined}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            onClick={() => {
              mangaIds.forEach((mangaId) => {
                sendRecommendation(mangaId, friend?.value);
              });
              onSuccess();
              onClose();
            }}
            variant="contained"
          >
            Send
          </Button>
        </>
      }
    >
      <SearchSelect
        id="friend"
        label="Friend"
        placeholder="Choose a friend…"
        value={friend ?? null}
        onChange={setFriend}
        options={friendOptions}
        loading={isLoading}
      />
    </AppDialog>
  );
}
