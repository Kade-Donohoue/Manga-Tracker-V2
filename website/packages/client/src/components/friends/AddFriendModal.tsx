import React, { useState } from 'react';
import { toast } from 'react-toastify';
import { useQueryClient } from '@tanstack/react-query';
import { fetchPath } from '../../vars';

import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import AppDialog from '../AppDialog';

interface addFriendModalProps {
  open: boolean;
  onClose: () => void;
}

const AddFriendModal: React.FC<addFriendModalProps> = ({ open, onClose }) => {
  const queryClient = useQueryClient();

  const [isLoading, setIsLoading] = useState(false);

  async function submitRequest() {
    setIsLoading(true);
    const notif = toast.loading('Sending Request!', { closeOnClick: true, draggable: true });

    const userName = (document.getElementById('UIn') as HTMLInputElement)?.value;

    const results = await fetch(`${fetchPath}/api/friends/sendRequest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        userName: userName.trim(),
      }),
    });

    setIsLoading(false);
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
      render: 'Request Sent!',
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
    <AppDialog
      open={open}
      onClose={onClose}
      title="Add a friend"
      subtitle="Send a friend request by username."
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            onClick={() => {
              submitRequest();
              onClose();
            }}
            variant="contained"
            disabled={isLoading}
          >
            {isLoading ? 'Sending…' : 'Send request'}
          </Button>
        </>
      }
    >
      <TextField
        id="UIn"
        name="iIn"
        label="Username"
        placeholder="Person1234"
        autoComplete="off"
        fullWidth
        autoFocus
      />
    </AppDialog>
  );
};

export default AddFriendModal;
