import Button from '@mui/material/Button';

import Accordion from '@mui/material/Accordion';
import AccordionSummary from '@mui/material/AccordionSummary';
import AccordionDetails from '@mui/material/AccordionDetails';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import HistoryIcon from '@mui/icons-material/History';

import LogoutIcon from '@mui/icons-material/Logout';
import SaveIcon from '@mui/icons-material/Save';
import EditIcon from '@mui/icons-material/Edit';
import { CategoryManager } from '../components/CategoryManager';
import FormControlLabel from '@mui/material/FormControlLabel';
import { useUISetting } from '../hooks/useUiSetting';
import Switch from '@mui/material/Switch';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Divider from '@mui/material/Divider';
import React from 'react';
import ListItemText from '@mui/material/ListItemText';

import changeLog from '../changelog.json';
import Box from '@mui/material/Box';
import {
  authClient,
  useAuthStatus,
  authActions,
  UseAuthStatusInterface,
} from '../hooks/useAuthStatus';
import { Navigate, useNavigate } from 'react-router';
import { toast } from 'react-toastify';
import TextField from '@mui/material/TextField';
import Stack from '@mui/material/Stack';
import IconButton from '@mui/material/IconButton';
import Avatar from '@mui/material/Avatar';
import Chip from '@mui/material/Chip';
import NotificationsSettingsAccordion from '../components/settings/notification';
import SettingsSection, { SettingRow } from '../components/settings/SettingsSection';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import LightModeIcon from '@mui/icons-material/LightMode';
import DarkModeIcon from '@mui/icons-material/DarkMode';
import SettingsBrightnessIcon from '@mui/icons-material/SettingsBrightness';
import { useThemeMode } from '../components/DesignSystemProvider';
import { ThemePreference } from '../theme';

const uiSettingsConfig = [
  {
    key: 'progressBarEnabled',
    label: 'Reading Progress Bar',
    default: true,
    tooltip:
      'Displays a progress bar on tracked cards to show how much of each chapter you’ve read.',
  },
  {
    key: 'compactCardsEnabled',
    label: 'Compact Cards',
    default: false,
    tooltip:
      'Reduces the height of card images to show more cards at once. (Warning: cuts off images!)',
  },
  {
    key: 'bannerDetailLayout',
    label: 'Banner Detail View',
    default: false,
    tooltip:
      'Opens manga in a layout with a blurred cover banner and separate Overview and Chapters tabs.',
  },
  {
    key: 'inlineFiltersEnabled',
    label: 'Show Filters Inline',
    default: false,
    tooltip:
      'Places the Category filter dropdown next to the search bar instead of inside the filter menu',
  },
];

export default function settings() {
  const authStatus = useAuthStatus();

  return (
    <Box
      sx={{
        p: { xs: 2, sm: 4 },
        width: '100%',
        maxWidth: 880,
        display: 'flex',
        flexDirection: 'column',
        gap: 3,
      }}
    >
      <SettingsSection title="Appearance" description="How Manga Tracker looks on this device.">
        <ThemePicker />
      </SettingsSection>

      <SettingsSection title="Library" description="Options for the library and detail view." flush>
        {uiSettingsConfig.map((setting) => (
          <UISettingRow key={setting.key} setting={setting} />
        ))}
      </SettingsSection>

      <SettingsSection title="Notifications" flush>
        <NotificationsSettingsAccordion />
      </SettingsSection>

      <SettingsSection
        title="Categories"
        description="Create, reorder and color the categories you sort manga into."
      >
        <CategoryManager />
      </SettingsSection>

      <SettingsSection title="Account">
        {authStatus.isLoading ? (
          <Typography color="text.secondary">Loading session…</Typography>
        ) : !authStatus.isLoggedIn ? (
          <Typography color="text.secondary">No user logged in</Typography>
        ) : (
          <UserAccountSection authStatus={authStatus} />
        )}
      </SettingsSection>

      <SettingsSection
        title="Community"
        description="Need help, have suggestions, or just want to chat? Join the Discord server."
      >
        <Button
          variant="contained"
          sx={{
            bgcolor: '#5865F2', // Discord brand color
            '&:hover': { bgcolor: '#4752C4' },
          }}
          href={import.meta.env.VITE_DISCORD_INVITE}
          target="_blank"
          rel="noopener noreferrer"
        >
          Join Discord
        </Button>
      </SettingsSection>

      <SettingsSection title="Changelog" description="What's changed in each version." flush>
        <ChangelogList />
      </SettingsSection>
    </Box>
  );
}

