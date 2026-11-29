import Button, { type ButtonProps } from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import ExtensionIcon from '@mui/icons-material/ExtensionOutlined';
import {
  detectExtensionBrowser,
  extensionInstallUrl,
  useExtensionLatest,
} from '../../hooks/useExtension';

const browserLabel = { chrome: 'Chrome', firefox: 'Firefox' } as const;

/**
 * "Add to Chrome" / "Add to Firefox", for whichever browser this is. Chromium browsers (Edge,
 * Brave, Opera) install from the Chrome Web Store. Elsewhere (mobile, Safari) it explains where
 * the extension runs instead.
 */
export default function ExtensionInstallButton({
  label,
  ...props
}: ButtonProps & { label?: string }) {
  const browser = detectExtensionBrowser();
  const { data: latest, isLoading } = useExtensionLatest();

  if (!browser) {
    return (
      <Typography variant="body2" color="text.secondary">
        The extension works in desktop Chrome, Edge, Brave and Firefox.
      </Typography>
    );
  }

  const url = extensionInstallUrl(browser, latest);
  if (!url) {
    return (
      <Button variant="contained" startIcon={<ExtensionIcon />} disabled {...props}>
        {isLoading ? 'Checking…' : `${browserLabel[browser]} version coming soon`}
      </Button>
    );
  }

  return (
    <Button
      variant="contained"
      startIcon={<ExtensionIcon />}
      href={url}
      // The .xpi has to open in this tab for Firefox to offer the install prompt
      {...(browser === 'chrome' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      {...props}
    >
      {label ?? `Add to ${browserLabel[browser]}`}
    </Button>
  );
}
