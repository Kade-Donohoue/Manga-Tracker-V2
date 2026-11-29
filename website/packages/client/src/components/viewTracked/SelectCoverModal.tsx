import React, { useEffect, useState } from 'react';
import { mangaDetails } from '../../types';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import AppDialog from '../AppDialog';
import { toast } from 'react-toastify';
import { finishToast } from '../../notify';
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
        finishToast(notif, 'error', 'Invalid Index');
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
        finishToast(notif, 'error', 'An Internal Server Error Occurred!');
        return;
      }

      finishToast(notif, 'success', 'Success!');
      onClose();
      queryClient.invalidateQueries({ queryKey: ['userManga'] });
      setSelected(null);
    } catch (error) {
      console.error('Error adding manga: ', error);
      finishToast(notif, 'error', 'An Unknown Error has Occurred');
      setSelected(null);
    }
  }

  1
}
