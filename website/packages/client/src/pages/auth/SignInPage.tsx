import * as React from 'react';
import { Link as RouterLink, useNavigate } from 'react-router';
import { authClient } from '../../hooks/useAuthStatus';
import { Alert, Box, Button, TextField, Typography, Link as MuiLink } from '@mui/material';
import AuthLayout, { OrDivider, SocialButtons } from '../../components/layout/AuthLayout';
import { Dialog, DialogTitle, DialogContent, DialogActions } from '@mui/material';

export default function SignInPage() {
  const navigate = useNavigate();
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [showVerificationDialog, setShowVerificationDialog] = React.useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const result = await authClient.signIn.email({ email, password, callbackURL: '/tracked' });

    if (result.error) {
      if (result.error.code === 'EMAIL_NOT_VERIFIED') {
        setShowVerificationDialog(true);
        setLoading(false);
        return;
      }

      setError(result.error.message || 'Sign in failed');
      setLoading(false);
      return;
    }

    navigate('/tracked');
    setLoading(false);
  };

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to pick up where you left off."
      footer={
        <>
          Don't have an account?{' '}
          <MuiLink component={RouterLink} to="/sign-up" underline="hover">
            Sign up
          </MuiLink>
        </>
      }
    >
      <Box
        component="form"
        onSubmit={handleSubmit}
        sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}
      >
        {error && <Alert severity="error">{error}</Alert>}
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          fullWidth
          required
        />
        <Box>
          <TextField
            label="Password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            fullWidth
            required
          />
          <Box sx={{ textAlign: 'right', mt: 0.75 }}>
            <MuiLink component={RouterLink} to="/forgot-password" variant="body2" underline="hover">
              Forgot password?
            </MuiLink>
          </Box>
        </Box>
        <Button type="submit" variant="contained" size="large" disabled={loading}>
          {loading ? 'Signing in…' : 'Sign in'}
        </Button>
      </Box>

      <OrDivider />
      <SocialButtons onSelect={(provider) => authClient.signIn.social({ provider })} />

      <Dialog open={showVerificationDialog} onClose={() => setShowVerificationDialog(false)}>
        <DialogTitle>Verify your email</DialogTitle>
        <DialogContent>
          <Typography>A verification email has been sent to:</Typography>
          <Typography sx={{ mt: 1, fontWeight: 600 }}>{email}</Typography>
          <Typography sx={{ mt: 2, color: 'text.secondary' }}>
            Please check your inbox and click the verification link before signing in.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button variant="contained" onClick={() => setShowVerificationDialog(false)}>
            OK
          </Button>
        </DialogActions>
      </Dialog>
    </AuthLayout>
  );
}
