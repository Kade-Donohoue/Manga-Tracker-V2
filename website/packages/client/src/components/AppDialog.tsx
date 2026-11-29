import React from 'react';
import Dialog, { DialogProps } from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import Box from '@mui/material/Box';
import CloseIcon from '@mui/icons-material/Close';
import { useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';

export interface AppDialogProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Replaces the standard title row (e.g. a full-bleed banner). `title` is still used for a11y. */
  header?: React.ReactNode;
  /** Buttons rendered in the footer, right-aligned. */
  actions?: React.ReactNode;
  children?: React.ReactNode;
  maxWidth?: DialogProps['maxWidth'];
  /** Go fullscreen below the `sm` breakpoint (default true). */
  fullScreenOnMobile?: boolean;
  /** Divider lines above/below scrolling content. */
  dividers?: boolean;
}

/**
 * Standard dialog shell: title + close button, scrolling content, footer actions.
 * Fullscreen on phones so long forms and chapter lists stay usable.
 */
export default function AppDialog({
  open,
  onClose,
  title,
  subtitle,
  header,
  actions,
  children,
  maxWidth = 'sm',
  fullScreenOnMobile = true,
  dividers = false,
}: AppDialogProps) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const titleId = React.useId();

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth={maxWidth}
      fullScreen={fullScreenOnMobile && isMobile}
      aria-labelledby={titleId}
    >
      {header ? (
        <Box id={titleId} sx={{ flexShrink: 0 }}>
          {header}
        </Box>
      ) : (
        <DialogTitle id={titleId} sx={{ pr: 7 }}>
          {title}
          {subtitle && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {subtitle}
            </Typography>
          )}
        </DialogTitle>
      )}
      <IconButton
        aria-label="Close"
        onClick={onClose}
        sx={{
          position: 'absolute',
          top: 12,
          right: 12,
          zIndex: 1,
          color: header ? 'common.white' : 'text.secondary',
          bgcolor: header ? 'rgba(0,0,0,0.35)' : undefined,
          '&:hover': { bgcolor: header ? 'rgba(0,0,0,0.55)' : undefined },
        }}
      >
        <CloseIcon />
      </IconButton>
      <DialogContent dividers={dividers}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: dividers ? 0 : 0.5 }}>
          {children}
        </Box>
      </DialogContent>
      {actions && <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>{actions}</DialogActions>}
    </Dialog>
  );
}
