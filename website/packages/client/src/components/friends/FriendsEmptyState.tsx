import React from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';

export default function FriendsEmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        gap: 1.5,
        py: 8,
        px: 3,
        maxWidth: 420,
        mx: 'auto',
        color: 'text.secondary',
        '& > svg': { fontSize: 52, opacity: 0.6 },
      }}
    >
      {icon}
      <Typography variant="h6" color="text.primary">
        {title}
      </Typography>
      <Typography variant="body2">{body}</Typography>
      {action && <Box sx={{ mt: 1 }}>{action}</Box>}
    </Box>
  );
}
