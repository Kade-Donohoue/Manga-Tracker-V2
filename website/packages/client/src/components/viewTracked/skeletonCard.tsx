import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Skeleton from '@mui/material/Skeleton';
import { useUISetting } from '../../hooks/useUiSetting';

const SkeletonCard = () => {
  const [compactCardsEnabled] = useUISetting('compactCardsEnabled', false);

  return (
    <Card sx={{ borderRadius: 1, overflow: 'hidden' }}>
      <Box sx={{ position: 'relative', aspectRatio: compactCardsEnabled ? '4 / 3' : '2 / 3' }}>
        <Skeleton
          variant="rectangular"
          animation="wave"
          sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
        />
      </Box>
      <CardContent sx={{ p: 1.25, '&:last-child': { pb: 1.25 } }}>
        <Skeleton variant="text" width="90%" />
        <Skeleton variant="text" width="55%" />
      </CardContent>
    </Card>
  );
};

export default SkeletonCard;
