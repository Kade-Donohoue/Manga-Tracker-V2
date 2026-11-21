import React, { useState } from 'react';

import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import Alert from '@mui/material/Alert';

import { toast } from 'react-toastify';
import { useQueryClient } from '@tanstack/react-query';
import { dropdownOption } from '../types';
import { fetchPath } from '../vars';
import { OptionSelect, SearchSelect } from './inputs/OptionSelect';
import AppDialog from './AppDialog';
import { useUserCategories } from '../hooks/useUserCategories';
import { submitManga } from '../utils';

interface AddMangaModalProps {
  open: boolean;
  onClose: () => void;
}

const AddMangaModal: React.FC<AddMangaModalProps> = ({ open, onClose }) => {
  const queryClient = useQueryClient();
  const { data: catOptions, isLoading: isLoadingCats } = useUserCategories();

  const [selectedCat, setSelectedCat] = useState<dropdownOption | null>(null);
  const [urls, setUrls] = useState(''); // controlled input
  const [errorMessages, setErrorMessages] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  React.useEffect(() => {
    if (catOptions && !selectedCat) {
      setSelectedCat(catOptions[0] || null);
    }
  }, [catOptions, selectedCat]);

  const handleAddManga = async () => {
    if (isLoading) return toast.error('Already adding!');
    const urlList = urls
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);
    if (!urlList.length) return toast.error('No Manga URLs provided');

    setIsLoading(true);
    setErrorMessages([]);
    const notif = toast.loading('Adding Manga...', { closeOnClick: true, draggable: true });

    try {
      // Call the simplified submitManga function
      const errors = await submitManga(urlList, selectedCat?.value || 'reading');

      queryClient.invalidateQueries({ queryKey: ['userManga'] });
      if (errors.length === 0) {
        toast.update(notif, {
          render: 'Manga Successfully Added!',
          type: 'success',
          isLoading: false,
          autoClose: 5000,
        });
        setUrls('');
      } else {
        toast.update(notif, {
          render: 'Some Manga Failed!',
          type: 'error',
          isLoading: false,
          autoClose: 5000,
        });
        setErrorMessages(errors.map((e) => `${e.url}: ${e.message}`));
      }

      onClose();
    } catch (err) {
      console.error(err);
      toast.update(notif, {
        render: 'An Unknown Error Occurred',
        type: 'error',
        isLoading: false,
        autoClose: 5000,
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title="Add manga"
      subtitle="Paste one or more chapter links, separated by commas."
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button onClick={handleAddManga} variant="contained" disabled={isLoading}>
            {isLoading ? 'Adding…' : 'Add manga'}
          </Button>
        </>
      }
    >
      <TextField
        id="chapURL"
        label="Chapter URL(s)"
        value={urls}
        onChange={(e) => setUrls(e.target.value)}
        placeholder="https://mangaURL1.com/manga/chapter, https://mangaURL2.com/manga/chapter"
        fullWidth
        multiline
        minRows={2}
        autoFocus
      />
      <OptionSelect
        id="cat-select"
        label="Category"
        value={selectedCat}
        onChange={setSelectedCat}
        options={catOptions}
        loading={isLoadingCats}
      />
      {errorMessages.length > 0 && (
        <Alert severity="error">
          {errorMessages.map((msg, i) => (
            <div key={i}>{msg}</div>
          ))}
        </Alert>
      )}
    </AppDialog>
  );
};

export default AddMangaModal;
