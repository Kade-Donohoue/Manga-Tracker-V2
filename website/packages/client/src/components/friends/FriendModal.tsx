import React, { useState } from 'react';

import { friend, mangaDetails } from '../../types'; // Update path if needed
import { fetchPath } from '../../vars';
import { toast } from 'react-toastify';
import { finishToast } from '../../notify';
import { siteForUrl } from '../../supportedSites';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserStatCards, UserStats } from '../statcard';
import AddTrackedManga from '../AddTrackedManga';
import { HighlightGrid, HighlightTile } from '../stats/charts';

import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Skeleton from '@mui/material/Skeleton';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import AppDialog from '../AppDialog';
import { FriendAvatar } from './FriendCardShell';
import Typography from '@mui/material/Typography';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Card from '@mui/material/Card';
import CardActionArea from '@mui/material/CardActionArea';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartmentOutlined';
import EmojiEventsIcon from '@mui/icons-material/EmojiEventsOutlined';

interface friendModalProps {
  open: boolean;
  onCloseFriend: () => void;
  friend: friend | undefined;
}

type friendManga = {
  id: number;
  mangaName: string;
  status: string;
  mangaId: string;
  urlBase: string;
  slugList: string[];
  chapterTextList: string[];
  /** Received only: the user already reads this series, maybe on another site (newer servers) */
  alreadyTracking?: {
    mangaId: string;
    source: string;
    urlBase: string;
    currentChap: string;
  } | null;
};
type friendData = {
  recomendations: {
    received: friendManga[];
    sent: friendManga[];
  };
  stats: UserStats;
  /** Missing from older servers. */
  streaks?: { currentStreak: number; longestStreak: number };
};

const fetchFriendsData = async (friendId: string): Promise<friendData> => {
  if (!friendId)
    return {
      recomendations: { received: [], sent: [] },
      stats: { readChapters: 0, trackedChapters: 0, readThisMonth: 0, averagePerDay: 0 },
    };
  const response = await fetch(`${fetchPath}/api/friends/getFriendDetails`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      friendId: friendId,
      // The friend's streak is counted in the viewer's days
      tzOffset: new Date().getTimezoneOffset(),
    }),
  });

  if (!response.ok) {
    // toast.error('Unable to get Friend');
    throw new Error('Failed to fetch Friend');
  }
  const results = (await response.json()) as { message: string; data: friendData };

  return results.data;
};

/** `undefined` while loading, `null` when the server didn't send streaks. */
const streakValue = (days: number | null | undefined) =>
  days === undefined ? (
    <Skeleton variant="text" width={80} />
  ) : days === null ? (
    '—'
  ) : (
    `${days} ${days === 1 ? 'day' : 'days'}`
  );

