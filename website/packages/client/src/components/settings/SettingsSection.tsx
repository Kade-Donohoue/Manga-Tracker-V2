import React from 'react';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Typography from '@mui/material/Typography';

/** A titled settings card. */
export default function SettingsSection({
  id,
  title,
  description,
  children,
  flush = false,
}: {
  id?: string;
  title: string;
  description?: string;
  children: React.ReactNode;
  /** Remove body padding (for full-width lists of rows). */
  flush?: boolean;
}) {
  return (
    <Card component="section" id={id} sx={{ scrollMarginTop: 16 }}>
      <Box sx={{ px: { xs: 2, sm: 3 }, pt: 2.5, pb: flush ? 1 : 0 }}>
        <Typography variant="h6" component="h2" sx={{ lineHeight: 1.3 }}>
          {title}
        </Typography>
        {description && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
            {description}
          </Typography>
        )}
      </Box>
      <Box sx={flush ? undefined : { px: { xs: 2, sm: 3 }, py: 2.5 }}>{children}</Box>
    </Card>
  );
}

/** Label + description on the left, a control (switch/button) on the right. */
export function SettingRow({
  label,
  description,
  control,
}: {
  label: React.ReactNode;
  description?: React.ReactNode;
  control: React.ReactNode;
}) {
  return (
    <Box
      component="label"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        px: { xs: 2, sm: 3 },
        py: 1.5,
        cursor: 'pointer',
        '&:not(:last-of-type)': { borderBottom: 1, borderColor: 'divider' },
        '&:hover': { bgcolor: 'action.hover' },
      }}
    >
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body1" sx={{ fontWeight: 500 }}>
          {label}
        </Typography>
        {description && (
          <Typography variant="body2" color="text.secondary">
            {description}
          </Typography>
        )}
      </Box>
      <Box sx={{ flexShrink: 0 }}>{control}</Box>
    </Box>
  );
}
