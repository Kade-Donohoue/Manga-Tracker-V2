import React from 'react';
import { Link as RouterLink } from 'react-router';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Typography from '@mui/material/Typography';

/** Logo + name, links home. Used on public pages. */
export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <Box
      component={RouterLink}
      to="/home"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 1.25,
        color: 'text.primary',
        textDecoration: 'none',
      }}
    >
      <Box
        component="img"
        src="/icon-192.png"
        alt=""
        sx={{ width: size, height: size, borderRadius: 1 }}
      />
      <Typography variant="h6" component="span" noWrap sx={{ fontWeight: 700 }}>
        Manga Tracker
      </Typography>
    </Box>
  );
}

interface AuthLayoutProps {
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  /** Small links under the card (e.g. "Already have an account?"). */
  footer?: React.ReactNode;
  maxWidth?: number;
}

/** Centered card layout shared by sign-in, sign-up and password pages. */
export default function AuthLayout({
  title,
  subtitle,
  children,
  footer,
  maxWidth = 420,
}: AuthLayoutProps) {
  return (
    <Box
      sx={{
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 3,
        px: 2,
        py: 6,
        bgcolor: 'background.default',
        color: 'text.primary',
      }}
    >
      <BrandMark />
      <Card sx={{ width: '100%', maxWidth, p: { xs: 3, sm: 4 } }}>
        <Typography variant="h5" component="h1" sx={{ textAlign: 'center' }}>
          {title}
        </Typography>
        {subtitle && (
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', mt: 0.75 }}>
            {subtitle}
          </Typography>
        )}
        <Box sx={{ mt: 3 }}>{children}</Box>
      </Card>
      {footer && (
        <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center' }}>
          {footer}
        </Typography>
      )}
    </Box>
  );
}

/** "or" divider between the email form and social buttons. */
export function OrDivider({ label = 'or' }: { label?: string }) {
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        my: 2.5,
        color: 'text.secondary',
        '&::before, &::after': { content: '""', flex: 1, borderTop: 1, borderColor: 'divider' },
      }}
    >
      <Typography variant="caption">{label}</Typography>
    </Box>
  );
}

const providers = [
  { id: 'google', label: 'Google' },
  { id: 'discord', label: 'Discord' },
  { id: 'twitter', label: 'X (Twitter)' },
] as const;

export type SocialProvider = (typeof providers)[number]['id'];

/** Social sign-in buttons. */
export function SocialButtons({
  onSelect,
  verb = 'Continue with',
}: {
  onSelect: (provider: SocialProvider) => void;
  verb?: string;
}) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      {providers.map((p) => (
        <Button
          key={p.id}
          variant="outlined"
          color="inherit"
          fullWidth
          onClick={() => onSelect(p.id)}
          sx={{ borderColor: 'divider', '&:hover': { borderColor: 'text.secondary' } }}
        >
          {verb} {p.label}
        </Button>
      ))}
    </Box>
  );
}
