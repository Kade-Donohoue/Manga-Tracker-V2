import React, { useRef, useState, useEffect } from 'react';
import { mangaDetails } from '../../types';
import { fetchPath } from '../../vars';
import { toast } from 'react-toastify';
import { finishToast } from '../../notify';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import Chip from '@mui/material/Chip';
import LinearProgress from '@mui/material/LinearProgress';
import ListItemText from '@mui/material/ListItemText';
import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Avatar from '@mui/material/Avatar';
import AvatarGroup from '@mui/material/AvatarGroup';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ButtonBase from '@mui/material/ButtonBase';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import IconButton from '@mui/material/IconButton';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Link from '@mui/material/Link';
import AppDialog from '../AppDialog';
import { siteForUrl } from '../../supportedSites';
import { useUISetting } from '../../hooks/useUiSetting';
import { useUserCategories } from '../../hooks/useUserCategories';

interface SeriesModalProps {
  open: boolean;
  manga: mangaDetails | null;
  onUnsetManga: () => void;
  onRemove: () => void;
  onChangeCategory: () => void;
  onChangeChap: () => void;
  onChangeCover: () => void;
}

const fetchFriendsData = async (
  manga: mangaDetails | null
): Promise<{ userID: string; currentIndex: number; avatarUrl: string; userName: string }[]> => {
  if (!manga) return [];
  const response = await fetch(`${fetchPath}/api/data/pull/sharedFriends/${manga.mangaId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
  });

  if (response.status === 404) return [];

  if (!response.ok) {
    // toast.error('Unable to get User Cats');
    throw new Error('Failed to fetch Friend Manga Status!');
  }

  const data: {
    friendData: { userID: string; currentIndex: number; userName: string; avatarUrl: string }[];
    expiresAt: string;
  } = await response.json();

  // const joindedData = data.friendData
  //   .map((indexData) => {
  //     const match = manga.friends.find((avatarData) => avatarData.userID === indexData.userID);
  //     return match ? { ...indexData, ...match } : null;
  //   })
  //   .filter((u) => u !== null);

  return data.friendData;
};

const listScrolls = (list: HTMLElement) => list.scrollHeight > list.clientHeight + 1;

/** Bring a chapter row to the middle of the list without scrolling the whole dialog when avoidable. */
function centerInList(list: HTMLElement | null, url: string | undefined) {
  if (!list || !url) return;
  const row = list.querySelector<HTMLElement>(`[data-url="${CSS.escape(url)}"]`);
  if (!row) return;
  if (listScrolls(list)) {
    list.scrollTo({
      top: row.offsetTop - list.clientHeight / 2 + row.clientHeight / 2,
      behavior: 'smooth',
    });
  } else {
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

const SeriesModal: React.FC<SeriesModalProps> = ({
  open,
  manga,
  onUnsetManga,
  onRemove,
  onChangeCategory,
  onChangeChap,
  onChangeCover,
}) => {
  const listRef = useRef<HTMLUListElement | null>(null);
  const [bannerLayout] = useUISetting('bannerDetailLayout', false);
  const layout = bannerLayout ? 'banner' : 'classic';
  const [tab, setTab] = useState(0);
  const [descExpanded, setDescExpanded] = useState(false);
  const [altTitlesExpanded, setAltTitlesExpanded] = useState(false);
  const { data: catOptions } = useUserCategories();

  // Start each manga on the overview with a collapsed synopsis.
  useEffect(() => {
    setTab(0);
    setDescExpanded(false);
  }, [manga?.mangaId]);

  const queryClient = useQueryClient();

  const [anchorPosition, setAnchorPosition] = React.useState<{
    top: number;
    left: number;
    chapterIndex: number;
  } | null>(null);

  const currentChapterUrl = manga ? manga.urlBase + manga.slugList[manga.currentIndex] : '';

  useEffect(() => {
    if (!open || !manga) return;
    const timer = setTimeout(() => {
      const list = listRef.current;
      if (!list) return;
      // Only auto-scroll when it won't move the rest of the dialog: either the list scrolls
      // on its own, or the user is on the dedicated Chapters tab.
      if (listScrolls(list)) centerInList(list, currentChapterUrl);
      else if (layout === 'banner' && tab === 1) centerInList(list, currentChapterUrl);
    }, 100);
    return () => clearTimeout(timer);
  }, [currentChapterUrl, open, manga, tab, layout]);

  const friends = useQuery<
    { userID: string; currentIndex: number; avatarUrl: string; userName: string }[],
    Error
  >({
    queryKey: [manga ? manga.mangaId : null, 'friends'],
    queryFn: () => fetchFriendsData(manga),
    meta: {
      errorMessage: 'Failed to Friends Progress!',
    },
    staleTime: 1000 * 60 * 60,
    gcTime: Infinity,
  });

  if (!manga) return null;

  const chapters = manga.slugList.map((slug, index) => ({
    title: manga.chapterTextList[index],
    url: manga.urlBase + slug,
    key: index,
  }));
  const chaptersDesc = [...chapters].reverse();
  const latestIndex = chapters.length - 1;
  const unread = Math.max(0, latestIndex - manga.currentIndex);
  const progress = chapters.length > 0 ? ((manga.currentIndex + 1) / chapters.length) * 100 : 0;
  const nextChapter = chapters[manga.currentIndex + 1] ?? chapters.at(-1);

  const handleChapterClick = (url: string) => {
    window.open(url, '_blank');
  };

  const scrollToChapter = (url: string | undefined) => centerInList(listRef.current, url);

  const isChapterRead = (chapterKey: number) => chapterKey <= manga.currentIndex;

  const handleChapterContextMenu = (event: React.MouseEvent, chapterIndex: number) => {
    if (anchorPosition) {
      setAnchorPosition(null);
      return;
    }

    event.preventDefault();
    if (!manga) return;
    setAnchorPosition({ top: event.clientY, left: event.clientX, chapterIndex });
  };

  const handleContextClose = () => {
    setAnchorPosition(null);
  };

  const handleContextOpen = () => {
    if (!manga || !anchorPosition) return;

    const slug = manga.slugList[anchorPosition.chapterIndex] ?? manga.slugList.at(-1);
    const currentUrl = `${manga.urlBase}${slug}`;

    window.open(currentUrl);
    handleContextClose();
  };

  const handleContextMarkRead = async () => {
    const notif = toast.loading('Changing Chapter!');
    handleContextClose();

    if (!manga || !anchorPosition) {
      return finishToast(notif, 'error', 'No Chapter Selected!');
    }

    try {
      const reply = await fetch(`${fetchPath}/api/data/update/updateCurrentIndex`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mangaId: manga.mangaId,
          newIndex: anchorPosition.chapterIndex,
          currentChap: manga.chapterTextList[anchorPosition.chapterIndex],
        }),
      });

      if (reply.ok) {
        queryClient.invalidateQueries({ queryKey: ['userManga'] });

        finishToast(notif, 'success', 'Chapter Successfully Changed!');
      } else {
        const data: { message: string; url?: string } = await reply.json();
        finishToast(notif, 'error', data.message || 'Failed to update chapter.');
      }
    } catch (err) {
      console.error(err);
      finishToast(notif, 'error', 'An Unknown Error has Occurred');
    }
  };

  const coverIndex =
    manga.userCoverIndex != null && manga.userCoverIndex >= 0
      ? manga.userCoverIndex
      : (manga.imageIndexes ?? 0);

  const displayTitle = manga.userTitle ? manga.userTitle : manga.mangaName;
  const coverUrl = `${import.meta.env.VITE_IMG_URL}/${manga.mangaId}/${coverIndex}`;
  const fallbackCover = `${import.meta.env.VITE_IMG_URL}/mangaNotFoundImage.png`;
  const author = manga.authors?.length ? manga.authors.join(', ') : null;
  const site = siteForUrl(manga.urlBase);
  // Shown small under the main title: the site's title when the user renamed the series,
  // otherwise the first alternative title. "Also known as" lists the rest.
  const secondaryTitle = manga.userTitle ? manga.mangaName : (manga.altTitles?.[0] ?? null);
  const altTitles = manga.userTitle ? (manga.altTitles ?? []) : (manga.altTitles ?? []).slice(1);
  const description = manga.description ?? null;
  const category = catOptions?.find((c) => c.value === manga.userCat);
  const friendCount = friends.data?.length ?? 0;

  const cover = (width: { xs: number; sm: number }) => (
    <Tooltip title="Change cover">
      <ButtonBase
        onClick={onChangeCover}
        sx={{
          width,
          flexShrink: 0,
          aspectRatio: '2 / 3',
          borderRadius: 1,
          overflow: 'hidden',
          bgcolor: 'background.raised',
          boxShadow: 3,
          transition: 'opacity 0.2s ease-in-out',
          '&:hover': { opacity: 0.8 },
        }}
      >
        <Box
          component="img"
          src={coverUrl}
          alt={manga.mangaName}
          sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          onError={(e) => {
            (e.currentTarget as HTMLImageElement).src = fallbackCover;
          }}
        />
      </ButtonBase>
    </Tooltip>
  );

  const continueButton = (
    <Button
      variant="contained"
      size="large"
      startIcon={<MenuBookIcon />}
      onClick={() => nextChapter && handleChapterClick(nextChapter.url)}
      disabled={!nextChapter}
    >
      {unread > 0 ? 'Continue reading' : 'Open latest chapter'}
    </Button>
  );

  const secondaryButtons = (
    <>
      <Button variant="outlined" startIcon={<DoneAllIcon />} onClick={onChangeChap}>
        Mark read…
      </Button>
      <Button variant="outlined" startIcon={<CategoryIcon />} onClick={onChangeCategory}>
        Category
      </Button>
    </>
  );

  const progressBlock = (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, flexWrap: 'wrap' }}>
        <Typography variant="h6" component="p">
          {manga.chapterTextList[manga.currentIndex] ?? '—'}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          of {manga.chapterTextList[latestIndex] ?? '—'}
        </Typography>
        {unread > 0 && (
          <Chip size="small" color="primary" label={`${unread} unread`} sx={{ ml: 'auto' }} />
        )}
      </Box>
      <LinearProgress
        variant="determinate"
        value={progress}
        sx={{ mt: 1, height: 6, borderRadius: 1 }}
      />
    </Box>
  );

  const descriptionBlock = description ? (
    <Box>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{
          whiteSpace: 'pre-line',
          ...(descExpanded
            ? {}
            : {
                display: '-webkit-box',
                WebkitBoxOrient: 'vertical',
                WebkitLineClamp: 4,
                overflow: 'hidden',
              }),
        }}
      >
        {description}
      </Typography>
      {description.length > 240 && (
        <Button size="small" onClick={() => setDescExpanded(!descExpanded)} sx={{ px: 0, mt: 0.5 }}>
          {descExpanded ? 'Show less' : 'Show more'}
        </Button>
      )}
    </Box>
  ) : null;

  const ALT_TITLES_SHOWN = 3;
  const detailsBlock = (
    <Box
      component="dl"
      sx={{
        m: 0,
        display: 'grid',
        gridTemplateColumns: 'auto 1fr',
        columnGap: 2,
        rowGap: 0.75,
        '& dt': { color: 'text.secondary', typography: 'body2' },
        '& dd': { m: 0, typography: 'body2', minWidth: 0 },
      }}
    >
      <dt>Source</dt>
      <dd>
        {site.url ? (
          <Link href={site.url} target="_blank" rel="noopener noreferrer" underline="hover">
            {site.name}
          </Link>
        ) : (
          site.name
        )}
      </dd>
      {altTitles.length > 0 && (
        <>
          <dt>Also known as</dt>
          <dd>
            <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
              {(altTitlesExpanded ? altTitles : altTitles.slice(0, ALT_TITLES_SHOWN)).map((t) => (
                <Box component="li" key={t} sx={{ overflowWrap: 'anywhere' }}>
                  {t}
                </Box>
              ))}
            </Box>
            {altTitles.length > ALT_TITLES_SHOWN && (
              <Button
                size="small"
                onClick={() => setAltTitlesExpanded(!altTitlesExpanded)}
                sx={{ px: 0, minWidth: 0 }}
              >
                {altTitlesExpanded ? 'Show less' : `+${altTitles.length - ALT_TITLES_SHOWN} more`}
              </Button>
            )}
          </dd>
        </>
      )}
    </Box>
  );

  const friendAvatars = (data: typeof friends.data, size: number, max: number) => (
    <AvatarGroup max={max} sx={{ '& .MuiAvatar-root': { width: size, height: size } }}>
      {(data ?? []).map((friend) => (
        <Tooltip key={friend.userID} title={friend.userName}>
          <Avatar
            alt={friend.userName}
            src={
              friend.avatarUrl ?? `https://api.dicebear.com/7.x/thumbs/svg?seed=${friend.userID}`
            }
          />
        </Tooltip>
      ))}
    </AvatarGroup>
  );

  const friendsRow =
    friendCount > 0 ? (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        {friendAvatars(friends.data, 26, 6)}
        <Typography variant="body2" color="text.secondary">
          {friendCount === 1 ? '1 friend reading' : `${friendCount} friends reading`}
        </Typography>
      </Box>
    ) : null;

  const chapterList = (maxHeight: { sm: number } | undefined) => (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <Typography variant="subtitle2" sx={{ flex: 1 }}>
          Chapters ({chapters.length})
        </Typography>
        <Button size="small" onClick={() => scrollToChapter(chapters[manga.currentIndex]?.url)}>
          Current
        </Button>
        <Button size="small" onClick={() => scrollToChapter(chapters.at(-1)?.url)}>
          Latest
        </Button>
      </Box>
      <Typography variant="caption" color="text.secondary">
        Click to open a chapter. Right-click to mark read up to it.
      </Typography>

      <List
        ref={listRef}
        dense
        sx={{
          mt: 1,
          position: 'relative',
          maxHeight,
          overflowY: maxHeight ? { sm: 'auto' } : undefined,
          border: 1,
          borderColor: 'divider',
          borderRadius: 1,
          p: 0.5,
        }}
      >
        {chaptersDesc.map((chapter) => {
          const read = isChapterRead(chapter.key);
          const isCurrent = chapter.url === currentChapterUrl;
          const friendsHere = friends.data?.filter((f) => f.currentIndex === chapter.key) ?? [];
          return (
            <ListItemButton
              key={chapter.key}
              onClick={() => handleChapterClick(chapter.url)}
              onContextMenu={(e) => handleChapterContextMenu(e, chapter.key)}
              data-url={chapter.url}
              selected={isCurrent}
              sx={{ borderRadius: 1, gap: 1 }}
            >
              <ListItemText
                primary={`Chapter ${chapter.title}`}
                slotProps={{
                  primary: {
                    sx: {
                      fontWeight: isCurrent ? 700 : 400,
                      color: isCurrent ? 'primary.main' : read ? 'text.secondary' : 'text.primary',
                    },
                  },
                }}
              />
              {friendsHere.length > 0 && friendAvatars(friendsHere, 22, 4)}
              {isCurrent && (
                <Chip size="small" label="Current" color="primary" variant="outlined" />
              )}
              {read && !isCurrent && (
                <CheckCircleIcon fontSize="small" sx={{ color: 'success.main', opacity: 0.8 }} />
              )}
            </ListItemButton>
          );
        })}
      </List>

      <Menu
        open={anchorPosition !== null}
        onClose={handleContextClose}
        anchorReference="anchorPosition"
        anchorPosition={
          anchorPosition ? { top: anchorPosition.top, left: anchorPosition.left } : undefined
        }
      >
        <MenuItem onClick={handleContextOpen}>Open</MenuItem>
        <MenuItem onClick={handleContextMarkRead}>Read Up To</MenuItem>
      </Menu>
    </Box>
  );

  const footer = (
    <>
      <Button
        onClick={onRemove}
        color="error"
        startIcon={<DeleteOutlinedIcon />}
        sx={{ mr: 'auto' }}
      >
        Remove
      </Button>
      <Button onClick={onUnsetManga}>Close</Button>
    </>
  );

  const titleText = (
    <Box
      component="span"
      title={manga.mangaName}
      sx={{
        display: '-webkit-box',
        WebkitBoxOrient: 'vertical',
        WebkitLineClamp: 2,
        overflow: 'hidden',
        overflowWrap: 'anywhere',
      }}
    >
      {displayTitle}
    </Box>
  );

  /* ---------- Banner layout ---------- */
  if (layout === 'banner') {
    const banner = (
      <Box sx={{ position: 'relative', overflow: 'hidden' }}>
        {/* blurred cover backdrop */}
        <Box
          aria-hidden
          sx={{
            position: 'absolute',
            inset: -40,
            backgroundImage: `url(${coverUrl})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center 25%',
            filter: 'blur(28px) brightness(0.55)',
            transform: 'scale(1.1)',
          }}
        />
        <Box
          aria-hidden
          sx={(t) => ({
            position: 'absolute',
            inset: 0,
            background: `linear-gradient(to bottom, transparent 30%, ${t.palette.background.paper})`,
          })}
        />
        <Box
          sx={{
            position: 'relative',
            display: 'flex',
            alignItems: 'flex-end',
            gap: { xs: 2, sm: 3 },
            px: 3,
            pt: { xs: 7, sm: 6 },
            pb: 2,
          }}
        >
          {cover({ xs: 104, sm: 150 })}
          <Box sx={{ flex: 1, minWidth: 0, pb: 0.5 }}>
            {category && (
              <Chip
                size="small"
                label={category.label}
                sx={{
                  mb: 1,
                  bgcolor: 'rgba(0,0,0,0.45)',
                  color: 'common.white',
                  '&::before': {
                    content: '""',
                    width: 8,
                    height: 8,
                    ml: 1,
                    borderRadius: '50%',
                    bgcolor: category.color || 'grey.400',
                  },
                  '& .MuiChip-label': { pl: 0.75 },
                }}
              />
            )}
            <Typography
              variant="h5"
              component="h2"
              sx={{ fontWeight: 700, fontSize: { xs: '1.2rem', sm: '1.6rem' }, lineHeight: 1.2 }}
            >
              {titleText}
            </Typography>
            {secondaryTitle && (
              <Typography
                variant="body2"
                color="text.secondary"
                noWrap
                title={secondaryTitle}
                sx={{ mt: 0.25 }}
              >
                {secondaryTitle}
              </Typography>
            )}
            {author && (
              <Typography variant="body2" sx={{ mt: 0.5, color: 'text.secondary' }}>
                by{' '}
                <Box component="span" sx={{ color: 'text.primary', fontWeight: 500 }}>
                  {author}
                </Box>
              </Typography>
            )}
          </Box>
        </Box>

        <Tabs
          value={tab}
          onChange={(_, v) => setTab(v)}
          sx={{ position: 'relative', px: 2, borderBottom: 1, borderColor: 'divider' }}
        >
          <Tab label="Overview" />
          <Tab label={`Chapters (${chapters.length})`} />
        </Tabs>
      </Box>
    );

    return (
      <AppDialog
        open={open}
        onClose={onUnsetManga}
        maxWidth="md"
        title={displayTitle}
        header={banner}
        actions={footer}
      >
        {tab === 0 ? (
          <>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: '1fr auto' },
                gap: 2,
                alignItems: 'center',
              }}
            >
              {progressBlock}
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>{continueButton}</Box>
            </Box>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>{secondaryButtons}</Box>

            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(4, 1fr)' },
                border: 1,
                borderColor: 'divider',
                borderRadius: 1,
                '& > *': { p: 1.5 },
                '& > *:not(:last-child)': {
                  borderRight: { sm: 1 },
                  borderColor: { sm: 'divider' },
                },
              }}
            >
              <InfoStat label="Read" value={manga.currentIndex + 1} />
              <InfoStat label="Chapters" value={chapters.length} />
              <InfoStat label="Unread" value={unread} />
              <InfoStat label="Friends" value={friendCount} />
            </Box>

            {descriptionBlock && (
              <Box>
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                  Synopsis
                </Typography>
                {descriptionBlock}
              </Box>
            )}
            {detailsBlock}
            {friendsRow}
          </>
        ) : (
          chapterList(undefined)
        )}
      </AppDialog>
    );
  }

  /* ---------- Classic layout ---------- */
  return (
    <AppDialog
      open={open}
      onClose={onUnsetManga}
      maxWidth="md"
      title={
        <>
          {titleText}
          {secondaryTitle && (
            <Typography
              variant="body2"
              color="text.secondary"
              noWrap
              title={secondaryTitle}
              component="span"
              sx={{ display: 'block', mt: 0.25, fontWeight: 400 }}
            >
              {secondaryTitle}
            </Typography>
          )}
        </>
      }
      subtitle={author ? `by ${author}` : undefined}
      actions={footer}
    >
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 3 }}>
        <Box sx={{ alignSelf: { xs: 'center', sm: 'flex-start' } }}>
          {cover({ xs: 160, sm: 200 })}
        </Box>

        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {progressBlock}
          {continueButton}
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', '& > *': { flex: '1 1 140px' } }}>
            {secondaryButtons}
          </Box>
          {descriptionBlock}
          {detailsBlock}
          {friendsRow}
        </Box>
      </Box>

      {chapterList({ sm: 360 })}
    </AppDialog>
  );
};

function InfoStat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <Box>
      <Typography variant="h6" component="p" sx={{ lineHeight: 1.2 }}>
        {value}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
    </Box>
  );
}

export default SeriesModal;
