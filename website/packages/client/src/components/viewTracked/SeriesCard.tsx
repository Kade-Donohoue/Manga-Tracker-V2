import React from 'react';
import { categoryOption, dropdownOption, mangaDetails } from '../../types';
import { fetchPath } from '../../vars';

import Avatar from '@mui/material/Avatar';
import AvatarGroup from '@mui/material/AvatarGroup';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardActionArea from '@mui/material/CardActionArea';
import CardContent from '@mui/material/CardContent';
import CardMedia from '@mui/material/CardMedia';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import LinearProgress from '@mui/material/LinearProgress';
import { alpha } from '@mui/material/styles';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import { useUISetting } from '../../hooks/useUiSetting';

interface Props {
  data: mangaDetails;
  handleContextMenu: (e: React.MouseEvent, mangaId: string) => void;
  openMangaOverview: (mangaId: string) => void;
  catOptions: categoryOption[] | undefined;
  selected: boolean;
  selectionMode: boolean;
  onToggleSelect: () => void;
  enableSelectionMode: () => void;
}

export default function SeriesCard({
  data,
  handleContextMenu,
  openMangaOverview,
  catOptions,
  selected,
  selectionMode,
  onToggleSelect,
  enableSelectionMode,
}: Props) {
  const [progressBarEnabled] = useUISetting('progressBarEnabled', true);
  const [compactCardsEnabled] = useUISetting('compactCardsEnabled', false);

  const findCat = (catVal: string): dropdownOption => {
    return (
      catOptions?.find((cat) => cat.value === catVal) || {
        value: 'unknown',
        label: 'Unknown',
      }
    );
  };

  const checkIndexInRange = (index: number, listLength: number) => {
    if (index < 0) return 0;
    if (index < listLength) return index;
    return listLength - 1;
  };

  const handleAuxClick = (event: React.MouseEvent, mangaId: string) => {
    if (!data) return;
    if (event.button === 1) {
      event.preventDefault();
      let currentUrl = `${data?.urlBase}${
        data?.slugList[data.currentIndex + 1] || data?.slugList.at(-1)
      }`;
      window.open(currentUrl);
    }
  };

  const currentChapterStr = data.chapterTextList[
    checkIndexInRange(data.currentIndex, data.chapterTextList.length)
  ]
    .match(/[0-9.]+/g)
    ?.join('.');
  const totalChaptersStr = data.chapterTextList[data.chapterTextList.length - 1]
    .match(/[0-9.]+/g)
    ?.join('.');

  const currentChapter = currentChapterStr ? parseFloat(currentChapterStr) : 0;
  const totalChapters = totalChaptersStr ? parseFloat(totalChaptersStr) : 0;

  const progress =
    typeof currentChapter === 'number' && typeof totalChapters === 'number' && totalChapters > 0
      ? Math.max(0, Math.min(100, (currentChapter / totalChapters) * 100))
      : 0;

  const coverIndex =
    data.userCoverIndex != null && data.userCoverIndex >= 0
      ? data.userCoverIndex
      : (data.imageIndexes ?? 0);

  const unread = Math.max(0, data.chapterTextList.length - data.currentIndex - 1);
  const category = data.userCat ? findCat(data.userCat) : null;
  const title = data.userTitle ? data.userTitle : data.mangaName;
  const friends = data.friends.filter((val) => val);

  return (
    <Card
      sx={(theme) => ({
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 1,
        transition: theme.transitions.create(['transform', 'border-color', 'opacity'], {
          duration: theme.transitions.duration.shorter,
        }),
        borderColor: selected ? 'primary.main' : 'divider',
        outline: selected ? `2px solid ${theme.palette.primary.main}` : 'none',
        opacity: selectionMode && !selected ? 0.75 : 1,
        '&:hover': {
          transform: 'translateY(-2px)',
          borderColor: selected ? 'primary.main' : alpha(theme.palette.text.primary, 0.2),
        },
        '&:hover .cover-img': { transform: 'scale(1.03)' },
      })}
      onContextMenu={(e) => handleContextMenu(e, data.mangaId)}
    >
      <CardActionArea
        onClick={(e) => {
          if (e.shiftKey || e.ctrlKey || e.metaKey || selectionMode) {
            if (!selectionMode) {
              enableSelectionMode();
            }

            onToggleSelect();

            return;
          }

          openMangaOverview(data.mangaId);
        }}
        onAuxClick={(e) => handleAuxClick(e, data.mangaId)}
        sx={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', height: '100%' }}
      >
        {/* Cover */}
        <Box
          sx={{
            position: 'relative',
            aspectRatio: compactCardsEnabled ? '4 / 3' : '2 / 3',
            overflow: 'hidden',
            bgcolor: 'background.raised',
          }}
        >
          <CardMedia
            className="cover-img"
            component="img"
            image={`${import.meta.env.VITE_IMG_URL}/${data.mangaId}/${coverIndex}`}
            alt={`Cover for ${data.mangaName}`}
            sx={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              objectPosition: 'top',
              transition: 'transform 0.3s ease',
            }}
            loading="lazy"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src =
                `${import.meta.env.VITE_IMG_URL}/mangaNotFoundImage.png`;
            }}
          />

          {category && (
            <Chip
              label={category.label}
              size="small"
              sx={{
                position: 'absolute',
                top: 8,
                left: 8,
                maxWidth: 'calc(100% - 52px)',
                height: 22,
                fontSize: '0.7rem',
                fontWeight: 600,
                color: 'common.white',
                bgcolor: 'rgba(0,0,0,0.6)',
                backdropFilter: 'blur(6px)',
                '&::before': {
                  content: '""',
                  width: 8,
                  height: 8,
                  ml: 1,
                  borderRadius: '50%',
                  bgcolor: category.color || 'grey.400',
                  flexShrink: 0,
                },
                '& .MuiChip-label': { pl: 0.75 },
              }}
            />
          )}

          {selectionMode && (
            <Box
              sx={{
                position: 'absolute',
                top: 8,
                right: 8,
                display: 'flex',
                borderRadius: '50%',
                bgcolor: selected ? 'background.paper' : 'rgba(0,0,0,0.45)',
                color: selected ? 'primary.main' : 'common.white',
              }}
            >
              {selected ? <CheckCircleIcon /> : <RadioButtonUncheckedIcon />}
            </Box>
          )}

          {/* Bottom overlay: chapter + unread + progress */}
          <Box
            sx={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              pt: 4,
              px: 1.25,
              pb: progressBarEnabled ? 1 : 1.25,
              color: 'common.white',
              background:
                'linear-gradient(to top, rgba(0,0,0,0.85), rgba(0,0,0,0.5) 55%, transparent)',
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Typography variant="caption" sx={{ fontWeight: 600, flex: 1, lineHeight: 1.2 }}>
                Ch. {currentChapter ?? '—'}
                <Box component="span" sx={{ opacity: 0.7 }}>
                  {' '}
                  / {totalChapters ?? '—'}
                </Box>
              </Typography>
              {unread > 0 && (
                <Box
                  sx={{
                    px: 0.75,
                    borderRadius: 1,
                    bgcolor: 'primary.main',
                    color: 'primary.contrastText',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    lineHeight: '18px',
                  }}
                >
                  {unread} unread
                </Box>
              )}
            </Box>
            {progressBarEnabled && (
              <LinearProgress
                variant="determinate"
                value={progress}
                sx={{
                  mt: 0.75,
                  height: 4,
                  borderRadius: 1,
                  bgcolor: 'rgba(255,255,255,0.25)',
                }}
              />
            )}
          </Box>
        </Box>

        {/* Title + friends */}
        <CardContent sx={{ p: 1.25, '&:last-child': { pb: 1.25 }, flex: 1 }}>
          <Typography
            variant="body2"
            component="h3"
            title={title}
            sx={{
              fontWeight: 600,
              lineHeight: 1.35,
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              minHeight: '2.7em',
            }}
          >
            {title}
          </Typography>

          {friends.length > 0 && (
            <AvatarGroup
              max={4}
              sx={{
                justifyContent: 'flex-end',
                mt: 0.75,
                '& .MuiAvatar-root': { width: 20, height: 20, fontSize: '0.6rem' },
              }}
            >
              {friends.map((friend) => (
                <Tooltip key={friend.userID} title={friend.userName}>
                  <Avatar
                    alt={friend.userName}
                    src={
                      friend.avatarUrl ??
                      `https://api.dicebear.com/7.x/thumbs/svg?seed=${friend.userID}`
                    }
                  />
                </Tooltip>
              ))}
            </AvatarGroup>
          )}
        </CardContent>
      </CardActionArea>
    </Card>
  );
}
