import React, { useEffect, useState } from 'react';
import { mangaDetails } from '../../types';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import AppDialog from '../AppDialog';
import { toast } from 'react-toastify';
import { fetchPath } from '../../vars';
import { useQueryClient } from '@tanstack/react-query';
import ButtonBase from '@mui/material/ButtonBase';

interface SelectCoverModalProps {
  open: boolean;
  onClose: () => void;
  mangaInfo: Map<string, mangaDetails> | undefined;
  mangaId: string;
}

export default function SelectCoverModal({
  open,
  onClose,
  mangaInfo,
  mangaId,
}: SelectCoverModalProps) {
  const queryClient = useQueryClient();

  const manga = mangaInfo?.get(mangaId);
  const [selected, setSelected] = useState<number | null>(
    manga?.userCoverIndex !== undefined && manga.userCoverIndex >= 0 ? manga.userCoverIndex : null
  );

  useEffect(() => {
    if (manga?.userCoverIndex !== undefined && manga.userCoverIndex >= 0) {
      setSelected(manga.userCoverIndex);
    } else {
      setSelected(null);
    }
  }, [mangaId, manga?.userCoverIndex]);

  if (!mangaInfo || !manga) return null;

  async function submitCover(newIndex: number) {
    const notif = toast.loading('Setting Cover!', { closeOnClick: true, draggable: true });
    try {
      if (newIndex !== -1 && newIndex > (manga?.imageIndexes ?? 0)) {
        toast.update(notif, {
          render: 'Invalid Index',
          type: 'error',
          isLoading: false,
          autoClose: 5000,
          hideProgressBar: false,
          closeOnClick: true,
          draggable: true,
          progress: 0,
        });
        return;
      }

      const reply = await fetch(`${fetchPath}/api/data/update/userCover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mangaId: mangaId,
          newIndex: newIndex,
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
        return;
      }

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
      queryClient.invalidateQueries({ queryKey: ['userManga'] });
      setSelected(null);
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
      setSelected(null);
    }
  }

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title="Choose a cover"
      subtitle={manga.mangaName}
      maxWidth="lg"
      dividers
      actions={
        <>
          <Button
            color="inherit"
            onClick={() => {
              submitCover(-1); //set to latest chap
              onClose();
            }}
            sx={{ mr: 'auto' }}
          >
            Reset to default
          </Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() => {
              const indexToSend = selected === null ? -1 : selected;
              submitCover(indexToSend);
              onClose();
            }}
          >
            Set cover
          </Button>
        </>
      }
    >
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
          gap: 2,
          py: 2,
        }}
      >
        {Array.from({ length: (manga.imageIndexes ?? 0) + 1 }, (_, i) => i).map((index) => {
          const imgUrl = `${import.meta.env.VITE_IMG_URL}/${manga.mangaId}/${index}`;
          const isSelected = selected === index;

          return (
            <ButtonBase
              key={index}
              onClick={() => setSelected((prev) => (prev === index ? null : index))}
              aria-pressed={isSelected}
              sx={{
                position: 'relative',
                borderRadius: 1,
                overflow: 'hidden',
                aspectRatio: '2 / 3',
                bgcolor: 'background.raised',
                outline: (t) => (isSelected ? `3px solid ${t.palette.primary.main}` : 'none'),
                outlineOffset: 2,
                transition: 'opacity 0.15s ease-in-out',
                '&:hover': { opacity: 0.85 },
              }}
            >
              <Box
                component="img"
                src={imgUrl}
                alt={`${manga.mangaName} cover ${index + 1}`}
                loading="lazy"
                sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
              {isSelected && (
                <CheckCircleIcon
                  color="primary"
                  sx={{
                    position: 'absolute',
                    top: 6,
                    right: 6,
                    bgcolor: 'background.paper',
                    borderRadius: '50%',
                  }}
                />
              )}
            </ButtonBase>
          );
        })}
      </Box>
    </AppDialog>
  );
}