const FriendModal: React.FC<friendModalProps> = ({ open, onCloseFriend, friend }) => {
  const queryClient = useQueryClient();

  const {
    data: friendData,
    isLoading,
    isError,
  } = useQuery<friendData, Error>({
    queryKey: ['friend', friend ? friend.userID : null],
    queryFn: () => fetchFriendsData(friend ? friend?.userID : ''),
    meta: {
      errorMessage: 'Failed to gets friends Data!',
    },
    staleTime: 1000 * 60,
    gcTime: Infinity,
    retry: 2,
    retryDelay: 250,
  });

  const updateStatus = async (recId: number | undefined, friendId: string, newStatus: string) => {
    handleMenuCloseRec();
    const notif = toast.loading('Updating!');

    if (!recId) {
      return finishToast(notif, 'error', 'No Manga Selected!');
    }

    try {
      const reply = await fetch(`${fetchPath}/api/friends/updateRecomendedStatus`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requestId: recId,
          newStatus: newStatus,
        }),
      });

      if (reply.ok) {
        queryClient.invalidateQueries({ queryKey: ['friend', friendId] });

        const replyBody: { message: string } = await reply.json();

        finishToast(notif, 'success', replyBody.message);
      } else {
        const data: { message: string; url?: string } = await reply.json();
        finishToast(notif, 'error', data.message || 'Failed to update Manga.');
      }
    } catch (err) {
      console.error(err);
      finishToast(notif, 'error', 'An Unknown Error has Occurred');
    }
  };

  const [menuAnchorRec, setMenuAnchorRec] = useState<null | HTMLElement>(null);
  const [selectedManga, setSelectedManga] = useState<null | friendManga>(null);
  const [menuAnchorSent, setMenuAnchorSent] = useState<null | HTMLElement>(null);

  const [addModalOpen, setAddModalOpen] = useState<boolean>(false);
  const [recTab, setRecTab] = useState(0);

  const handleMenuOpenRec = (event: React.MouseEvent<HTMLElement>, manga: friendManga) => {
    event.preventDefault();
    event.stopPropagation();
    setMenuAnchorRec(event.currentTarget);
    setSelectedManga(manga);
  };
  const handleMenuCloseRec = () => setMenuAnchorRec(null);

  const handleMenuOpenSent = (event: React.MouseEvent<HTMLElement>, manga: friendManga) => {
    event.preventDefault();
    event.stopPropagation();
    setMenuAnchorSent(event.currentTarget);
    setSelectedManga(manga);
  };
  const handleMenuCloseSent = () => setMenuAnchorSent(null);

  const received = friendData?.recomendations?.received ?? [];
  const sent = friendData?.recomendations?.sent ?? [];
  const since = friend?.respondedAt
    ? new Date(friend.respondedAt.replace(' ', 'T') + 'Z').toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null;

  const openManga = (manga: friendManga) =>
    window.open(`${manga.urlBase}${manga.slugList[0]}`, '_blank');

  return (
    <AppDialog
      open={open}
      onClose={onCloseFriend}
      maxWidth="md"
      title={
        <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <FriendAvatar name={friend?.userName ?? ''} src={friend?.imageURL} size={40} />
          <Box component="span" sx={{ minWidth: 0 }}>
            <Box component="span" sx={{ display: 'block' }}>
              {friend?.userName}
            </Box>
            {since && (
              <Typography component="span" variant="body2" color="text.secondary">
                Friends since {since}
              </Typography>
            )}
          </Box>
        </Box>
      }
      actions={<Button onClick={onCloseFriend}>Close</Button>}
    >
      {isError ? (
        <Typography color="text.secondary">Couldn't load this friend's details.</Typography>
      ) : (
        <>
          <section>
            <Typography variant="h6" component="h3" sx={{ mb: 1.5 }}>
              Stats
            </Typography>
            <UserStatCards stats={isLoading ? null : friendData?.stats} />
            <Box sx={{ mt: 1.5 }}>
              <HighlightGrid>
                <HighlightTile
                  icon={<LocalFireDepartmentIcon />}
                  label="Current streak"
                  value={streakValue(
                    isLoading ? undefined : (friendData?.streaks?.currentStreak ?? null)
                  )}
                  detail="Days in a row reading"
                />
                <HighlightTile
                  icon={<EmojiEventsIcon />}
                  label="Longest streak"
                  value={streakValue(
                    isLoading ? undefined : (friendData?.streaks?.longestStreak ?? null)
                  )}
                  detail="Their personal best"
                />
              </HighlightGrid>
            </Box>
          </section>

          <section>
            <Typography variant="h6" component="h3" sx={{ mb: 1 }}>
              Recommendations
            </Typography>
            <Tabs
              value={recTab}
              onChange={(_, v) => setRecTab(v)}
              sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
            >
              <Tab label={`To you (${received.length})`} />
              <Tab label={`From you (${sent.length})`} />
            </Tabs>

            {isLoading ? (
              <Box sx={recGridSx}>
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton
                    key={i}
                    variant="rectangular"
                    sx={{ aspectRatio: '2 / 3', height: 'auto' }}
                  />
                ))}
              </Box>
            ) : recTab === 0 ? (
              received.length > 0 ? (
                <Box sx={recGridSx}>
                  {received.map((manga) => (
                    <RecCard
                      key={manga.mangaId}
                      manga={manga}
                      subtitle={
                        manga.alreadyTracking
                          ? `In your list · ${siteForUrl(manga.alreadyTracking.urlBase).name}` +
                            (manga.alreadyTracking.currentChap
                              ? ` · Ch. ${manga.alreadyTracking.currentChap}`
                              : '')
                          : `${manga.chapterTextList.length} chapters`
                      }
                      onOpen={() => openManga(manga)}
                      onMenu={(e) => handleMenuOpenRec(e, manga)}
                      primaryAction={
                        // Already reading it: nothing to add, so just clear it (counts as accepted)
                        manga.alreadyTracking ? (
                          <Button
                            size="small"
                            variant="outlined"
                            fullWidth
                            onClick={() =>
                              updateStatus(manga.id, friend ? friend.userID : '', 'accepted')
                            }
                          >
                            Dismiss
                          </Button>
                        ) : (
                          <Button
                            size="small"
                            variant="contained"
                            fullWidth
                            onClick={() => {
                              setSelectedManga(manga);
                              setAddModalOpen(true);
                            }}
                          >
                            Track
                          </Button>
                        )
                      }
                    />
                  ))}
                </Box>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  {friend?.userName} hasn't recommended anything to you yet.
                </Typography>
              )
            ) : sent.length > 0 ? (
              <Box sx={recGridSx}>
                {sent.map((manga) => (
                  <RecCard
                    key={manga.mangaId}
                    manga={manga}
                    subtitle={
                      <Chip
                        size="small"
                        label={manga.status}
                        variant="outlined"
                        sx={{ height: 20, fontSize: '0.7rem', textTransform: 'capitalize' }}
                      />
                    }
                    onOpen={() => openManga(manga)}
                    onMenu={(e) => handleMenuOpenSent(e, manga)}
                  />
                ))}
              </Box>
            ) : (
              <Typography variant="body2" color="text.secondary">
                You haven't recommended anything to {friend?.userName} yet. Use Recommend from a
                series in your library.
              </Typography>
            )}
          </section>
        </>
      )}

      {/* Action menu: received */}
      <Menu anchorEl={menuAnchorRec} open={Boolean(menuAnchorRec)} onClose={handleMenuCloseRec}>
        <MenuItem
          onClick={() => {
            setAddModalOpen(true);
            handleMenuCloseRec();
          }}
        >
          Start tracking
        </MenuItem>
        <MenuItem
          onClick={() => {
            updateStatus(selectedManga?.id, friend ? friend.userID : '', 'ignored');
          }}
        >
          Ignore
        </MenuItem>
      </Menu>
      {/* Action menu: sent */}
      <Menu anchorEl={menuAnchorSent} open={Boolean(menuAnchorSent)} onClose={handleMenuCloseSent}>
        <MenuItem
          onClick={() => {
            updateStatus(selectedManga?.id, friend ? friend.userID : '', 'canceled');
          }}
          sx={{ color: 'error.main' }}
        >
          Cancel recommendation
        </MenuItem>
      </Menu>

      <AddTrackedManga
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        manga={selectedManga}
        friendId={friend ? friend?.userID : ''}
      />
    </AppDialog>
  );
};

