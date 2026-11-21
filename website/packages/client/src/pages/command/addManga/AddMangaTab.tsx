import React, { useState } from 'react';
import { toast } from 'react-toastify';
import { finishToast } from '../../../notify';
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
        finishToast(notif, 'success', 'Manga Successfully Added!');
        setUrls('');
      } else {
        finishToast(notif, 'error', 'Unable to Add 1 or More Manga!');

        setErrorMessages(errors.map((e) => `${e.url}: ${e.message}`));
      }
    } catch (err) {
      console.error(err);
      finishToast(notif, 'error', 'An Unknown Error has Occurred');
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
