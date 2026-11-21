import { Id, toast, TypeOptions } from 'react-toastify';

/**
 * Resolve a `toast.loading(...)` toast with a final message.
 * Replaces the repeated `toast.update(id, { render, type, isLoading: false, autoClose, ... })`.
 */
export function finishToast(id: Id, type: TypeOptions, message: unknown) {
  toast.update(id, {
    render: typeof message === 'string' ? message : String(message ?? ''),
    type,
    isLoading: false,
    autoClose: 5000,
    closeOnClick: true,
    draggable: true,
  });
}
