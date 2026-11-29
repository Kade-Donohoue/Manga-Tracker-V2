import React from 'react';
import { ThemeProvider, CssBaseline, useMediaQuery } from '@mui/material';
import { createAppTheme, ThemePreference } from '../theme';

const STORAGE_KEY = 'theme';

interface ThemeModeContextValue {
  preference: ThemePreference;
  setPreference: (pref: ThemePreference) => void;
}

const ThemeModeContext = React.createContext<ThemeModeContextValue>({
  preference: 'system',
  setPreference: () => {},
});

export const useThemeMode = () => React.useContext(ThemeModeContext);

function readPreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  } catch {
    // storage unavailable
  }
  return 'system';
}

export default function DesignSystemProvider({ children }: { children: React.ReactNode }) {
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)');
  const [preference, setPreferenceState] = React.useState<ThemePreference>(readPreference);

  const setPreference = React.useCallback((pref: ThemePreference) => {
    setPreferenceState(pref);
    try {
      localStorage.setItem(STORAGE_KEY, pref);
    } catch {
      // storage unavailable
    }
  }, []);

  const mode = preference === 'system' ? (prefersDark ? 'dark' : 'light') : preference;
  const theme = React.useMemo(() => createAppTheme(mode), [mode]);
  const ctx = React.useMemo(() => ({ preference, setPreference }), [preference, setPreference]);

  return (
    <ThemeModeContext.Provider value={ctx}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ThemeModeContext.Provider>
  );
}
