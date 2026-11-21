import React from 'react';
import { dropdownOption, mangaDetails } from '../types';
import { toast } from 'react-toastify';
import { fetchPath } from '../vars';
import { useQueryClient } from '@tanstack/react-query';
import AppDialog from './AppDialog';
import { OptionSelect, SearchSelect } from './inputs/OptionSelect';

import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';

interface ChangeChapterModalProps {
  open: boolean;
  onClose: () => void;
  mangaInfo: Map<string, mangaDetails> | undefined;
  mangaIds: string[];
}

export default function ChangeChapterModal({
  open,
  onClose,
  mangaInfo,
  mangaIds,
}: ChangeChapterModalProps) {
  const mangaId = mangaIds.length === 1 ? mangaIds[0] : null;

  const queryClient = useQueryClient();
  const [newChapter, setChapter] = React.useState<dropdownOption | null>(null);
  const [chapterOptions, setChapterOptions] = React.useState<dropdownOption[]>([]);

  const [menuAnchor, setMenuAnchor] = React.useState<null | HTMLElement>(null);
  const [menuType, setMenuType] = React.useState<'next' | 'prev' | null>(null);

  const handleContextMenu = (event: React.MouseEvent, type: 'next' | 'prev') => {
    event.preventDefault(); // stop default browser menu
    setMenuAnchor(event.currentTarget as HTMLElement);
    setMenuType(type);
  };

  const handleJump = (amount: number, menuType: 'next' | 'prev' | null) => {
    if (!newChapter) return setChapter(chapterOptions.at(-1) ?? null);

    const curIndex = chapterOptions.indexOf(newChapter);
    let newIndex;

    if (menuType === 'prev') {
      newIndex = (curIndex + amount) % chapterOptions.length;
    } else {
      newIndex = newIndex = (curIndex - amount + chapterOptions.length) % chapterOptions.length;
    }

    setChapter(chapterOptions[newIndex]);
    setMenuAnchor(null);
    setMenuType(null);
  };

  React.useEffect(() => {
    if (mangaInfo && mangaId) {
      const list = mangaInfo.get(mangaId)?.chapterTextList ?? [];
      const opts = list
        .slice()
        .reverse()
        .map((text) => ({ value: text, label: text }));
      setChapterOptions(opts);

      const latestOpt = opts[0];
      if (latestOpt) {
        setChapter(latestOpt);
      }
    }
  }, [mangaInfo, mangaId]);

  const changeCurrChapter = async () => {
    const notif = toast.loading('Changing Chapter!');

    if (!newChapter) {
      return toast.update(notif, {
        render: 'No Chapter Selected!',
        type: 'error',
        isLoading: false,
        autoClose: 5000,
      });
    }

    if (!mangaInfo || !mangaId) return;

    const newIndex = mangaInfo.get(mangaId)?.chapterTextList.indexOf(newChapter.label);
    if (newIndex === undefined || newIndex === -1) {
      return toast.update(notif, {
        render: 'Internal Error Updating Chapter!',
        type: 'error',
        isLoading: false,
        autoClose: 5000,
      });
    }

    try {
      const reply = await fetch(`${fetchPath}/api/data/update/updateCurrentIndex`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mangaId: mangaId,
          newIndex: newIndex,
          currentChap: mangaInfo.get(mangaId)?.chapterTextList[newIndex],
        }),
      });

      if (reply.ok) {
        queryClient.invalidateQueries({ queryKey: ['userManga'] });

        toast.update(notif, {
          render: 'Chapter Successfully Changed!',
          type: 'success',
          isLoading: false,
          autoClose: 5000,
        });
      } else {
        const data: { message: string; url?: string } = await reply.json();
        toast.update(notif, {
          render: data.message || 'Failed to update chapter.',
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

  if (!mangaInfo || !mangaId) return null;

  const jumpButtons: { label: string; onClick: () => void; menu?: 'next' | 'prev' }[] = [
    { label: 'First', onClick: () => setChapter(chapterOptions.at(-1) ?? null) },
    { label: 'Prev', onClick: () => handleJump(1, 'prev'), menu: 'prev' },
    {
      label: 'Current',
      onClick: () =>
        setChapter(
          chapterOptions[
            Math.abs((mangaInfo?.get(mangaId)?.currentIndex || 0) - chapterOptions.length + 1)
          ]
        ),
    },
    { label: 'Next', onClick: () => handleJump(1, 'next'), menu: 'next' },
    { label: 'Latest', onClick: () => setChapter(chapterOptions[0]) },
  ];

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title="Select the last chapter you've read"
      subtitle={mangaInfo.get(mangaId)?.mangaName}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            onClick={() => {
              changeCurrChapter();
              onClose();
            }}
            variant="contained"
          >
            Save
          </Button>
        </>
      }
    >
      <SearchSelect
        label="Chapter"
        value={newChapter}
        onChange={setChapter}
        options={chapterOptions}
      />

      <div>
        <Typography variant="overline" color="text.secondary">
          Jump to
        </Typography>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mt: 0.5 }}>
          {jumpButtons.map((b) => (
            <Button
              key={b.label}
              variant="outlined"
              size="small"
              onClick={b.onClick}
              onContextMenu={b.menu ? (e) => handleContextMenu(e, b.menu!) : undefined}
              sx={{ flex: '1 1 0', minWidth: 72 }}
            >
              {b.label}
            </Button>
          ))}
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          Right-click Prev or Next to jump several chapters.
        </Typography>
      </div>

      <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={() => setMenuAnchor(null)}>
        {[5, 10, 15, 20, 25].map((amt) => (
          <MenuItem key={amt} onClick={() => handleJump(amt, menuType)}>
            {menuType === 'next' ? `Go Forward ${amt}` : `Go Back ${amt}`}
          </MenuItem>
        ))}
      </Menu>
    </AppDialog>
  );
}
