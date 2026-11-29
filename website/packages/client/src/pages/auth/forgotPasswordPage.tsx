import * as React from 'react';
import { Alert, Box, Button, TextField, Typography, Link as MuiLink } from '@mui/material';
import AuthLayout from '../../components/layout/AuthLayout';
import { authClient } from '../../hooks/useAuthStatus';
import { Link as RouterLink } from 'react-router';

export default function ForgotPasswordPage() {
  const [email, setEmail] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      await authClient.requestPasswordReset({
        email,
        redirectTo: `${import.meta.env.VITE_SERVER_URL}/reset-password`,
      });
      setSent(true);
    } catch (err: any) {
      console.error(err);
      setError('Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const backToSignIn = (
    <MuiLink component={RouterLink} to="/sign-in" underline="hover">
      Back to sign in
    </MuiLink>
  );

  if (sent) {
    return (
      <AuthLayout title="Check your email" footer={backToSignIn}>
        <Typography color="text.secondary" sx={{ textAlign: 'center' }}>
          If an account exists for{' '}
          <Box component="strong" sx={{ color: 'text.primary' }}>
            {email}
          </Box>
          , a reset link has been sent. Check your inbox and spam folder.
        </Typography>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Forgot password"
      subtitle="Enter your email and we'll send you a link to reset it."
      footer={backToSignIn}
    >
      <Box
        component="form"
        onSubmit={handleSubmit}
        sx={{ display: 'flex', gap: 2, flexDirection: 'column' }}
      >
        {error && <Alert severity="error">{error}</Alert>}
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          required
          fullWidth
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Button type="submit" variant="contained" size="large" disabled={loading}>
          {loading ? 'Sending…' : 'Send reset link'}
        </Button>
      </Box>
    </AuthLayout>
  );
}
