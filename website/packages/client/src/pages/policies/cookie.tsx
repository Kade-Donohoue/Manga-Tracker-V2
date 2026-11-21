import { BrandMark } from '../../components/layout/AuthLayout';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';

export default function CookiePolicy() {
  return (
    <Box sx={{ minHeight: '100dvh', bgcolor: 'background.default', color: 'text.primary' }}>
      <Box sx={{ px: { xs: 2, sm: 4 }, py: 4, maxWidth: 900, mx: 'auto' }}>
        <Box sx={{ mb: 4 }}>
          <BrandMark size={28} />
        </Box>
        <Typography variant="h4" sx={{ mb: 3 }}>
          Cookie Policy
        </Typography>

        <Typography component="p" sx={{ mb: 2 }}>
          Last Updated: 2/22/2026
        </Typography>

        <Typography component="p" sx={{ mb: 2 }}>
          We use cookies and similar technologies to operate and improve our service.
        </Typography>

        <Typography variant="h6" sx={{ mt: 3 }}>
          Types of Storage Used
        </Typography>
        <ul>
          <li>Session cookies for authentication</li>
          <li>Local storage for preferences</li>
          <li>Push subscription storage for notifications</li>
        </ul>

        <Typography component="p" sx={{ mb: 2 }}>
          Disabling cookies may prevent certain features from functioning properly.
        </Typography>
      </Box>
    </Box>
  );
}
