import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import RefreshIcon from '@mui/icons-material/Refresh';
import SettingsSection from '../settings/SettingsSection';
import ExtensionInstallButton from './ExtensionInstallButton';
import {
  extensionInstallUrl,
  pingExtension,
  useExtension,
  useExtensionLatest,
  useExtensionUpdate,
} from '../../hooks/useExtension';

/** Settings > Extension: whether it's connected, signed in and current, or how to get it. */
export default function ExtensionSettings() {
  const ext = useExtension();
  const update = useExtensionUpdate();
  const { data: latest } = useExtensionLatest();

  return (
    <SettingsSection
      title="Browser extension"
      description="Saves your chapter automatically as you read on supported sites."
    >
      {ext.status === 'detecting' && (
        <Typography color="text.secondary">Looking for the extension…</Typography>
      )}

      {ext.status === 'missing' && (
        <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
          <Chip label="Not detected in this browser" variant="outlined" />
          <ExtensionInstallButton />
          <Button size="small" startIcon={<RefreshIcon />} onClick={pingExtension}>
            Just installed it? Check again
          </Button>
        </Stack>
      )}

      {ext.status === 'installed' && (
        <Stack spacing={2}>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            <Chip color="success" label={`Connected · v${ext.version}`} />
            <Chip
              color={ext.signedIn ? 'success' : 'warning'}
              variant="outlined"
              label={ext.signedIn ? 'Signed in' : 'Not signed in'}
            />
          </Box>

          {!ext.signedIn && (
            <Alert
              severity="warning"
              action={
                <Button color="inherit" size="small" onClick={pingExtension}>
                  Check again
                </Button>
              }
            >
              Click the Tomari icon in your browser's toolbar and sign in, or it can't save your
              progress.
            </Alert>
          )}

          {update && (
            <Alert
              severity="info"
              action={
                ext.browser === 'firefox' && extensionInstallUrl('firefox', latest) ? (
                  <Button
                    color="inherit"
                    size="small"
                    href={extensionInstallUrl('firefox', latest)!}
                  >
                    Update
                  </Button>
                ) : undefined
              }
            >
              Version {update} is available.{' '}
              {ext.browser === 'chrome'
                ? 'Chrome installs it automatically; restart the browser to get it sooner.'
                : 'Firefox installs it automatically, or update now.'}
            </Alert>
          )}
        </Stack>
      )}
    </SettingsSection>
  );
}
