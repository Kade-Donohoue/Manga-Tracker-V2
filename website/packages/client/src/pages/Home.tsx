import * as React from 'react';
import { Link as RouterLink } from 'react-router';
import { alpha } from '@mui/material/styles';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';

import CollectionsBookmarkIcon from '@mui/icons-material/CollectionsBookmarkOutlined';
import ExtensionIcon from '@mui/icons-material/ExtensionOutlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import GroupIcon from '@mui/icons-material/GroupOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';

import { supportedSites } from '../supportedSites';
import { BrandMark } from '../components/layout/AuthLayout';
import ExtensionInstallButton from '../components/extension/ExtensionInstallButton';

const features: { icon: React.ReactNode; title: string; body: string; action?: React.ReactNode }[] =
  [
    {
      icon: <CollectionsBookmarkIcon />,
      title: 'One library',
      body: 'Keep every series you read in one place, whichever site it comes from.',
    },
    {
      icon: <ExtensionIcon />,
      title: 'Automatic progress',
      body: 'The browser extension saves your chapter as you read, with no copy-pasting.',
      action: <ExtensionInstallButton size="small" variant="outlined" />,
    },
    {
      icon: <InsightsIcon />,
      title: 'Reading stats',
      body: 'See how much you read, what is waiting for you, and how your pace changes.',
    },
    {
      icon: <GroupIcon />,
      title: 'Read with friends',
      body: 'See what friends are reading, compare stats and recommend series.',
    },
  ];

export default function Home() {
  return (
    <Box sx={{ minHeight: '100dvh', bgcolor: 'background.default', color: 'text.primary' }}>
      {/* Top bar */}
      <Box
        component="header"
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: { xs: 2, sm: 4 },
          py: 2,
          maxWidth: 1120,
          mx: 'auto',
        }}
      >
        <BrandMark size={32} />
        <Box sx={{ flex: 1 }} />
        <Button
          component={RouterLink}
          to="/sign-in"
          color="inherit"
          sx={{ whiteSpace: 'nowrap', display: { xs: 'none', sm: 'inline-flex' } }}
        >
          Sign in
        </Button>
        <Button
          component={RouterLink}
          to="/sign-up"
          variant="contained"
          sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}
        >
          Sign up
        </Button>
      </Box>

      {/* Hero */}
      <Box
        component="section"
        sx={(t) => ({
          px: 2,
          pt: { xs: 8, sm: 12 },
          pb: { xs: 8, sm: 10 },
          textAlign: 'center',
          background: `radial-gradient(ellipse 60% 50% at 50% 0%, ${alpha(t.palette.primary.main, 0.18)}, transparent)`,
        })}
      >
        <Typography
          variant="h2"
          component="h1"
          sx={{
            fontSize: { xs: '2.2rem', sm: '3.2rem' },
            maxWidth: 760,
            mx: 'auto',
            lineHeight: 1.1,
          }}
        >
          Every manga you read, tracked in one place
        </Typography>
        <Typography
          variant="h6"
          component="p"
          color="text.secondary"
          sx={{ fontWeight: 400, maxWidth: 560, mx: 'auto', mt: 2.5 }}
        >
          Keep your place across multiple sources, see what's new, and share what you're reading.
        </Typography>
        <Box sx={{ display: 'flex', justifyContent: 'center', gap: 1.5, mt: 4, flexWrap: 'wrap' }}>
          <Button
            component={RouterLink}
            to="/sign-up"
            variant="contained"
            size="large"
            sx={{ px: 4 }}
          >
            Get started
          </Button>
          <Button
            component={RouterLink}
            to="/sign-in"
            variant="outlined"
            color="inherit"
            size="large"
            sx={{ px: 4, borderColor: 'divider' }}
          >
            I have an account
          </Button>
        </Box>
      </Box>

      {/* Features */}
      <Box component="section" sx={{ px: { xs: 2, sm: 4 }, maxWidth: 1120, mx: 'auto' }}>
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' },
            gap: 2,
          }}
        >
          {features.map((f) => (
            <Card key={f.title} sx={{ p: 2.5 }}>
              <Box
                sx={(t) => ({
                  display: 'inline-flex',
                  p: 1,
                  borderRadius: 1,
                  color: 'primary.main',
                  bgcolor: alpha(t.palette.primary.main, 0.12),
                  mb: 1.5,
                })}
              >
                {f.icon}
              </Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                {f.title}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {f.body}
              </Typography>
              {f.action && <Box sx={{ mt: 1.5 }}>{f.action}</Box>}
            </Card>
          ))}
        </Box>
      </Box>

      {/* Supported sources */}
      <Box
        component="section"
        sx={{
          px: { xs: 2, sm: 4 },
          py: { xs: 8, sm: 10 },
          maxWidth: 900,
          mx: 'auto',
          textAlign: 'center',
        }}
      >
        <Typography variant="h5" component="h2">
          Supported sources
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          Add a series by pasting a chapter link from any of these sites.
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 1, mt: 3 }}>
          {supportedSites.map(({ name, url }) => (
            <Chip
              key={name}
              label={name}
              component="a"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              clickable
              variant="outlined"
              icon={<OpenInNewIcon sx={{ fontSize: '0.9rem !important' }} />}
              sx={{ px: 0.5 }}
            />
          ))}
        </Box>
      </Box>

      {/* Footer */}
      <Box
        component="footer"
        sx={{
          borderTop: 1,
          borderColor: 'divider',
          px: { xs: 2, sm: 4 },
          py: 3,
        }}
      >
        <Box
          sx={{
            maxWidth: 1120,
            mx: 'auto',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 2,
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <Typography variant="body2" color="text.secondary">
            Feature request or bug?{' '}
            <Link
              href="https://github.com/Kade-Donohoue/Manga-Tracker-V2"
              target="_blank"
              rel="noopener noreferrer"
              underline="hover"
            >
              Open an issue on GitHub
            </Link>
          </Typography>
          <Box sx={{ display: 'flex', gap: 2 }}>
            {[
              { to: '/privacy-policy', label: 'Privacy' },
              { to: '/tos', label: 'Terms' },
              { to: '/cookies-policy', label: 'Cookies' },
            ].map((l) => (
              <Link
                key={l.to}
                component={RouterLink}
                to={l.to}
                variant="body2"
                color="text.secondary"
                underline="hover"
              >
                {l.label}
              </Link>
            ))}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
