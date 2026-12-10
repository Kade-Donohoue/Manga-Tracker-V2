import React, { useRef, useState, useEffect } from 'react';
import Fab from '@mui/material/Fab';
import Zoom from '@mui/material/Zoom';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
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
import AppDialog from '../AppDialog';
import LinkedSources from './LinkedSources';
import { coverUrl as coverUrlFor } from './coverUrl';
import { siteForUrl } from '../../supportedSites';
import { readingProgress } from './readingProgress';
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

/** A friend's place in this series; they may read it on another (linked) site */
type FriendProgress = {
  userID: string;
  /** The matching chapter in this manga's list (-1 if it has none) */
  currentIndex: number;
  avatarUrl: string;
  userName: string;
  /** Their chapter as numbered where they read (missing from older servers) */
  currentChap?: string;
  /** They read it on another site (missing from older servers) */
  otherSite?: boolean;
  urlBase?: string;
};

const fetchFriendsData = async (manga: mangaDetails | null): Promise<FriendProgress[]> => {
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

  const data: { friendData: FriendProgress[] } = await response.json();

  // const joindedData = data.friendData
  //   .map((indexData) => {
  //     const match = manga.friends.find((avatarData) => avatarData.userID === indexData.userID);
  //     return match ? { ...indexData, ...match } : null;
  //   })
  //   .filter((u) => u !== null);

  return data.friendData;
};

const listScrolls = (list: HTMLElement) => list.scrollHeight > list.clientHeight + 1;

