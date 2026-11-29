import React, { useState } from 'react';
import { dropdownOption } from '../types';
import { toast } from 'react-toastify';
import { finishToast } from '../notify';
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
    chapterTextList: string[];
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
  const [selectedCat, setSelectedCat] = useState<dropdownOption | null>(null);

  // Categories load async, so pick the first one once they arrive
  React.useEffect(() => {
    if (!selectedCat && catOptions?.length) setSelectedCat(catOptions[0]);
  }, [catOptions, selectedCat]);

  React.useEffect(() => {
    if (manga) {
      const latest = manga.chapterTextList.at(-1); // list is oldest-first, so last = latest
      if (latest) {
        setChapter({ value: latest, label: latest });
      }
    }
  }, [manga]);

  const addExistingManga = async () => {
    const notif = toast.loading('Adding Manga!');

    if (!newChapter) {
      return finishToast(notif, 'error', 'No Chapter Selected!');
    }

    if (!manga) return;
    if (!selectedCat) {
      return finishToast(notif, 'error', 'No Category Selected!');
    }

    const index = manga.chapterTextList.indexOf(newChapter.label);
    if (index === -1) {
      return finishToast(notif, 'error', 'Internal Error Adding Manga!');
    }

    try {
      const reply = await fetch(`${fetchPath}/api/data/add/recomended`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mangaId: manga.mangaId,
          index: index,
          currentChap: manga.chapterTextList[index],
          userCat: selectedCat.value,
        }),
      });

      if (reply.ok) {
        queryClient.invalidateQueries({ queryKey: ['userManga'] });
        queryClient.invalidateQueries({ queryKey: ['friend', friendId] });

        const replyBody: { message: string } = await reply.json();

        finishToast(notif, 'success', replyBody.message);
      } else {
        const data: { message: string; url?: string } = await reply.json();
        finishToast(notif, 'error', data.message || 'Failed to Add Manga.');
      }
    } catch (err) {
      console.error(err);
      finishToast(notif, 'error', 'An Unknown Error has Occurred');
    }
  };

  const chapterOptions = React.useMemo(
    () =>
      (manga?.chapterTextList ?? [])
        .filter(Boolean)
        .slice()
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
