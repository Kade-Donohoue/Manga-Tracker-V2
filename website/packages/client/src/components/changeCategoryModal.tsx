import React from 'react';
import { toast } from 'react-toastify';
import { fetchPath } from '../vars';
import { dropdownOption, mangaDetails } from '../types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useUserCategories } from '../hooks/useUserCategories';

import Button from '@mui/material/Button';
import AppDialog from './AppDialog';
import { OptionSelect, SearchSelect } from './inputs/OptionSelect';

interface ChangeCategoryModalProps {
  open: boolean;
  onClose: () => void;
  mangaIds: string[];
  onSuccess: () => void;
}

export default function ChangeCategoryModal({
  open,
  onClose,
  mangaIds,
  onSuccess,
}: ChangeCategoryModalProps) {
  const queryClient = useQueryClient();

  const { data: catOptions, isLoading, isError } = useUserCategories();

  const [newCat, setNewCat] = React.useState<dropdownOption | null>(
    catOptions ? catOptions[0] : null
  );

  const changeUserCatMutation = useMutation({
    mutationFn: async () => {
      if (!newCat) throw new Error('No Category Selected!');
      mangaIds.forEach(async (mangaId) => {
        if (!mangaId) throw new Error('No manga selected.');

        const response = await fetch(`${fetchPath}/api/data/update/changeMangaCat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            mangaId: mangaId,
            newCat: newCat.value,
          }),
        });

        if (!response.ok) {
          const data: { message?: string } = await response.json();
          throw new Error(data.message ?? 'Failed to update category.');
        }

        onSuccess();
        return newCat.value; // Return new category value for use in onSuccess
      });
    },
    onMutate: () => {
      const toastId = toast.loading('Changing Category!');
      return toastId;
    },
    onSuccess: (newCatValue, _variables, toastId) => {
      toast.update(toastId, {
        render: 'Category Successfully Changed!',
        type: 'success',
        isLoading: false,
        autoClose: 5000,
      });

      // Option 1: Optimistically update local UI (if using useState still)
      // Option 2: Invalidate the query to refetch
      queryClient.invalidateQueries({ queryKey: ['userManga'] });
    },
    onError: (error: Error, _variables, toastId) => {
      if (toastId)
        toast.update(toastId, {
          render: error.message,
          type: 'error',
          isLoading: false,
          autoClose: 5000,
        });
    },
  });

  if (!mangaIds || mangaIds.length === 0) return null;

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={
        mangaIds.length > 1 ? `Change category for ${mangaIds.length} manga` : 'Change category'
      }
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            onClick={() => {
              changeUserCatMutation.mutate();
              onClose();
            }}
            variant="contained"
          >
            Save
          </Button>
        </>
      }
    >
      <OptionSelect
        id="cat"
        label="Category"
        value={newCat}
        onChange={setNewCat}
        options={catOptions}
        loading={isLoading}
      />
    </AppDialog>
  );
}
