import React, { useState } from 'react';

import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

import { toast } from 'react-toastify';
import { useQueryClient } from '@tanstack/react-query';
import { dropdownOption } from '../types';
import { fetchPath } from '../vars';
import { OptionSelect, SearchSelect } from './inputs/OptionSelect';
import AppDialog from './AppDialog';
import { useUserCategories } from '../hooks/useUserCategories';
import { submitManga } from '../utils';

interface UserRequestModalProps {
  open: boolean;
  onClose: () => void;
  mangaIds: string[];
}

const UserRequestModal: React.FC<UserRequestModalProps> = ({ open, onClose, mangaIds }) => {
  const types = [
    { label: 'Alternative Stats', value: 'altStats' },
    { label: 'Update Cover Image', value: 'updateCoverImage' },
    { label: 'Full Update', value: 'fullUpdate' },
    { label: 'Link Sites', value: 'linkSites' },
  ];
  const [selectedType, setSelectedType] = useState<dropdownOption | null>(types[0]);
  const [isLoading, setIsLoading] = useState(false);
  const [chapterUrl, setChapterUrl] = useState('');
  const [reason, setReason] = useState('');
  const linking = selectedType?.value === 'linkSites';
  const urlInvalid = chapterUrl.trim() !== '' && !/^https?:\/\/\S+$/i.test(chapterUrl.trim());

  const handleRequestSubmission = async () => {
    if (isLoading) return toast.error('Already submitting!');
    if (!selectedType) return toast.error('No Request Type selected!');
    if (urlInvalid) return toast.error('Chapter URL must be a full http(s) link');
    if (linking && !chapterUrl.trim()) {
      return toast.error('Give a chapter link from the other site to link with');
    }

    setIsLoading(true);
    const notif = toast.loading('Submitting Request...', { closeOnClick: true, draggable: true });

    try {
      const response = await fetch(`${fetchPath}/api/data/add/request`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mangaIds,
          type: selectedType.value,
          chapterUrl: chapterUrl.trim() || undefined,
          notes: reason.trim() || undefined,
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      toast.success('Request submitted!');
      setChapterUrl('');
      setReason('');
    } catch (error) {
      toast.error('Failed to submit request!');
    } finally {
      setIsLoading(false);
      toast.dismiss(notif);
      onClose();
    }
  };

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title="Submit a request"
      subtitle={
        mangaIds.length > 1
          ? `For ${mangaIds.length} manga. An admin will review it.`
          : 'An admin will review it.'
      }
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button onClick={handleRequestSubmission} variant="contained" disabled={isLoading}>
            {isLoading ? 'Submitting…' : 'Submit request'}
          </Button>
        </>
      }
    >
      <OptionSelect
        id="type-select"
        label="Request type"
        value={selectedType}
        onChange={setSelectedType}
        options={types}
      />
      <TextField
        fullWidth
        label={linking ? 'Chapter link on the other site' : 'Chapter URL (optional)'}
        placeholder={
          linking
            ? 'https://… a chapter of this series on another site'
            : 'https://… a chapter of this manga'
        }
        value={chapterUrl}
        onChange={(e) => setChapterUrl(e.target.value)}
        error={urlInvalid}
        required={linking}
        helperText={
          urlInvalid
            ? 'Enter a full http(s) link'
            : linking
              ? 'The same series on the site to link it with'
              : 'e.g. its new link if the site changed it'
        }
      />
      <TextField
        fullWidth
        multiline
        minRows={2}
        label="Reason (optional)"
        value={reason}
        onChange={(e) => setReason(e.target.value.slice(0, 500))}
        helperText={`${reason.length}/500`}
      />
    </AppDialog>
  );
};

export default UserRequestModal;
