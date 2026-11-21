import React, { useState } from 'react';

import Button from '@mui/material/Button';

import { toast } from 'react-toastify';
import { useQueryClient } from '@tanstack/react-query';
import { fetchPath } from '../vars';
import AppDialog from './AppDialog';
import TextField from '@mui/material/TextField';

interface SetUserTitleModalProps {
  open: boolean;
  onClose: () => void;
  mangaId: string;
}

const SetUserTitleModal: React.FC<SetUserTitleModalProps> = ({ open, onClose, mangaId }) => {
  const queryClient = useQueryClient();
  const [isLoading, setIsLoading] = useState(false);

  async function submitTitle() {
    if (isLoading) return toast.error('Already setting!');
    const notif = toast.loading('Setting Title!', { closeOnClick: true, draggable: true });
    try {
      setIsLoading(true);
      const titleBox = document.getElementById('titleInput') as HTMLInputElement | null;
      let title: string | null = titleBox?.value.trim() || null;

      if (title?.length ? title.length > 192 : false) {
        toast.update(notif, {
          render: 'Title is To Long, max length of 192',
          type: 'error',
          isLoading: false,
          autoClose: 5000,
          hideProgressBar: false,
          closeOnClick: true,
          draggable: true,
          progress: 0,
        });
        setIsLoading(false);
        return;
      }

      const reply = await fetch(`${fetchPath}/api/data/update/userTitle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mangaId: mangaId,
          newTitle: title,
        }),
      });

      if (!reply.ok) {
        toast.update(notif, {
          render: 'An Internal Server Error Occurred!',
          type: 'error',
          isLoading: false,
          autoClose: 5000,
          hideProgressBar: false,
          closeOnClick: true,
          draggable: true,
          progress: 0,
        });
        setIsLoading(false);
        return;
      }

      titleBox!.value = '';

      toast.update(notif, {
        render: 'Success!',
        type: 'success',
        isLoading: false,
        autoClose: 5000,
        hideProgressBar: false,
        closeOnClick: true,
        draggable: true,
        progress: 0,
      });
      onClose();
      setIsLoading(false);
      queryClient.invalidateQueries({ queryKey: ['userManga'] });
    } catch (error) {
      console.error('Error adding manga: ', error);
      toast.update(notif, {
        render: 'An Unknown Error has Occurred',
        type: 'error',
        isLoading: false,
        autoClose: 5000,
        hideProgressBar: false,
        closeOnClick: true,
        draggable: true,
        progress: 0,
      });
      setIsLoading(false);
    }
  }

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title="Set a custom title"
      subtitle="Leave blank to reset to the original title."
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            onClick={() => {
              submitTitle();
              onClose();
            }}
            variant="contained"
            disabled={isLoading}
          >
            {isLoading ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <TextField
        id="titleInput"
        name="titleInput"
        label="Title"
        placeholder="Best Manga in The World!"
        fullWidth
        autoFocus
        slotProps={{ htmlInput: { maxLength: 192 } }}
      />
    </AppDialog>
  );
};

export default SetUserTitleModal;
