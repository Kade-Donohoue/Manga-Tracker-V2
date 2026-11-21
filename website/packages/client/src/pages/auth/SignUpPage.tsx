import * as React from 'react';
import { Link as RouterLink, useNavigate } from 'react-router';
import { authClient } from '../../hooks/useAuthStatus';
import { Alert, Box, Button, TextField, Typography, Link as MuiLink } from '@mui/material';
import AuthLayout, { OrDivider, SocialButtons } from '../../components/layout/AuthLayout';
import { FormControlLabel, Checkbox } from '@mui/material';

export default function SignUpPage() {
  const navigate = useNavigate();
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [agreed, setAgreed] = React.useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!agreed) {
      setError('You must agree to the Privacy Policy and Terms to continue');
      return;
    }

    if (!name.trim()) {
      setError('Username is required');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setLoading(true);

    const result = await authClient.signUp.email({ name, email, password });

    if (result.error) {
      setError(result.error.message || 'Sign Up failed');
      setLoading(false);
      return;
    }

    navigate('/tracked');
    setLoading(false);
  };

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Track every manga you read, across every site, in one place."
      footer={
        <>
          Already have an account?{' '}
          <MuiLink component={RouterLink} to="/sign-in" underline="hover">
            Sign in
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
          label="Username"
          autoComplete="username"
          value={name}
          onChange={(e) => setName(e.target.value)}
          fullWidth
          required
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          fullWidth
          required
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          fullWidth
          required
        />
        <TextField
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          error={confirmPassword !== '' && confirmPassword !== password}
          helperText={
            confirmPassword !== '' && confirmPassword !== password ? 'Passwords do not match' : ' '
          }
          fullWidth
          required
        />
        <FormControlLabel
          sx={{ alignItems: 'flex-start', mt: -1 }}
          control={
            <Checkbox
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              sx={{ pt: 0.5 }}
            />
          }
          label={
            <Typography variant="body2" color="text.secondary">
              I agree to the{' '}
              <MuiLink href="/privacy-policy" target="_blank">
                Privacy Policy
              </MuiLink>
              ,{' '}
              <MuiLink href="/tos" target="_blank">
                Terms of Service
              </MuiLink>{' '}
              and{' '}
              <MuiLink href="/cookies-policy" target="_blank">
                Cookies Policy
              </MuiLink>
            </Typography>
          }
        />
        <Button type="submit" variant="contained" size="large" disabled={loading || !agreed}>
          {loading ? 'Creating account…' : 'Create account'}
        </Button>
      </Box>

      <OrDivider label="or sign up with" />
      <SocialButtons
        verb="Sign up with"
        onSelect={(provider) => authClient.signIn.social({ provider })}
      />
    </AuthLayout>
  );
}
