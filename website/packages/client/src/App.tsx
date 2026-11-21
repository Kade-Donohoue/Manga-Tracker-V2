import * as React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router';
import { ToastContainer } from 'react-toastify';
import { QueryClientProvider } from '@tanstack/react-query';

import DesignSystemProvider from './components/DesignSystemProvider';

import Home from './pages/Home';
import stats from './pages/command/stats';
import tracked from './pages/command/viewTracked';
import settings from './pages/settings';
import friends from './pages/command/friends/friendsContainer';

import CollectionsBookmarkIcon from '@mui/icons-material/CollectionsBookmark';
import AddCircleIcon from '@mui/icons-material/AddCircle';
import AnalyticsIcon from '@mui/icons-material/Analytics';
import BugReportIcon from '@mui/icons-material/BugReport';
import GroupIcon from '@mui/icons-material/Group';
import SettingsIcon from '@mui/icons-material/Settings';

import { queryClient } from './queryClient';
import { useTheme } from '@mui/material/styles';
import AppShell, { ShellRoute } from './components/layout/AppShell';
import AddContainer from './pages/command/addManga/AddContainer';
import ChangelogModal from './components/ChangelogModal';

import changelogs from './changelog.json';

import SignInPage from './pages/auth/SignInPage';
import SignUpPage from './pages/auth/SignUpPage';
import { useAuthStatus } from './hooks/useAuthStatus';
import admin from './pages/admin/admin';
import ForgotPasswordPage from './pages/auth/forgotPasswordPage';
import ResetPasswordPage from './pages/auth/ResetPasswordPage';
import { useAutoPush } from './hooks/useAutoPush';
import { useServiceWorkerUpdate } from './hooks/useServiceWorkerUpdate';
import TermsOfService from './pages/policies/tos';
import PrivacyPolicy from './pages/policies/privacy';
import CookiePolicy from './pages/policies/cookie';
import { JSX } from 'react';
import { LoadingScreen } from './components/LoadingScreen';

interface AppRoute extends ShellRoute {
  component: () => JSX.Element;
  role?: string;
}

const routes: AppRoute[] = [
  {
    path: '/tracked',
    name: 'Library',
    shortName: 'Library',
    icon: CollectionsBookmarkIcon,
    component: tracked,
    section: 'main',
  },
  {
    path: '/addManga',
    name: 'Add Manga',
    shortName: 'Add',
    icon: AddCircleIcon,
    component: AddContainer,
    section: 'main',
  },
  {
    path: '/stats',
    name: 'Statistics',
    shortName: 'Stats',
    icon: AnalyticsIcon,
    component: stats,
    section: 'main',
  },
  {
    path: '/friends',
    name: 'Friends',
    icon: GroupIcon,
    component: friends,
    section: 'main',
  },
  {
    path: '/settings',
    name: 'Settings',
    icon: SettingsIcon,
    component: settings,
    section: 'secondary',
  },
  {
    path: '/debug',
    name: 'Admin',
    icon: BugReportIcon,
    component: admin,
    role: 'admin',
    section: 'secondary',
  },
];

export function RootedApp() {
  const { isLoading, session, user } = useAuthStatus();

  useServiceWorkerUpdate();

  const visibleRoutes = routes.filter(
    (r) => !r.role || (!isLoading && r.role === user?.role) || session?.impersonatedBy
  );

  return (
    <AppShell routes={visibleRoutes} user={user}>
      <ChangelogModal changelogs={changelogs} />
      <Routes>
        {routes.map((r) => (
          <Route key={r.path} path={r.path} element={<r.component />} />
        ))}
      </Routes>
    </AppShell>
  );
}

function ThemedToastContainer() {
  const theme = useTheme();
  return (
    <ToastContainer
      position="top-right"
      autoClose={5000}
      hideProgressBar={false}
      newestOnTop={false}
      closeOnClick
      rtl={false}
      pauseOnFocusLoss={false}
      draggable
      pauseOnHover
      theme={theme.palette.mode}
    />
  );
}

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isLoggedIn, isLoading, session, user } = useAuthStatus();

  useAutoPush(true);

  if (isLoading) return <LoadingScreen />;

  if (!isLoggedIn) return <Navigate to="/home" replace />;

  return <>{children}</>;
};

const UnprotectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isLoggedIn } = useAuthStatus();

  if (isLoggedIn) return <Navigate to="/tracked" replace />;

  return <>{children}</>;
};

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <DesignSystemProvider>
        <Router>
          <Routes>
            <Route
              path="/"
              element={
                <UnprotectedRoute>
                  <Navigate to="/home" replace />
                </UnprotectedRoute>
              }
            />
            <Route
              path="/home"
              element={
                <UnprotectedRoute>
                  <Home />
                </UnprotectedRoute>
              }
            />
            <Route
              path="/sign-in/*"
              element={
                <UnprotectedRoute>
                  <SignInPage />
                </UnprotectedRoute>
              }
            />
            <Route
              path="/sign-up/*"
              element={
                <UnprotectedRoute>
                  <SignUpPage />
                </UnprotectedRoute>
              }
            />
            <Route
              path="/forgot-password/*"
              element={
                <UnprotectedRoute>
                  <ForgotPasswordPage />
                </UnprotectedRoute>
              }
            />
            <Route
              path="/reset-password/*"
              element={
                // <UnprotectedRoute>
                <ResetPasswordPage />
                // {/* </UnprotectedRoute> */}
              }
            />
            <Route
              path="/tos"
              element={
                // <UnprotectedRoute>
                <TermsOfService />
                // </UnprotectedRoute>
              }
            />
            <Route
              path="/privacy-policy"
              element={
                // <UnprotectedRoute>
                <PrivacyPolicy />
                // </UnprotectedRoute>
              }
            />
            <Route
              path="/cookies-policy"
              element={
                // <UnprotectedRoute>
                <CookiePolicy />
                // </UnprotectedRoute>
              }
            />

            <Route
              path="/*"
              element={
                <ProtectedRoute>
                  <RootedApp />
                </ProtectedRoute>
              }
            />
          </Routes>
        </Router>
        <ThemedToastContainer />
      </DesignSystemProvider>
    </QueryClientProvider>
  );
}
