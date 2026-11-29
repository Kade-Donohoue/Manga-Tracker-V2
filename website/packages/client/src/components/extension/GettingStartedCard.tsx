import { Link as RouterLink } from 'react-router';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CloseIcon from '@mui/icons-material/Close';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import ExtensionInstallButton from './ExtensionInstallButton';
import { detectExtensionBrowser, useExtension } from '../../hooks/useExtension';
import { useUISetting } from '../../hooks/useUiSetting';

type Step = { key: string; title: string; body: string; done: boolean; action?: React.ReactNode };

/**
 * Onboarding checklist at the top of the library. Each step ticks itself off; the card goes
 * away when every step is done or it's dismissed.
 */
export default function GettingStartedCard({ mangaCount }: { mangaCount: number }) {
  const [dismissed, setDismissed] = useUISetting('gettingStartedDismissed', false);
  const ext = useExtension();
  const canInstall = detectExtensionBrowser() !== null;
  const notificationsOn =
    typeof Notification !== 'undefined' && Notification.permission === 'granted';

  if (dismissed || ext.status === 'detecting') return null;

  const steps: Step[] = [
    {
      key: 'manga',
      title: 'Add your first manga',
      body: 'Paste a link from any supported site.',
      done: mangaCount > 0,
      action: (
        <Button size="small" variant="outlined" component={RouterLink} to="/addManga">
          Add manga
        </Button>
      ),
    },
    {
      key: 'extension',
      title: 'Install the browser extension',
      body: canInstall
        ? 'It saves your chapter as you read, so you never update it by hand.'
        : 'On a desktop computer, the extension saves your chapter as you read.',
      done: ext.status === 'installed',
      action: canInstall ? <ExtensionInstallButton size="small" /> : undefined,
    },
    {
      key: 'notifications',
      title: 'Get notified about new chapters',
      body: 'Turn on notifications for this device.',
      done: notificationsOn,
      action: (
        <Button size="small" variant="outlined" component={RouterLink} to="/settings#notifications">
          Notification settings
        </Button>
      ),
    },
  ];

  if (steps.every((s) => s.done)) return null;
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <Card sx={{ p: { xs: 2, sm: 2.5 }, position: 'relative' }}>
      <Tooltip title="Dismiss">
        <IconButton
          size="small"
          onClick={() => setDismissed(true)}
          sx={{ position: 'absolute', top: 8, right: 8 }}
          aria-label="Dismiss getting started"
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Typography variant="h6" component="h2" sx={{ pr: 4 }}>
        Getting started
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {doneCount} of {steps.length} done
      </Typography>

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        {steps.map((s) => (
          <Box
            key={s.key}
            sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}
          >
            {s.done ? (
              <CheckCircleIcon color="success" />
            ) : (
              <RadioButtonUncheckedIcon sx={{ color: 'text.disabled' }} />
            )}
            <Box sx={{ flex: '1 1 220px', minWidth: 0 }}>
              <Typography
                variant="body1"
                sx={{
                  fontWeight: 500,
                  textDecoration: s.done ? 'line-through' : 'none',
                  color: s.done ? 'text.secondary' : 'text.primary',
                }}
              >
                {s.title}
              </Typography>
              {!s.done && (
                <Typography variant="body2" color="text.secondary">
                  {s.body}
                </Typography>
              )}
            </Box>
            {!s.done && s.action}
          </Box>
        ))}
      </Box>
    </Card>
  );
}
