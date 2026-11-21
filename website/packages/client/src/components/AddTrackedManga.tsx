import React, { useState } from 'react';
import { dropdownOption } from '../types';
import { toast } from 'react-toastify';
import { fetchPath } from '../vars';
import { useQueryClient } from '@tanstack/react-query';
import { useUserCategories } from '../hooks/useUserCategories';

import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import AppDialog from './AppDialog';
import { OptionSelect, SearchSelect } from './inputs/OptionSelect';

interface ChangeChapterModalProps {
  open: boolean;
  onClose: () => void;
  manga: {
    mangaName: string;
    mangaId: string;
    urlBase: string;
    slugList: string[];
    chapterTextList: string;
  } | null;
  friendId: string;
}

export default function AddTrackedManga({
  open,
  onClose,
  manga,
  friendId,
}: ChangeChapterModalProps) {
  const queryClient = useQueryClient();

  const [newChapter, setChapter] = React.useState<dropdownOption | null>(null);

  const { data: catOptions, isLoading: isLoadingCats, isError } = useUserCategories();
  const [selectedCat, setSelectedCat] = useState<dropdownOption | null>(
    catOptions ? catOptions[0] : null
  );

  React.useEffect(() => {
    if (manga) {
      const latest = manga.chapterTextList.at(-1); // last item before reversal = latest chapter
      if (latest) {
        setChapter({ value: latest, label: latest });
      }
    }
  }, [manga]);

  const addExistingManga = async () => {
    const notif = toast.loading('Changing Chapter!');

    if (!newChapter) {
      return toast.update(notif, {
        render: 'No Chapter Selected!',
        type: 'error',
        isLoading: false,
        autoClose: 5000,
      });
    }

    if (!manga) return;

    const index = manga.chapterTextList.indexOf(newChapter.label);
    if (index === undefined || index === -1) {
      return toast.update(notif, {
        render: 'Internal Error Adding Manga!',
        type: 'error',
        isLoading: false,
        autoClose: 5000,
      });
    }

    try {
      const reply = await fetch(`${fetchPath}/api/data/add/existingManga`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mangaId: manga.mangaId,
          index: index,
          currentChap: manga.chapterTextList[index],
          userCat: selectedCat?.value,
        }),
      });

      if (reply.ok) {
        queryClient.invalidateQueries({ queryKey: ['userManga'] });
        queryClient.invalidateQueries({ queryKey: [friendId] });

        const replyBody: { message: string } = await reply.json();

        toast.update(notif, {
          render: replyBody.message,
          type: 'success',
          isLoading: false,
          autoClose: 5000,
        });
      } else {
        const data: { message: string; url?: string } = await reply.json();
        toast.update(notif, {
          render: data.message || 'Failed to Add Manga.',
          type: 'error',
          isLoading: false,
          autoClose: 5000,
        });
      }
    } catch (err) {
      console.error(err);
      toast.update(notif, {
        render: 'An Unknown Error has Occurred',
        type: 'error',
        isLoading: false,
        autoClose: 5000,
      });
    }
  };

  const chapterOptions = React.useMemo(
    () =>
      (manga?.chapterTextList ?? '')
        .split(',')
        .filter(Boolean)
        .reverse()
        .map((text) => ({ value: text, label: text })),
    [manga?.chapterTextList]
  );

  if (!manga) return null;

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={manga.mangaName}
      subtitle="Select the last chapter you've read"
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            onClick={() => {
              addExistingManga();
              onClose();
            }}
            variant="contained"
          >
            Add to library
          </Button>
        </>
      }
    >
      <SearchSelect
        id="chap"
        label="Chapter"
        value={newChapter}
        onChange={setChapter}
        options={chapterOptions}
      />
      <OptionSelect
        id="cat-select"
        label="Category"
        value={selectedCat}
        onChange={setSelectedCat}
        options={catOptions}
        loading={isLoadingCats}
      />
    </AppDialog>
  );
}