function UISettingRow({ setting }: { setting: (typeof uiSettingsConfig)[number] }) {
  const [value, setValue] = useUISetting(setting.key, setting.default);
  return (
    <SettingRow
      label={setting.label}
      description={setting.tooltip}
      control={<Switch checked={!!value} onChange={(e) => setValue(e.target.checked)} />}
    />
  );
}

function ChangelogList() {
  const [showAll, setShowAll] = React.useState(false);
  const logs = [...changeLog].sort((a, b) => (a.version < b.version ? 1 : -1));
  const visible = showAll ? logs : logs.slice(0, 5);

  return (
    <Box>
      {visible.map((log, i) => (
        <Accordion
          key={log.version}
          defaultExpanded={i === 0}
          disableGutters
          square
          sx={{ border: 0, borderTop: 1, borderColor: 'divider', bgcolor: 'transparent', m: 0 }}
        >
          <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ px: { xs: 2, sm: 3 } }}>
            <Typography sx={{ fontWeight: 600 }}>{log.version}</Typography>
            <Typography color="text.secondary" sx={{ ml: 1.5 }}>
              {log.date}
            </Typography>
          </AccordionSummary>
          <AccordionDetails sx={{ px: { xs: 2, sm: 3 }, pt: 0 }}>
            {(
              [
                ['Features', log.features],
                ['Improvements', log.improvements],
                ['Fixes', log.fixes],
              ] as const
            )
              .filter(([, items]) => items?.length > 0)
              .map(([label, items]) => (
                <Box key={label} sx={{ mb: 1.5 }}>
                  <Typography variant="overline" color="text.secondary">
                    {label}
                  </Typography>
                  <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                    {items.map((item, j) => (
                      <Typography component="li" variant="body2" key={j} sx={{ mb: 0.5 }}>
                        {item}
                      </Typography>
                    ))}
                  </Box>
                </Box>
              ))}
          </AccordionDetails>
        </Accordion>
      ))}
      {logs.length > 5 && (
        <Box sx={{ borderTop: 1, borderColor: 'divider', px: { xs: 1, sm: 2 }, py: 1 }}>
          <Button size="small" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer' : `Show all ${logs.length} versions`}
          </Button>
        </Box>
      )}
    </Box>
  );
}

