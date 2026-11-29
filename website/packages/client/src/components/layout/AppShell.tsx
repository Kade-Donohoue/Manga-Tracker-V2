import React from 'react';
import { Link as RouterLink, useLocation } from 'react-router';
import { alpha, useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import Box from '@mui/material/Box';
import Drawer from '@mui/material/Drawer';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Tooltip from '@mui/material/Tooltip';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import Avatar from '@mui/material/Avatar';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Divider from '@mui/material/Divider';
import Paper from '@mui/material/Paper';
import BottomNavigation from '@mui/material/BottomNavigation';
import BottomNavigationAction from '@mui/material/BottomNavigationAction';
import { SvgIconComponent } from '@mui/icons-material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import LogoutIcon from '@mui/icons-material/Logout';

import { authClient } from '../../hooks/useAuthStatus';
import { useUISetting } from '../../hooks/useUiSetting';
import {
  BOTTOM_NAV_HEIGHT,
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_WIDTH,
  TOPBAR_HEIGHT,
} from '../../theme';

export interface ShellRoute {
  path: string;
  name: string;
  /** Label for the mobile bottom bar, where space is tight. */
  shortName?: string;
  icon: SvgIconComponent;
  /** 'main' items sit at the top of the sidebar and in the mobile bottom bar;
   * 'secondary' items sit at the bottom of the sidebar and in the mobile user menu. */
  section: 'main' | 'secondary';
}

interface AppShellProps {
  routes: ShellRoute[];
  user: { id: string; name: string; email: string; image?: string | null } | null;
  children: React.ReactNode;
}

const avatarSrc = (user: AppShellProps['user']) =>
  user ? (user.image ?? `https://api.dicebear.com/7.x/thumbs/svg?seed=${user.id}`) : undefined;

const isActive = (pathname: string, path: string) =>
  pathname === path || pathname.startsWith(`${path}/`);

export default function AppShell({ routes, user, children }: AppShellProps) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const { pathname } = useLocation();
  const [expanded, setExpanded] = useUISetting('sidebarExpanded', true);

  const mainRoutes = routes.filter((r) => r.section === 'main');
  const secondaryRoutes = routes.filter((r) => r.section === 'secondary');
  const current = routes.find((r) => isActive(pathname, r.path));

  return (
    <Box
      sx={{
        display: 'flex',
        height: '100dvh',
        bgcolor: 'background.default',
        color: 'text.primary',
      }}
    >
      {!isMobile && (
        <Sidebar
          expanded={expanded}
          onToggle={() => setExpanded(!expanded)}
          mainRoutes={mainRoutes}
          secondaryRoutes={secondaryRoutes}
          pathname={pathname}
        />
      )}

      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <TopBar
          title={current?.name ?? ''}
          user={user}
          isMobile={isMobile}
          menuRoutes={isMobile ? secondaryRoutes : []}
        />
        <Box
          component="main"
          sx={{
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            pb: isMobile ? `${BOTTOM_NAV_HEIGHT}px` : 0,
          }}
        >
          {children}
        </Box>
      </Box>

      {isMobile && <MobileNav routes={mainRoutes} pathname={pathname} />}
    </Box>
  );
}

function Brand({ showName }: { showName: boolean }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
      <Box
        component="img"
        src="/icon-192.png"
        alt=""
        sx={{ width: 32, height: 32, borderRadius: 1, flexShrink: 0 }}
      />
      {showName && (
        <Typography variant="subtitle1" noWrap sx={{ fontWeight: 700 }}>
          Manga Tracker
        </Typography>
      )}
    </Box>
  );
}

function Sidebar({
  expanded,
  onToggle,
  mainRoutes,
  secondaryRoutes,
  pathname,
}: {
  expanded: boolean;
  onToggle: () => void;
  mainRoutes: ShellRoute[];
  secondaryRoutes: ShellRoute[];
  pathname: string;
}) {
  const theme = useTheme();
  const width = expanded ? SIDEBAR_WIDTH : SIDEBAR_COLLAPSED_WIDTH;
  const transition = theme.transitions.create('width', {
    duration: theme.transitions.duration.shorter,
  });

  return (
    <Drawer
      variant="permanent"
      sx={{ width, flexShrink: 0, transition }}
      slotProps={{
        paper: {
          sx: {
            width,
            transition,
            overflowX: 'hidden',
            bgcolor: 'background.paper',
            borderRight: `1px solid ${theme.palette.divider}`,
          },
        },
      }}
    >
      <Box
        sx={{
          height: TOPBAR_HEIGHT,
          display: 'flex',
          alignItems: 'center',
          justifyContent: expanded ? 'space-between' : 'center',
          px: expanded ? 2 : 0,
          flexShrink: 0,
        }}
      >
        {expanded && <Brand showName />}
        <Tooltip title={expanded ? 'Collapse sidebar' : 'Expand sidebar'} placement="right">
          <IconButton onClick={onToggle} size="small" aria-label="Toggle sidebar">
            {expanded ? <ChevronLeftIcon /> : <ChevronRightIcon />}
          </IconButton>
        </Tooltip>
      </Box>

      <NavList routes={mainRoutes} pathname={pathname} expanded={expanded} />
      <Box sx={{ flex: 1 }} />
      <Divider sx={{ mx: 1.5 }} />
      <NavList routes={secondaryRoutes} pathname={pathname} expanded={expanded} />
    </Drawer>
  );
}

