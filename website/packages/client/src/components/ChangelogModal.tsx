import * as React from 'react';
import { Box, Typography, List, ListItem, ListItemText, Button } from '@mui/material';
import AppDialog from './AppDialog';

interface ChangelogModalProps {
  changelogs: {
    version: string;
    date: string;
    features: string[];
    fixes: string[];
    improvements: string[];
  }[];
}

export default function ChangelogModal({ changelogs }: ChangelogModalProps) {
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    const seenVersion = localStorage.getItem('lastSeenVersion');
    if (seenVersion !== changelogs[0].version) {
      setOpen(true);
    }
  }, [changelogs[0].version]);

  const handleClose = () => {
    localStorage.setItem('lastSeenVersion', changelogs[0].version);
    setOpen(false);
  };

  const latest = changelogs[0];
  const sections: { label: string; items: string[] }[] = [
    { label: 'Features', items: latest.features },
    { label: 'Improvements', items: latest.improvements },
    { label: 'Fixes', items: latest.fixes },
  ];

  return (
    <AppDialog
      open={open}
      onClose={handleClose}
      title={`What's new in ${latest.version}`}
      subtitle={latest.date}
      dividers
      actions={
        <>
          <Button
            href={import.meta.env.VITE_DISCORD_INVITE}
            target="_blank"
            rel="noopener noreferrer"
            sx={{ mr: 'auto' }}
          >
            Join Discord for support
          </Button>
          <Button variant="contained" onClick={handleClose}>
            Got it
          </Button>
        </>
      }
    >
      {sections
        .filter((sec) => sec.items.length > 0)
        .map((sec) => (
          <Box key={sec.label}>
            <Typography variant="overline" color="text.secondary">
              {sec.label}
            </Typography>
            <List dense disablePadding>
              {sec.items.map((item, i) => (
                <ListItem key={i} disableGutters sx={{ alignItems: 'flex-start', py: 0.25 }}>
                  <Box
                    sx={{
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      bgcolor: 'primary.main',
                      mt: 1,
                      mr: 1.5,
                      flexShrink: 0,
                    }}
                  />
                  <ListItemText primary={item} />
                </ListItem>
              ))}
            </List>
          </Box>
        ))}
    </AppDialog>
  );
}