function UserAccountSection({ authStatus }: { authStatus: UseAuthStatusInterface }) {
  const { isLoading, isLoggedIn, user, session, refresh } = authStatus;
  const [sessions, setSessions] = React.useState<any[]>([]);
  const [editingName, setEditingName] = React.useState(false);
  const [name, setName] = React.useState(user.name);
  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const hasPassword = user.emailVerified === true;

  React.useEffect(() => {
    authActions.listSessions().then((res) => {
      if (res.data) setSessions(res.data);
    });
  }, []);

  const saveName = async () => {
    await authActions.updateProfile({ name });
    toast.success('Username updated');
    setEditingName(false);
  };

  const uploadAvatar = async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);

    const res = await fetch('/api/user/avatar', {
      method: 'POST',
      body: formData,
      credentials: 'include',
    });

    if (!res.ok) {
      toast.error('Failed to upload avatar');
      return;
    }

    const { url } = (await res.json()) as { url: string };

    await authActions.updateProfile({ image: url });

    refresh();
    toast.success('Avatar updated');
  };

  return (
    <Stack spacing={3}>
      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        <Avatar
          src={user.image ?? `https://api.dicebear.com/7.x/thumbs/svg?seed=${user.id}`}
          sx={{ width: 64, height: 64, cursor: 'pointer' }}
          onClick={() => fileInputRef.current?.click()}
        />
        <input
          ref={fileInputRef}
          type="file"
          hidden
          accept="image/*"
          onChange={(e) => e.target.files && uploadAvatar(e.target.files[0])}
        />

        <Box>
          <Typography variant="h6">{user.name}</Typography>
          <Typography variant="body2" color="text.secondary">
            {user.email}
          </Typography>
        </Box>

        <Button
          variant="outlined"
          color="error"
          sx={{ ml: 'auto' }}
          onClick={() => {
            authClient.signOut();
            // refresh();
            window.location.replace('/home');
          }}
        >
          Sign Out
        </Button>
      </Box>

      <Divider />

      {/* Profile */}
      <Box>
        <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1.5 }}>
          Profile
        </Typography>

        <Stack spacing={2} sx={{ maxWidth: 420 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <TextField
              size="small"
              label="Username"
              value={name}
              disabled={!editingName}
              onChange={(e) => setName(e.target.value)}
              fullWidth
            />
            <IconButton onClick={editingName ? saveName : () => setEditingName(true)}>
              {editingName ? <SaveIcon /> : <EditIcon />}
            </IconButton>
          </Box>

          <TextField
            size="small"
            label="User ID"
            value={user.id}
            slotProps={{
              input: {
                readOnly: true,
              },
            }}
          />
          <TextField
            size="small"
            label="Email"
            value={user.email}
            slotProps={{
              input: {
                readOnly: true,
              },
            }}
          />

          <TextField
            size="small"
            label="Account Created"
            value={user.createdAt.toDateString()}
            slotProps={{
              input: {
                readOnly: true,
              },
            }}
          />
        </Stack>
      </Box>

      <Divider />

      {/* Security */}
      <Box>
        <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1.5 }}>
          Security
        </Typography>

        <Stack spacing={2} sx={{ maxWidth: 420 }}>
          {!hasPassword ? (
            <Typography variant="body2" color="text.secondary">
              You signed in with SSO. You can set a password to log in directly without SSO.
            </Typography>
          ) : (
            // null}
            <Stack spacing={2} sx={{ maxWidth: 420 }}>
              <TextField
                size="small"
                label={hasPassword ? 'Current Password' : 'New Password'}
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />

              <TextField
                size="small"
                label="New Password"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
              <Button
                variant="contained"
                onClick={async () => {
                  try {
                    // if (!hasPassword) {
                    //   // Set password for first time
                    //   await authActions.setPassword(newPassword);
                    //   toast.success('Password set successfully!');
                    // } else {
                    // Normal password change
                    await authActions.changePassword(currentPassword, newPassword, false);
                    toast.success('Password updated!');
                    // }
                  } catch (err) {
                    toast.error('Failed to update password');
                  }
                }}
              >
                {hasPassword ? 'Update Password' : 'Set Password'}
              </Button>
            </Stack>
          )}
        </Stack>
      </Box>

      <Divider />

      {/* Sessions */}
      <Box>
        <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1.5 }}>
          Active sessions
        </Typography>

        <Stack spacing={1}>
          {sessions.map((s) => (
            <Box
              key={s.id}
              sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-word' }}>
                  {s.userAgent ?? 'Unknown device'}
                </Typography>
                {s.id === session.id ? (
                  <Chip label="Current" size="small" color="primary" sx={{ height: 20 }} />
                ) : (
                  <div />
                )}
              </Box>

              {s.id !== session.id && (
                <Button
                  size="small"
                  color="error"
                  onClick={() => {
                    authActions.revokeSession(s.token);
                    refresh();
                  }}
                >
                  Revoke
                </Button>
              )}
            </Box>
          ))}
        </Stack>
      </Box>
    </Stack>
  );
}

function ThemePicker() {
  const { preference, setPreference } = useThemeMode();
  const options: { value: ThemePreference; label: string; icon: React.ReactNode }[] = [
    { value: 'light', label: 'Light', icon: <LightModeIcon fontSize="small" /> },
    { value: 'dark', label: 'Dark', icon: <DarkModeIcon fontSize="small" /> },
    { value: 'system', label: 'System', icon: <SettingsBrightnessIcon fontSize="small" /> },
  ];

  return (
    <Stack spacing={1}>
      <Typography variant="body2" color="text.secondary">
        Theme
      </Typography>
      <ToggleButtonGroup
        exclusive
        value={preference}
        onChange={(_, v: ThemePreference | null) => v && setPreference(v)}
        size="small"
        aria-label="Theme"
      >
        {options.map((o) => (
          <ToggleButton key={o.value} value={o.value} sx={{ gap: 1, px: 2 }}>
            {o.icon}
            {o.label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </Stack>
  );
}