/** The element that actually scrolls the chapter list: the list itself, or the dialog body. */
function scrollParentOf(list: HTMLElement): HTMLElement | null {
  if (listScrolls(list)) return list;
  for (let el = list.parentElement; el; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1)
      return el;
  }
  return null;
}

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
  const [showBackToTop, setShowBackToTop] = useState(false);
  // Banner tabs are see-through over the banner and only go solid once stuck to the top.
  const tabsSentinelRef = useRef<HTMLDivElement | null>(null);
  const [tabsStuck, setTabsStuck] = useState(false);
  const [bannerLayout] = useUISetting('bannerDetailLayout', false);
  const layout = bannerLayout ? 'banner' : 'classic';
  const [tab, setTab] = useState(0);
  const [descExpanded, setDescExpanded] = useState(false);
  const [altTitlesExpanded, setAltTitlesExpanded] = useState(false);
  const { data: catOptions } = useUserCategories();
  const pendingJumpRef = useRef<string | null>(null);
  const [flashIndex, setFlashIndex] = useState<number | null>(null);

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

  // Show the back-to-top button once the chapter list is scrolled well past its start.
  useEffect(() => {
    if (!open) return;
    const onScroll = () => {
      const list = listRef.current;
      const scroller = list && scrollParentOf(list);
      if (!list || !scroller) return setShowBackToTop(false);
      const scrolledPast = scroller.getBoundingClientRect().top - list.getBoundingClientRect().top;
      setShowBackToTop(scrolledPast > 300);
    };
    const onScrollAll = () => {
      onScroll();
      const sentinel = tabsSentinelRef.current;
      const scroller = sentinel?.parentElement;
      setTabsStuck(
        !!sentinel &&
          !!scroller &&
          sentinel.getBoundingClientRect().top < scroller.getBoundingClientRect().top
      );
    };
    onScrollAll();
    document.addEventListener('scroll', onScrollAll, true);
    return () => document.removeEventListener('scroll', onScrollAll, true);
  }, [open, tab, layout, manga?.mangaId]);

  // Briefly highlight a chapter row after jumping to it.
  useEffect(() => {
    if (flashIndex == null) return;
    const timer = setTimeout(() => setFlashIndex(null), 1600);
    return () => clearTimeout(timer);
  }, [flashIndex]);

  useEffect(() => {
    if (!open || !manga) return;
    const timer = setTimeout(() => {
      const list = listRef.current;
      if (!list) return;
      if (pendingJumpRef.current) {
        centerInList(list, pendingJumpRef.current);
        pendingJumpRef.current = null;
        return;
      }
      // Only auto-scroll when it won't move the rest of the dialog: either the list scrolls
      // on its own, or the user is on the dedicated Chapters tab.
      if (listScrolls(list)) centerInList(list, currentChapterUrl);
      else if (layout === 'banner' && tab === 1) centerInList(list, currentChapterUrl);
    }, 100);
    return () => clearTimeout(timer);
  }, [currentChapterUrl, open, manga, tab, layout]);

  const friends = useQuery<FriendProgress[], Error>({
    queryKey: ['sharedFriends', manga ? manga.mangaId : null],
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
  const reading = readingProgress(manga);
  const { unread, percent: progress } = reading;
  const nextChapter = chapters[manga.currentIndex + 1] ?? chapters.at(-1);

  const handleChapterClick = (url: string) => {
    window.open(url, '_blank');
  };

  const scrollToChapter = (url: string | undefined) => centerInList(listRef.current, url);

  /** Show a chapter in the list (switching to the Chapters tab if needed) and flash it. */
  const jumpToChapter = (index: number) => {
    const url = chapters[index]?.url;
    if (!url) return;
    setFlashIndex(index);
    if (layout === 'banner' && tab !== 1) {
      pendingJumpRef.current = url;
      setTab(1);
    } else {
      scrollToChapter(url);
    }
  };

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

  const displayTitle = manga.userTitle ? manga.userTitle : manga.mangaName;
  const coverUrl = coverUrlFor(manga);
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
          {reading.current ?? '—'}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          of {reading.latest ?? '—'}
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
      <LinkedSources manga={manga} onSwitched={onUnsetManga} />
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

  // Furthest-ahead friends first.
  const sortedFriends = [...(friends.data ?? [])].sort((a, b) => b.currentIndex - a.currentIndex);
  const friendAvatarUrl = (friend: { userID: string; avatarUrl: string }) =>
    friend.avatarUrl ?? `https://api.dicebear.com/7.x/thumbs/svg?seed=${friend.userID}`;

  const friendsRow =
    friendCount > 0 ? (
      <Box sx={{ mb: 1.5 }}>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 0.75 }}>
          {friendCount === 1 ? '1 friend reading' : `${friendCount} friends reading`}
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {sortedFriends.map((friend) => {
            const chapterText = manga.chapterTextList[friend.currentIndex];
            const elsewhere = friend.otherSite ? siteForUrl(friend.urlBase).name : null;
            // On another site, show their own chapter number; the jump goes to the match here
            const shownChap = elsewhere ? friend.currentChap : chapterText;
            const tooltip = !chapterText
              ? elsewhere && shownChap
                ? `Reading on ${elsewhere}; that chapter isn't on ${site.name} yet`
                : 'Not started yet'
              : elsewhere
                ? `Reading on ${elsewhere}. Jump to the matching chapter here`
                : 'Jump to their chapter';
            return (
              <Tooltip key={friend.userID} title={tooltip}>
                <Chip
                  avatar={<Avatar alt={friend.userName} src={friendAvatarUrl(friend)} />}
                  label={
                    <>
                      {friend.userName}
                      <Box component="span" sx={{ color: 'text.secondary', ml: 0.75 }}>
                        {shownChap ? `Ch. ${shownChap}` : '—'}
                        {elsewhere && ` · ${elsewhere}`}
                      </Box>
                    </>
                  }
                  variant="outlined"
                  onClick={chapterText ? () => jumpToChapter(friend.currentIndex) : undefined}
                />
              </Tooltip>
            );
          })}
        </Box>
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
        <Button size="small" onClick={() => scrollToChapter(chapters[0]?.url)}>
          First
        </Button>
      </Box>
      {friendsRow}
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
              sx={{
                borderRadius: 1,
                gap: 1,
                transition: 'background-color 0.4s ease',
                ...(flashIndex === chapter.key && {
                  bgcolor: 'action.focus',
                  outline: '2px solid',
                  outlineColor: 'primary.main',
                  outlineOffset: -2,
                }),
              }}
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
        {/* Zero-height sticky row: the button floats at the bottom of whatever is scrolling. */}
        <Box
          component="li"
          aria-hidden={!showBackToTop}
          sx={{ position: 'sticky', bottom: 8, height: 0, listStyle: 'none', zIndex: 1 }}
        >
          <Zoom in={showBackToTop}>
            <Fab
              variant="extended"
              size="small"
              color="primary"
              aria-label="Back to top"
              onClick={() => {
                const list = listRef.current;
                if (list) scrollParentOf(list)?.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              sx={{
                position: 'absolute',
                left: '50%',
                bottom: 0,
                translate: '-50% 0',
                height: 30,
                minHeight: 30,
                px: 1.5,
                gap: 0.5,
                opacity: 0.9,
                boxShadow: 3,
              }}
            >
              <KeyboardArrowUpIcon fontSize="small" />
              Top
            </Fab>
          </Zoom>
        </Box>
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
      // Extends under the tabs (pb/-mb = tab height) so they sit on the banner's fade.
      <Box sx={{ position: 'relative', overflow: 'hidden', pb: '49px', mb: '-49px' }}>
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
          {cover({ xs: 120, sm: 180 })}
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
      </Box>
    );

    const header = (
      <>
        {banner}
        <div ref={tabsSentinelRef} />
        <Tabs
          value={tab}
          onChange={(_, v) => setTab(v)}
          sx={{
            position: 'sticky',
            top: 0,
            zIndex: 2,
            px: 2,
            pr: 8, // keep clear of the close button once stuck
            borderBottom: 1,
            borderColor: 'divider',
            transition: 'background-color 0.2s ease',
            ...(tabsStuck
              ? { bgcolor: 'background.paper', backgroundImage: 'var(--Paper-overlay)' }
              : { bgcolor: 'transparent' }),
          }}
        >
          <Tab label="Overview" />
          <Tab label={`Chapters (${chapters.length})`} />
        </Tabs>
      </>
    );

    return (
      <AppDialog
        open={open}
        onClose={onUnsetManga}
        maxWidth="md"
        title={displayTitle}
        header={header}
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
              <InfoStat label="Read" value={reading.read} />
              <InfoStat label="Chapters" value={chapters.length} />
              <InfoStat label="Unread" value={unread} />
              <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
                <InfoStat label="Friends" value={friendCount} />
                {friendCount > 0 && (
                  <AvatarGroup
                    max={4}
                    sx={{
                      ml: 'auto',
                      '& .MuiAvatar-root': { width: 28, height: 28, fontSize: 12 },
                    }}
                  >
                    {sortedFriends.map((friend) => {
                      const chapterText = manga.chapterTextList[friend.currentIndex];
                      return (
                        <Tooltip
                          key={friend.userID}
                          title={`${friend.userName} · ${chapterText ? `Ch. ${chapterText}` : 'Not started'}`}
                        >
                          <Avatar
                            component="button"
                            alt={friend.userName}
                            src={friendAvatarUrl(friend)}
                            onClick={() =>
                              chapterText ? jumpToChapter(friend.currentIndex) : setTab(1)
                            }
                            sx={{ p: 0, cursor: 'pointer' }}
                          />
                        </Tooltip>
                      );
                    })}
                  </AvatarGroup>
                )}
              </Box>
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
          {cover({ xs: 180, sm: 230 })}
        </Box>

        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {progressBlock}
          {continueButton}
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', '& > *': { flex: '1 1 140px' } }}>
            {secondaryButtons}
          </Box>
          {descriptionBlock}
          {detailsBlock}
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
