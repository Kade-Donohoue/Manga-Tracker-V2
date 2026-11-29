import { alpha, createTheme, Theme } from '@mui/material/styles';

export type ThemeMode = 'light' | 'dark';
export type ThemePreference = ThemeMode | 'system';

const brand = {
  primary: '#6366f1', // indigo
  secondary: '#ec4899', // pink
};

const surfaces = {
  dark: {
    default: '#0f1115',
    paper: '#171a21',
    raised: '#1f232c',
    divider: 'rgba(255, 255, 255, 0.08)',
    textPrimary: '#f1f3f7',
    textSecondary: '#9aa1ae',
  },
  light: {
    default: '#f5f6fa',
    paper: '#ffffff',
    raised: '#eef0f5',
    divider: 'rgba(15, 17, 21, 0.10)',
    textPrimary: '#14161b',
    textSecondary: '#5b6270',
  },
} as const;

declare module '@mui/material/styles' {
  interface TypeBackground {
    /** One step above `paper`: inputs, nested panels, hover fills. */
    raised: string;
  }
}

export const SIDEBAR_WIDTH = 232;
export const SIDEBAR_COLLAPSED_WIDTH = 72;
export const TOPBAR_HEIGHT = 60;
export const BOTTOM_NAV_HEIGHT = 64;

export function createAppTheme(mode: ThemeMode): Theme {
  const s = surfaces[mode];

  return createTheme({
    palette: {
      mode,
      primary: { main: brand.primary },
      secondary: { main: brand.secondary },
      background: { default: s.default, paper: s.paper, raised: s.raised },
      divider: s.divider,
      text: { primary: s.textPrimary, secondary: s.textSecondary },
    },
    shape: { borderRadius: 4 },
    typography: {
      fontFamily: '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
      h1: { fontWeight: 700 },
      h2: { fontWeight: 700 },
      h3: { fontWeight: 700 },
      h4: { fontWeight: 700 },
      h5: { fontWeight: 600 },
      h6: { fontWeight: 600 },
      button: { fontWeight: 600, textTransform: 'none' },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          body: {
            scrollbarColor: `${alpha(s.textSecondary, 0.35)} transparent`,
          },
          '*::-webkit-scrollbar': { width: 8, height: 8 },
          '*::-webkit-scrollbar-thumb': {
            backgroundColor: alpha(s.textSecondary, 0.35),
            borderRadius: 8,
          },
          '*::-webkit-scrollbar-track': { backgroundColor: 'transparent' },
        },
      },
      MuiPaper: {
        // Dark mode otherwise tints elevated paper with a white gradient,
        // which makes dialogs and menus drift from the palette.
        styleOverrides: { root: { backgroundImage: 'none' } },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: { root: { borderRadius: 4 } },
      },
      MuiCard: {
        defaultProps: { elevation: 0 },
        styleOverrides: {
          root: { border: `1px solid ${s.divider}`, backgroundColor: s.paper },
        },
      },
      MuiAccordion: {
        defaultProps: { elevation: 0, disableGutters: true },
        styleOverrides: {
          root: {
            border: `1px solid ${s.divider}`,
            borderRadius: 4,
            '&::before': { display: 'none' },
            '&:not(:last-of-type)': { marginBottom: 12 },
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: { borderRadius: 6, border: `1px solid ${s.divider}` },
        },
      },
      MuiDialogTitle: {
        styleOverrides: { root: { fontWeight: 600, fontSize: '1.15rem' } },
      },
      MuiMenu: {
        styleOverrides: { paper: { border: `1px solid ${s.divider}` } },
      },
      MuiChip: {
        styleOverrides: { root: { borderRadius: 4 } },
      },
      MuiTooltip: {
        defaultProps: { arrow: true },
      },
      MuiDivider: {
        styleOverrides: { root: { borderColor: s.divider } },
      },
    },
  });
}
