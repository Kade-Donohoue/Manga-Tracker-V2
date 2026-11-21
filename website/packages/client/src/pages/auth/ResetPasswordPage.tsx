import * as React from 'react';
import { Alert, Box, Button, TextField, Typography, Link as MuiLink } from '@mui/material';
import AuthLayout from '../../components/layout/AuthLayout';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router';
import { authClient } from '../../hooks/useAuthStatus';

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');

  const [password, setPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState(false);

  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!token) {
      setError('Invalid or missing token.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      await authClient.resetPassword({ token, newPassword: password });
      setSuccess(true);
    } catch (err: any) {
      console.error(err);
      setError('Failed to reset password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const backToSignIn = (
    <MuiLink component={RouterLink} to="/sign-in" underline="hover">
      Back to sign in
    </MuiLink>
  );

  if (success) {
    return (
      <AuthLayout title="Password updated">
        <Typography color="text.secondary" sx={{ textAlign: 'center', mb: 3 }}>
          You can now sign in with your new password.
        </Typography>
        <Button variant="contained" size="large" fullWidth onClick={() => navigate('/sign-in')}>
          Sign in
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Reset password" subtitle="Choose a new password." footer={backToSignIn}>
      <Box
        component="form"
        onSubmit={handleSubmit}
        sx={{ display: 'flex', gap: 2, flexDirection: 'column' }}
      >
        {error && <Alert severity="error">{error}</Alert>}
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          required
          fullWidth
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <TextField
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          required
          fullWidth
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
        />
        <Button type="submit" variant="contained" size="large" disabled={loading}>
          {loading ? 'Resetting…' : 'Reset password'}
        </Button>
      </Box>
    </AuthLayout>
  );
}
