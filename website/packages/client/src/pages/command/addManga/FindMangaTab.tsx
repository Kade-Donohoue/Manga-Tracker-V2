import React from 'react';
import { Box, Button, Typography } from '@mui/material';
import { supportedSites } from '../../../supportedSites';

export default function FindMangaTab() {
  const mangaSites = supportedSites;

  return (
    <Box sx={{ p: 2 }}>
      <Typography sx={{ variant: 'h6', mb: 2 }}>Find Manga</Typography>
      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
        {mangaSites.map((site) => (
          <Button
            key={site.name}
            variant="outlined"
            onClick={() => window.open(site.url, '_blank')}
          >
            {site.name}
          </Button>
        ))}
      </Box>
    </Box>
  );
}
