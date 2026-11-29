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
import { Navigate, useLocation, useNavigate } from 'react-router';
import { toast } from 'react-toastify';
import TextField from '@mui/material/TextField';
import Stack from '@mui/material/Stack';
import IconButton from '@mui/material/IconButton';
import Avatar from '@mui/material/Avatar';
import Chip from '@mui/material/Chip';
import NotificationsSettingsAccordion from '../components/settings/notification';
import Alert from '@mui/material/Alert';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { timeAgo } from '../utils';
import SettingsSection, { SettingRow } from '../components/settings/SettingsSection';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import LightModeIcon from '@mui/icons-material/LightMode';
import DarkModeIcon from '@mui/icons-material/DarkMode';
import SettingsBrightnessIcon from '@mui/icons-material/SettingsBrightness';
import { useThemeMode } from '../components/DesignSystemProvider';
import { ThemePreference } from '../theme';
import { useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import Tabs from '@mui/material/Tabs';
import Tab from '@mui/material/Tab';
import PaletteOutlinedIcon from '@mui/icons-material/PaletteOutlined';
import NotificationsOutlinedIcon from '@mui/icons-material/NotificationsOutlined';
import CategoryOutlinedIcon from '@mui/icons-material/CategoryOutlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import ExtensionOutlinedIcon from '@mui/icons-material/ExtensionOutlined';
import ExtensionSettings from '../components/extension/ExtensionSettings';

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

type SettingsTab =
  | 'appearance'
  | 'notifications'
  | 'categories'
  | 'extension'
  | 'account'
  | 'about';

const settingsTabs: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
  { id: 'appearance', label: 'Appearance', icon: <PaletteOutlinedIcon fontSize="small" /> },
  {
    id: 'notifications',
    label: 'Notifications',
    icon: <NotificationsOutlinedIcon fontSize="small" />,
  },
  { id: 'categories', label: 'Categories', icon: <CategoryOutlinedIcon fontSize="small" /> },
  { id: 'extension', label: 'Extension', icon: <ExtensionOutlinedIcon fontSize="small" /> },
  { id: 'account', label: 'Account', icon: <PersonOutlineIcon fontSize="small" /> },
  { id: 'about', label: 'About', icon: <InfoOutlinedIcon fontSize="small" /> },
];

export default function settings() {
  const authStatus = useAuthStatus();
  const location = useLocation();
  const navigate = useNavigate();
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up('md'));

  // The open section lives in the URL hash so it survives reloads and can be linked to.
  const hash = location.hash.replace('#', '') as SettingsTab;
  const tab: SettingsTab = settingsTabs.some((t) => t.id === hash) ? hash : 'appearance';
  const selectTab = (id: SettingsTab) => navigate({ hash: id }, { replace: true });

  const content: Record<SettingsTab, React.ReactNode> = {
    appearance: (
      <>
        <SettingsSection title="Theme" description="How Manga Tracker looks on this device.">
          <ThemePicker />
        </SettingsSection>
        <SettingsSection
          title="Library"
          description="Options for the library and detail view."
          flush
        >
          {uiSettingsConfig.map((setting) => (
            <UISettingRow key={setting.key} setting={setting} />
          ))}
        </SettingsSection>
      </>
    ),
    notifications: (
      <SettingsSection title="Notifications" flush>
        <NotificationsSettingsAccordion />
      </SettingsSection>
    ),
    categories: (
      <SettingsSection
        title="Categories"
        description="Create, reorder and color the categories you sort manga into."
      >
        <CategoryManager />
      </SettingsSection>
    ),
    extension: <ExtensionSettings />,
    account: authStatus.isLoading ? (
      <Typography color="text.secondary">Loading session…</Typography>
    ) : !authStatus.isLoggedIn ? (
      <Typography color="text.secondary">No user logged in</Typography>
    ) : (
      <UserAccountSection authStatus={authStatus} />
    ),
    about: (
      <>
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
      </>
    ),
  };

  return (
    <Box
      sx={{
        width: '100%',
        maxWidth: 1100,
        display: 'flex',
        flexDirection: isDesktop ? 'row' : 'column',
      }}
    >
      {isDesktop ? (
        <Box
          component="nav"
          aria-label="Settings sections"
          sx={{
            width: 220,
            flexShrink: 0,
            p: 3,
            pr: 0,
            position: 'sticky',
            top: 0,
            alignSelf: 'flex-start',
          }}
        >
          <List disablePadding sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            {settingsTabs.map((t) => (
              <ListItemButton
                key={t.id}
                selected={tab === t.id}
                onClick={() => selectTab(t.id)}
                sx={{
                  borderRadius: 1,
                  color: 'text.secondary',
                  '&.Mui-selected': { color: 'primary.main' },
                }}
              >
                <ListItemIcon sx={{ minWidth: 34, color: 'inherit' }}>{t.icon}</ListItemIcon>
                <ListItemText
                  primary={t.label}
                  slotProps={{
                    primary: {
                      sx: {
                        fontWeight: tab === t.id ? 600 : 500,
                        color: tab === t.id ? 'text.primary' : 'inherit',
                      },
                    },
                  }}
                />
              </ListItemButton>
            ))}
          </List>
        </Box>
      ) : (
        <Tabs
          value={tab}
          onChange={(_, v: SettingsTab) => selectTab(v)}
          variant="scrollable"
          allowScrollButtonsMobile
          aria-label="Settings sections"
          sx={{
            position: 'sticky',
            top: 0,
            zIndex: 1,
            bgcolor: 'background.default',
            borderBottom: 1,
            borderColor: 'divider',
            minHeight: 48,
          }}
        >
          {settingsTabs.map((t) => (
            <Tab
              key={t.id}
              value={t.id}
              label={t.label}
              sx={{ minHeight: 48, px: 1.5, minWidth: 0 }}
            />
          ))}
        </Tabs>
      )}

      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          p: { xs: 2, sm: 3 },
          display: 'flex',
          flexDirection: 'column',
          gap: 3,
          maxWidth: 820,
        }}
      >
        {content[tab]}
      </Box>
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

