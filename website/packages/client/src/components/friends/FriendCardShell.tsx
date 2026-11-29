import React from 'react';
import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardActionArea from '@mui/material/CardActionArea';
import Typography from '@mui/material/Typography';

export const friendGridSx = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))',
  gap: 2,
  alignItems: 'stretch',
} as const;

interface FriendCardShellProps {
  name: string;
  imageUrl?: string | null;
  subtitle?: React.ReactNode;
  /** Top-right slot, e.g. an overflow menu button. */
  headerAction?: React.ReactNode;
  /** Makes the header + body clickable. */
  onClick?: () => void;
  children?: React.ReactNode;
  /** Footer row of buttons. */
  actions?: React.ReactNode;
}

export function FriendAvatar({
  name,
  src,
  size = 44,
}: {
  name: string;
  src?: string | null;
  size?: number;
}) {
  return (
    <Avatar
      src={src ?? undefined}
      alt={name}
      sx={{ width: size, height: size, bgcolor: 'primary.main', fontWeight: 600 }}
    >
      {name.charAt(0).toUpperCase() || '?'}
    </Avatar>
  );
}

/** Common layout for friend, incoming and outgoing request cards. */
export default function FriendCardShell({
  name,
  imageUrl,
  subtitle,
  headerAction,
  onClick,
  children,
  actions,
}: FriendCardShellProps) {
  const header = (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 2, pb: children ? 1.5 : 2 }}>
      <FriendAvatar name={name} src={imageUrl} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="subtitle1" noWrap sx={{ fontWeight: 600, lineHeight: 1.3 }}>
          {name || 'Unknown'}
        </Typography>
        {subtitle && (
          <Typography variant="body2" color="text.secondary" noWrap>
            {subtitle}
          </Typography>
        )}
      </Box>
      {/* keep room for the absolutely-positioned action */}
      {headerAction && <Box sx={{ width: 32, flexShrink: 0 }} />}
    </Box>
  );

  const body = (
    <>
      {header}
      {children && <Box sx={{ px: 2, pb: 2 }}>{children}</Box>}
    </>
  );

  return (
    <Card sx={{ position: 'relative', display: 'flex', flexDirection: 'column' }}>
      {onClick ? (
        <CardActionArea onClick={onClick} component="div" sx={{ flex: 1 }}>
          {body}
        </CardActionArea>
      ) : (
        <Box sx={{ flex: 1 }}>{body}</Box>
      )}
      {headerAction && <Box sx={{ position: 'absolute', top: 14, right: 8 }}>{headerAction}</Box>}
      {actions && (
        <Box
          sx={{
            display: 'flex',
            gap: 1,
            px: 2,
            py: 1.5,
            borderTop: 1,
            borderColor: 'divider',
          }}
        >
          {actions}
        </Box>
      )}
    </Card>
  );
}

/** Small labelled number used in friend card bodies. */
export function FriendStat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography variant="h6" component="p" sx={{ lineHeight: 1.2 }}>
        {value}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
    </Box>
  );
}