const recGridSx = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
  gap: 1.5,
} as const;

function RecCard({
  manga,
  subtitle,
  onOpen,
  onMenu,
  primaryAction,
}: {
  manga: friendManga;
  subtitle: React.ReactNode;
  onOpen: () => void;
  onMenu: (e: React.MouseEvent<HTMLElement>) => void;
  primaryAction?: React.ReactNode;
}) {
  return (
    <Card
      onContextMenu={onMenu}
      sx={{ position: 'relative', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
    >
      <CardActionArea onClick={onOpen} sx={{ display: 'block' }}>
        <Box sx={{ aspectRatio: '2 / 3', bgcolor: 'background.raised' }}>
          <Box
            component="img"
            src={`${import.meta.env.VITE_IMG_URL}/${manga.mangaId}/0`}
            alt={manga.mangaName}
            loading="lazy"
            sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src =
                `${import.meta.env.VITE_IMG_URL}/mangaNotFoundImage.png`;
            }}
          />
        </Box>
        <Box sx={{ p: 1.25, pr: 4.5 }}>
          <Typography
            variant="body2"
            title={manga.mangaName}
            sx={{
              fontWeight: 600,
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              minHeight: '2.6em',
              lineHeight: 1.3,
            }}
          >
            {manga.mangaName}
          </Typography>
          <Box sx={{ mt: 0.5, color: 'text.secondary', typography: 'caption' }}>{subtitle}</Box>
        </Box>
      </CardActionArea>
      <IconButton
        size="small"
        aria-label="More actions"
        onClick={onMenu}
        sx={{ position: 'absolute', right: 4, bottom: primaryAction ? 52 : 6 }}
      >
        <MoreVertIcon fontSize="small" />
      </IconButton>
      {primaryAction && <Box sx={{ px: 1.25, pb: 1.25 }}>{primaryAction}</Box>}
    </Card>
  );
}

export default FriendModal;