function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : null;
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /CrOS/.test(ua)
            ? 'ChromeOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? ua.split(/[\s(]/)[0];
}

const providerLabels: Record<string, string> = {
  credential: 'Email & password',
  google: 'Google',
  discord: 'Discord',
  twitter: 'X (Twitter)',
};

type AuthSession = {
  id: string;
  token: string;
  userAgent?: string | null;
  createdAt: string | Date;
  updatedAt?: string | Date;
};

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        py: 1.25,
        '&:not(:last-of-type)': { borderBottom: 1, borderColor: 'divider' },
      }}
    >
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ width: { xs: 96, sm: 120 }, flexShrink: 0 }}
      >
        {label}
      </Typography>
      <Box sx={{ flex: 1, minWidth: 0, typography: 'body2', overflowWrap: 'anywhere' }}>
        {children}
      </Box>
    </Box>
  );
}

function UserAccountSection({ authStatus }: { authStatus: UseAuthStatusInterface }) {
  const { user, session, refresh } = authStatus;
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const [name, setName] = React.useState(user.name);
  const [savingName, setSavingName] = React.useState(false);

  const [sessions, setSessions] = React.useState<AuthSession[]>([]);
  const [providers, setProviders] = React.useState<string[] | null>(null);

  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [revokeOthers, setRevokeOthers] = React.useState(false);
  const [passwordError, setPasswordError] = React.useState<string | null>(null);
  const [savingPassword, setSavingPassword] = React.useState(false);

  const loadSessions = React.useCallback(() => {
    authActions.listSessions().then((res) => {
      if (Array.isArray(res.data)) setSessions(res.data as AuthSession[]);
    });
  }, []);

  React.useEffect(() => {
    loadSessions();
    authClient.listAccounts().then((res) => {
      if (Array.isArray(res.data)) setProviders(res.data.map((a) => a.providerId));
    });
  }, [loadSessions]);

  React.useEffect(() => setName(user.name), [user.name]);

  const hasPassword = providers?.includes('credential') ?? false;
  const nameChanged = name.trim() !== '' && name.trim() !== user.name;

  const saveName = async () => {
    setSavingName(true);
    const res = await authActions.updateProfile({ name: name.trim() });
    setSavingName(false);
    if (res.error) return toast.error(res.error.message || 'Could not update username');
    toast.success('Username updated');
    refresh();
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

  const changePassword = async () => {
    setPasswordError(null);
    if (newPassword.length < 8)
      return setPasswordError('New password must be at least 8 characters.');
    if (newPassword !== confirmPassword) return setPasswordError("New passwords don't match.");

    setSavingPassword(true);
    const res = await authActions.changePassword(currentPassword, newPassword, revokeOthers);
    setSavingPassword(false);
    if (res.error) return setPasswordError(res.error.message || 'Could not change password.');

    toast.success('Password updated');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    if (revokeOthers) loadSessions();
  };

  const revokeSession = async (token: string) => {
    const res = await authActions.revokeSession(token);
    if (res.error) return toast.error('Could not sign out that session');
    loadSessions();
  };

  const revokeOtherSessions = async () => {
    const res = await authClient.revokeOtherSessions();
    if (res.error) return toast.error('Could not sign out other sessions');
    toast.success('Signed out of all other sessions');
    loadSessions();
  };

  const signOut = async () => {
    await authClient.signOut();
    window.location.replace('/home');
  };

  const memberSince = new Date(user.createdAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const otherSessions = sessions.filter((s) => s.id !== session.id);

  return (
    <>
      <SettingsSection title="Profile">
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2.5, mb: 3, flexWrap: 'wrap' }}>
          <Avatar
            src={user.image ?? `https://api.dicebear.com/7.x/thumbs/svg?seed=${user.id}`}
            alt={user.name}
            sx={{ width: 72, height: 72 }}
          />
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            <Button
              variant="outlined"
              size="small"
              onClick={() => fileInputRef.current?.click()}
              sx={{ alignSelf: 'flex-start' }}
            >
              Change avatar
            </Button>
            <Typography variant="caption" color="text.secondary">
              PNG, JPG or GIF.
            </Typography>
          </Box>
          <input
            ref={fileInputRef}
            type="file"
            hidden
            accept="image/*"
            onChange={(e) => e.target.files?.[0] && uploadAvatar(e.target.files[0])}
          />
        </Box>

        <Box
          component="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (nameChanged) saveName();
          }}
          sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', maxWidth: 480, mb: 2 }}
        >
          <TextField
            size="small"
            label="Username"
            value={name}
            onChange={(e) => setName(e.target.value)}
            fullWidth
          />
          <Button
            type="submit"
            variant="contained"
            disabled={!nameChanged || savingName}
            sx={{ height: 40 }}
          >
            {savingName ? 'Saving…' : 'Save'}
          </Button>
        </Box>

        <Box>
          <InfoRow label="Email">{user.email}</InfoRow>
          <InfoRow label="Member since">{memberSince}</InfoRow>
          <InfoRow label="User ID">
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
              <Box component="code" sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>
                {user.id}
              </Box>
              <Tooltip title="Copy user ID">
                <IconButton
                  size="small"
                  aria-label="Copy user ID"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(user.id)
                      .then(() => toast.success('User ID copied'))
                      .catch(() => toast.error('Could not copy'))
                  }
                >
                  <ContentCopyIcon sx={{ fontSize: 16 }} />
                </IconButton>
              </Tooltip>
            </Box>
          </InfoRow>
        </Box>
      </SettingsSection>

      <SettingsSection
        title="Password"
        description={
          providers === null
            ? undefined
            : hasPassword
              ? 'Change the password you use to sign in with your email.'
              : undefined
        }
      >
        {providers === null ? (
          <Typography variant="body2" color="text.secondary">
            Loading…
          </Typography>
        ) : hasPassword ? (
          <Box
            component="form"
            onSubmit={(e) => {
              e.preventDefault();
              changePassword();
            }}
            sx={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 480 }}
          >
            {passwordError && <Alert severity="error">{passwordError}</Alert>}
            <TextField
              size="small"
              label="Current password"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
            />
            <TextField
              size="small"
              label="New password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              helperText="At least 8 characters."
              required
            />
            <TextField
              size="small"
              label="Confirm new password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              error={confirmPassword !== '' && confirmPassword !== newPassword}
              required
            />
            <FormControlLabel
              control={
                <Switch
                  checked={revokeOthers}
                  onChange={(e) => setRevokeOthers(e.target.checked)}
                />
              }
              label={<Typography variant="body2">Sign out of other devices</Typography>}
            />
            <Button
              type="submit"
              variant="contained"
              disabled={savingPassword}
              sx={{ alignSelf: 'flex-start' }}
            >
              {savingPassword ? 'Updating…' : 'Update password'}
            </Button>
          </Box>
        ) : (
          <Typography variant="body2" color="text.secondary">
            You sign in with{' '}
            {providers.map((p) => providerLabels[p] ?? p).join(', ') || 'a social account'}, so
            there's no password to change.
          </Typography>
        )}
        {providers && providers.length > 0 && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mt: 2.5 }}>
            <Typography variant="body2" color="text.secondary">
              Sign-in methods:
            </Typography>
            {providers.map((p) => (
              <Chip key={p} size="small" variant="outlined" label={providerLabels[p] ?? p} />
            ))}
          </Box>
        )}
      </SettingsSection>

      <SettingsSection
        title="Sessions"
        description="Devices currently signed in to your account."
        flush
      >
        {sessions.map((s) => {
          const isCurrent = s.id === session.id;
          return (
            <Box
              key={s.id}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 2,
                px: { xs: 2, sm: 3 },
                py: 1.5,
                borderTop: 1,
                borderColor: 'divider',
              }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Typography
                    variant="body2"
                    sx={{ fontWeight: 500 }}
                    title={s.userAgent ?? undefined}
                  >
                    {describeUserAgent(s.userAgent)}
                  </Typography>
                  {isCurrent && (
                    <Chip label="This device" size="small" color="primary" sx={{ height: 20 }} />
                  )}
                </Box>
                <Typography variant="caption" color="text.secondary">
                  Signed in {timeAgo(new Date(s.createdAt))}
                </Typography>
              </Box>
              {!isCurrent && (
                <Button size="small" color="error" onClick={() => revokeSession(s.token)}>
                  Revoke
                </Button>
              )}
            </Box>
          );
        })}
        {otherSessions.length > 0 && (
          <Box sx={{ px: { xs: 2, sm: 3 }, py: 1.5, borderTop: 1, borderColor: 'divider' }}>
            <Button size="small" color="error" variant="outlined" onClick={revokeOtherSessions}>
              Sign out other devices
            </Button>
          </Box>
        )}
      </SettingsSection>

      <SettingsSection title="Sign out" description="Sign out of Manga Tracker on this device.">
        <Button variant="outlined" color="error" startIcon={<LogoutIcon />} onClick={signOut}>
          Sign out
        </Button>
      </SettingsSection>
    </>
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
