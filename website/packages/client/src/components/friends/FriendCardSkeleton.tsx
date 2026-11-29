import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Skeleton from '@mui/material/Skeleton';

export default function FriendCardSkeleton() {
  return (
    <Card>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 2, pb: 1.5 }}>
        <Skeleton variant="circular" width={44} height={44} />
        <Box sx={{ flex: 1 }}>
          <Skeleton variant="text" width="60%" />
          <Skeleton variant="text" width="45%" />
        </Box>
      </Box>
      <Box sx={{ display: 'flex', gap: 2, px: 2, pb: 2 }}>
        <Box sx={{ flex: 1 }}>
          <Skeleton variant="text" width={40} height={28} />
          <Skeleton variant="text" width={80} />
        </Box>
        <Box sx={{ flex: 1 }}>
          <Skeleton variant="text" width={40} height={28} />
          <Skeleton variant="text" width={80} />
        </Box>
      </Box>
    </Card>
  );
}
