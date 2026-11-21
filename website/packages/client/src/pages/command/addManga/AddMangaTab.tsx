import React, { useState } from 'react';
import { toast } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { Alert, Box, Button, TextField } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useUserCategories } from '../../../hooks/useUserCategories';
import { dropdownOption } from '../../../types';
import { OptionSelect } from '../../../components/inputs/OptionSelect';
import { submitManga } from '../../../utils'; // <-- use shared function

export default function AddMangaTab() {
  const queryClient = useQueryClient();
  const { data: catOptions } = useUserCategories();

  const [selectedCat, setSelectedCat] = useState<dropdownOption | null>(null);
  const [urls, setUrls] = useState('');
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

    const notif = toast.loading('Adding Manga!');

    try {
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
          render: 'Unable to Add 1 or More Manga!',
          type: 'error',
          isLoading: false,
          autoClose: 5000,
        });

        setErrorMessages(errors.map((e) => `${e.url}: ${e.message}`));
      }
    } catch (err) {
      console.error(err);
      toast.update(notif, {
        render: 'An Unknown Error has Occurred',
        type: 'error',
        isLoading: false,
        autoClose: 5000,
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Box
      sx={{ width: '100%', maxWidth: 720, p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}
    >
      <TextField
        id="chapURL"
        label="Manga URL(s)"
        value={urls}
        onChange={(e) => setUrls(e.target.value)}
        placeholder="https://mangaURL1.com/chapter, https://mangaURL2.com/chapter"
        helperText="Separate multiple links with commas."
        fullWidth
        multiline
        minRows={2}
      />

      <OptionSelect
        label="Category"
        value={selectedCat}
        onChange={setSelectedCat}
        options={catOptions}
      />

      {errorMessages.length > 0 && (
        <Alert severity="error">
          {errorMessages.map((msg, i) => (
            <div key={i}>{msg}</div>
          ))}
        </Alert>
      )}

      <Button
        variant="contained"
        size="large"
        onClick={handleAddManga}
        disabled={isLoading}
        sx={{ alignSelf: 'flex-start', px: 4 }}
      >
        {isLoading ? 'Adding…' : 'Add manga'}
      </Button>
    </Box>
  );
}
