import React, { useState } from 'react';

import Modal from '@mui/material/Modal';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import SvgIcon from '@mui/material/SvgIcon';

import Select, { StylesConfig } from 'react-select';
import CancelIcon from '@mui/icons-material/Cancel';

import { toast } from 'react-toastify';
import { useQueryClient } from '@tanstack/react-query';
import { dropdownOption } from '../types';
import { fetchPath } from '../vars';
import { modalStyle } from '../AppStyles';
import { customStyles } from '../styled/index';
import { useUserCategories } from '../hooks/useUserCategories';
import { submitManga } from '../utils';

interface UserRequestModalProps {
  open: boolean;
  onClose: () => void;
  mangaIds: string[];
}

const fieldSx = {
  '& .MuiInputBase-root': { color: 'white' },
  '& .MuiInputLabel-root': { color: '#bbb' },
  '& .MuiFormHelperText-root': { color: '#999' },
};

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
  const urlInvalid = chapterUrl.trim() !== '' && !/^https?:\/\/\S+$/i.test(chapterUrl.trim());

  const handleRequestSubmission = async () => {
    if (isLoading) return toast.error('Already submitting!');
    if (!selectedType) return toast.error('No Request Type selected!');
    if (urlInvalid) return toast.error('Chapter URL must be a full http(s) link');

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
    <Modal
      open={open}
      onClose={onClose}
      aria-labelledby="type-modal-title"
      aria-describedby="type -modal-description"
    >
      <Box sx={{ width: '80vw', ...modalStyle }}>
        <label htmlFor="type-select">Choose a Request Type:</label>
        <Select
          name="types"
          id="type-select"
          value={selectedType}
          onChange={setSelectedType}
          options={types}
          styles={customStyles as StylesConfig<dropdownOption, false>}
          isSearchable={false}
        />
        <TextField
          fullWidth
          size="small"
          label="Chapter URL (optional)"
          placeholder="https://… a chapter of this manga"
          value={chapterUrl}
          onChange={(e) => setChapterUrl(e.target.value)}
          error={urlInvalid}
          helperText={urlInvalid ? 'Enter a full http(s) link' : 'e.g. its new link if the site changed it'}
          sx={{ mt: 2, ...fieldSx }}
        />
        <TextField
          fullWidth
          multiline
          minRows={2}
          size="small"
          label="Reason (optional)"
          value={reason}
          onChange={(e) => setReason(e.target.value.slice(0, 500))}
          helperText={`${reason.length}/500`}
          sx={{ my: 2, ...fieldSx }}
        />
        <Button
          onClick={handleRequestSubmission}
          variant="contained"
          color="primary"
          fullWidth
          sx={{ mb: 2 }}
        >
          {isLoading ? 'Loading...' : 'Submit Request!'}
        </Button>
        <SvgIcon onClick={onClose} sx={{ position: 'absolute', top: 10, right: 10 }}>
          <CancelIcon sx={{ color: 'white' }} />
        </SvgIcon>
      </Box>
    </Modal>
  );
};

export default UserRequestModal;