function NavList({
  routes,
  pathname,
  expanded,
}: {
  routes: ShellRoute[];
  pathname: string;
  expanded: boolean;
}) {
  const theme = useTheme();

  return (
    <List sx={{ px: 1.5, py: 1, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      {routes.map((r) => {
        const selected = isActive(pathname, r.path);
        const item = (
          <ListItemButton
            key={r.path}
            component={RouterLink}
            to={r.path}
            selected={selected}
            sx={{
              borderRadius: 1,
              minHeight: 44,
              px: expanded ? 1.5 : 0,
              justifyContent: expanded ? 'flex-start' : 'center',
              color: 'text.secondary',
              '&.Mui-selected': {
                color: 'primary.main',
                bgcolor: alpha(theme.palette.primary.main, 0.14),
                '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.2) },
              },
            }}
          >
            <ListItemIcon
              sx={{
                minWidth: 0,
                mr: expanded ? 1.5 : 0,
                color: 'inherit',
                justifyContent: 'center',
              }}
            >
              <r.icon fontSize="small" />
            </ListItemIcon>
            {expanded && (
              <ListItemText
                primary={r.name}
                slotProps={{
                  primary: {
                    noWrap: true,
                    sx: {
                      fontWeight: selected ? 600 : 500,
                      color: selected ? 'text.primary' : 'inherit',
                    },
                  },
                }}
              />
            )}
          </ListItemButton>
        );

        return expanded ? (
          item
        ) : (
          <Tooltip key={r.path} title={r.name} placement="right">
            {item}
          </Tooltip>
        );
      })}
    </List>
  );
}

function TopBar({
  title,
  user,
  isMobile,
  menuRoutes,
}: {
  title: string;
  user: AppShellProps['user'];
  isMobile: boolean;
  menuRoutes: ShellRoute[];
}) {
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const close = () => setAnchor(null);

  const signOut = async () => {
    close();
    await authClient.signOut();
    window.location.replace('/home');
  };

  return (
    <Box
      component="header"
      sx={{
        height: TOPBAR_HEIGHT,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        px: { xs: 2, sm: 3 },
        borderBottom: 1,
        borderColor: 'divider',
        bgcolor: 'background.default',
      }}
    >
      {isMobile && <Brand showName={false} />}
      <Typography variant="h6" component="h1" noWrap sx={{ flex: 1, fontSize: '1.1rem' }}>
        {title}
      </Typography>

      <Tooltip title="Account">
        <IconButton onClick={(e) => setAnchor(e.currentTarget)} size="small" aria-label="Account">
          <Avatar src={avatarSrc(user)} sx={{ width: 34, height: 34 }} />
        </IconButton>
      </Tooltip>

      <Menu
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { minWidth: 220, mt: 1 } } }}
      >
        {user && (
          <Box sx={{ px: 2, py: 1 }}>
            <Typography variant="subtitle2" noWrap>
              {user.name}
            </Typography>
            <Typography variant="body2" color="text.secondary" noWrap>
              {user.email}
            </Typography>
          </Box>
        )}
        {user && <Divider sx={{ my: 0.5 }} />}
        {menuRoutes.map((r) => (
          <MenuItem key={r.path} component={RouterLink} to={r.path} onClick={close}>
            <ListItemIcon>
              <r.icon fontSize="small" />
            </ListItemIcon>
            {r.name}
          </MenuItem>
        ))}
        <MenuItem onClick={signOut} sx={{ color: 'error.main' }}>
          <ListItemIcon sx={{ color: 'inherit' }}>
            <LogoutIcon fontSize="small" />
          </ListItemIcon>
          Sign out
        </MenuItem>
      </Menu>
    </Box>
  );
}

function MobileNav({ routes, pathname }: { routes: ShellRoute[]; pathname: string }) {
  const value = routes.find((r) => isActive(pathname, r.path))?.path ?? false;

  return (
    <Paper
      square
      sx={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: (t) => t.zIndex.appBar,
        borderTop: 1,
        borderColor: 'divider',
        pb: 'env(safe-area-inset-bottom)',
      }}
    >
      <BottomNavigation
        value={value}
        showLabels
        sx={{ height: BOTTOM_NAV_HEIGHT, bgcolor: 'transparent' }}
      >
        {routes.map((r) => (
          <BottomNavigationAction
            key={r.path}
            value={r.path}
            label={r.shortName ?? r.name}
            icon={<r.icon />}
            component={RouterLink}
            to={r.path}
          />
        ))}
      </BottomNavigation>
    </Paper>
  );
}
