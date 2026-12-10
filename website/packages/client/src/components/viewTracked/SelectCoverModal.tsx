import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import CircularProgress from '@mui/material/CircularProgress';
import Typography from '@mui/material/Typography';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import AppDialog from '../AppDialog';
import { finishToast } from '../../notify';
import { fetchPath } from '../../vars';
import { siteForUrl } from '../../supportedSites';
import { mangaDetails } from '../../types';
import { SiteMark } from './SiteBadge';

interface SelectCoverModalProps {
  open: boolean;
  onClose: () => void;
  mangaInfo: Map<string, mangaDetails> | undefined;
  mangaId: string;
}

/** One site's covers for the series (src/routes/api/data/pull.routes.ts /seriesCovers) */
interface CoverSource {
  mangaId: string;
  source: string;
  urlBase: string;
  /** The entry in the user's list (the others are the same series on other sites) */
  current: boolean;
  covers: number[];
}

type Pick = { mangaId: string; index: number };

const fetchSeriesCovers = async (mangaId: string): Promise<CoverSource[]> => {
  const resp = await fetch(`${fetchPath}/api/data/pull/seriesCovers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mangaId }),
  });
  if (!resp.ok) throw new Error('Could not load covers');
  return ((await resp.json()) as { sources: CoverSource[] }).sources;
};

const imgUrl = (mangaId: string, index: number) =>
  `${import.meta.env.VITE_IMG_URL}/${mangaId}/${index}`;

/**
 * Pick the cover shown for a manga: any of its own, or one from the same series on another site
 * (some sites have every volume cover, others only one).
 */
export default function SelectCoverModal({
  open,
  onClose,
  mangaInfo,
  mangaId,
}: SelectCoverModalProps) {
  const queryClient = useQueryClient();
  const manga = mangaInfo?.get(mangaId);

  const savedPick: Pick | null =
    manga && manga.userCoverIndex >= 0
      ? { mangaId: manga.coverMangaId || manga.mangaId, index: manga.userCoverIndex }
      : null;
  const [selected, setSelected] = useState<Pick | null>(savedPick);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setSelected(savedPick);
    // Reset to what's saved each time it opens, or the manga changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mangaId, manga?.userCoverIndex, manga?.coverMangaId]);

  const {
    data: sources,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ['seriesCovers', mangaId],
    queryFn: () => fetchSeriesCovers(mangaId),
    enabled: open && !!mangaId,
    staleTime: 1000 * 60 * 5,
  });

  if (!mangaInfo || !manga) return null;

  // This entry first, then the sites with the most covers to pick from
  const ordered = [...(sources ?? [])].sort(
    (a, b) => Number(b.current) - Number(a.current) || b.covers.length - a.covers.length
  );
  const fromOtherSites = ordered.some((s) => !s.current);

  async function save(pick: Pick | null) {
    setSaving(true);
    const notif = toast.loading('Setting cover…');
    try {
      const reply = await fetch(`${fetchPath}/api/data/update/userCover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mangaId,
          newIndex: pick ? pick.index : -1,
          ...(pick && { coverMangaId: pick.mangaId }),
        }),
      });
      const body = (await reply.json().catch(() => ({}))) as { message?: string };
      if (!reply.ok) {
        finishToast(notif, 'error', body.message || 'Could not set the cover');
        return;
      }
      finishToast(notif, 'success', pick ? 'Cover set' : 'Back to the default cover');
      queryClient.invalidateQueries({ queryKey: ['userManga'] });
      onClose();
    } catch {
      finishToast(notif, 'error', 'Could not set the cover');
    } finally {
      setSaving(false);
    }
  }

  const unchanged =
    selected?.mangaId === savedPick?.mangaId && selected?.index === savedPick?.index;

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title="Choose a cover"
      subtitle={
        fromOtherSites
          ? `${manga.userTitle || manga.mangaName} · from any site it's on`
          : manga.userTitle || manga.mangaName
      }
      maxWidth="lg"
      dividers
      actions={
        <>
          <Button
            color="inherit"
            onClick={() => save(null)}
            disabled={saving || !savedPick}
            sx={{ mr: 'auto' }}
          >
            Reset to default
          </Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() => save(selected)}
            disabled={saving || !selected || unchanged}
          >
            Set cover
          </Button>
        </>
      }
    >
      {isLoading && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress size={24} />
        </Box>
      )}
      {isError && (
        <Typography color="error" sx={{ py: 2 }}>
          Couldn't load the covers. Try again in a moment.
        </Typography>
      )}
      {ordered.map((source) => {
        const site = siteForUrl(source.urlBase);
        return (
          <Box key={source.mangaId} component="section" sx={{ py: 1.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
              <SiteMark urlBase={source.urlBase} size={20} />
              <Typography variant="subtitle2" component="h3">
                {site.name}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {source.covers.length === 1 ? '1 cover' : `${source.covers.length} covers`}
                {source.current && fromOtherSites ? ' · the site you read on' : ''}
              </Typography>
            </Box>
            {source.covers.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No covers saved from {site.name} yet.
              </Typography>
            ) : (
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
                  gap: 2,
                }}
              >
                {source.covers.map((index) => {
                  const isSelected =
                    selected?.mangaId === source.mangaId && selected.index === index;
                  return (
                    <ButtonBase
                      key={index}
                      onClick={() =>
                        setSelected(isSelected ? null : { mangaId: source.mangaId, index })
                      }
                      aria-pressed={isSelected}
                      aria-label={`${site.name} cover ${index + 1}`}
                      sx={{
                        position: 'relative',
                        borderRadius: 1,
                        overflow: 'hidden',
                        aspectRatio: '2 / 3',
                        bgcolor: 'background.raised',
                        outline: (t) =>
                          isSelected ? `3px solid ${t.palette.primary.main}` : 'none',
                        outlineOffset: 2,
                        transition: 'opacity 0.15s ease-in-out',
                        '&:hover': { opacity: 0.85 },
                      }}
                    >
                      <Box
                        component="img"
                        src={imgUrl(source.mangaId, index)}
                        alt=""
                        loading="lazy"
                        sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      />
                      {isSelected && (
                        <CheckCircleIcon
                          color="primary"
                          sx={{
                            position: 'absolute',
                            top: 6,
                            right: 6,
                            bgcolor: 'background.paper',
                            borderRadius: '50%',
                          }}
                        />
                      )}
                    </ButtonBase>
                  );
                })}
              </Box>
            )}
          </Box>
        );
      })}
    </AppDialog>
  );
}
