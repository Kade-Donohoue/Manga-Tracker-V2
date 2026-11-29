import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';

/** Full-page spinner shown while the session is being checked. */
export function LoadingScreen() {
  return (
    <Box
      role="status"
      aria-label="Loading"
      sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100dvh',
        bgcolor: 'background.default',
      }}
    >
      <CircularProgress />
    </Box>
  );
}
