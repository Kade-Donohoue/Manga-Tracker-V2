import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-toastify';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import NorthEastIcon from '@mui/icons-material/NorthEast';
import CheckIcon from '@mui/icons-material/Check';
import { alpha } from '@mui/material/styles';
import { fetchPath } from '../../vars';
import { finishToast } from '../../notify';
import { siteForUrl } from '../../supportedSites';
import { mangaDetails } from '../../types';

export interface LinkedSource {
  mangaId: string;
  mangaName: string;
  source: string;
  urlBase: string;
  latestChapter: string | null;
  chapterCount: number;
  updateTime: string;
  /** The user also has this one in their list */
  tracked: boolean;
  /** Where the user's place lands on this site (-1: before its first chapter) */
  mappedIndex: number | null;
  mappedChap: string | null;
  readUrl: string | null;
}

export interface TrackerLink {
  site: string;
  label: string;
  id: string;
  url: string;
}

const fetchLinkedSources = async (
  mangaId: string
): Promise<{ sources: LinkedSource[]; trackers: TrackerLink[] }> => {
  const response = await fetch(`${fetchPath}/api/data/pull/linkedSources`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mangaId }),
  });
  if (!response.ok) throw new Error('Failed to load other sites');
  return response.json();
};

/** One site's row in the Sources list; `target` is set for every site but the current one */
type SourceRow = {
  key: string;
  siteName: string;
  href: string | null;
  place: string | null;
  latest: string | null;
  tracked?: boolean;
  target?: LinkedSource;
};

/**
 * "Sources" and "Trackers" rows for the details list (a <dl>): every site the series is on, the
 * one it's read on marked, with the user's place and the latest chapter on each and a switch to
 * any other; then its MyAnimeList/AniList/... pages.
 */
export default function LinkedSources({
  manga,
  onSwitched,
}: {
  manga: mangaDetails;
  /** The manga left the list (replaced by the other site's); close whatever shows it */
  onSwitched: () => void;
}) {
  const queryClient = useQueryClient();
  const [switching, setSwitching] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ['linkedSources', manga.mangaId],
    queryFn: () => fetchLinkedSources(manga.mangaId),
    staleTime: 1000 * 60 * 10,
  });

  const sources = data?.sources ?? [];
  // A MangaDex manga's own MangaDex page is just its source link again
  const trackers = (data?.trackers ?? []).filter(
    (t) => !(t.site === 'md' && manga.source === 'mangadex')
  );

  const switchTo = async (target: LinkedSource) => {
    const siteName = siteForUrl(target.urlBase).name;
    setSwitching(target.mangaId);
    const notif = toast.loading(`Switching to ${siteName}…`);
    try {
      const resp = await fetch(`${fetchPath}/api/data/update/switchSource`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fromMangaId: manga.mangaId, toMangaId: target.mangaId }),
      });
      const body = (await resp.json().catch(() => ({}))) as { message?: string };
      if (!resp.ok) return finishToast(notif, 'error', body.message || 'Could not switch sites');
      queryClient.invalidateQueries({ queryKey: ['userManga'] });
      queryClient.invalidateQueries({ queryKey: ['linkedSources'] });
      onSwitched();
      finishToast(notif, 'success', `Now reading on ${siteName}`);
    } catch {
      finishToast(notif, 'error', 'Could not switch sites');
    } finally {
      setSwitching(null);
    }
  };

  const started = manga.currentIndex >= 0;
  const currentChap = started ? manga.chapterTextList[manga.currentIndex] : null;
  const rows: SourceRow[] = [
    {
      key: manga.mangaId,
      siteName: siteForUrl(manga.urlBase).name,
      href: manga.slugList.length
        ? manga.urlBase + manga.slugList[Math.max(0, manga.currentIndex)]
        : null,
      place: currentChap ? `You're on Ch. ${currentChap}` : 'Not started',
      latest: manga.chapterTextList.at(-1) || null,
    },
    ...sources.map((s) => ({
      key: s.mangaId,
      siteName: siteForUrl(s.urlBase).name,
      href: s.readUrl,
      place:
        s.mappedIndex === null
          ? null
          : s.mappedChap
            ? `Your place: Ch. ${s.mappedChap}`
            : started
              ? "Doesn't have your chapter yet"
              : 'Not started',
      latest: s.latestChapter,
      tracked: s.tracked,
      target: s,
    })),
  ];

  return (
    <>
      <dt>{rows.length > 1 ? 'Sources' : 'Source'}</dt>
      <dd>
        <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 0.75 }}>
          {rows.map((row) => (
            <Box
              component="li"
              key={row.key}
              sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}
            >
              <Box sx={{ minWidth: 0, flex: 1 }}>
                {row.href ? (
                  <Link
                    href={row.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    underline="hover"
                    sx={{ fontWeight: row.target ? undefined : 600 }}
                  >
                    {row.siteName}
                  </Link>
                ) : (
                  row.siteName
                )}
                <Typography variant="caption" color="text.secondary" component="div">
                  {[
                    row.place,
                    row.latest ? `Latest Ch. ${row.latest}` : null,
                    row.tracked ? 'Also in your list' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Typography>
              </Box>
              {row.target ? (
                <Tooltip
                  title={
                    row.tracked
                      ? `Keep only the ${row.siteName} entry, at whichever place is further`
                      : `Read this on ${row.siteName} instead, keeping your place, category and title`
                  }
                >
                  <span>
                    <Button
                      size="small"
                      startIcon={<SwapHorizIcon />}
                      disabled={switching !== null}
                      onClick={() => switchTo(row.target!)}
                    >
                      Switch
                    </Button>
                  </span>
                </Tooltip>
              ) : (
                // Only worth marking when there's another site to tell it apart from
                rows.length > 1 && (
                  <Box
                    component="span"
                    sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 0.5,
                      px: 1,
                      height: 24,
                      borderRadius: 999,
                      typography: 'caption',
                      fontWeight: 600,
                      color: 'primary.main',
                      bgcolor: (theme) => alpha(theme.palette.primary.main, 0.12),
                    }}
                  >
                    <CheckIcon sx={{ fontSize: 14 }} />
                    Reading here
                  </Box>
                )
              )}
            </Box>
          ))}
        </Box>
      </dd>
      {trackers.length > 0 && (
        <>
          <dt>Trackers</dt>
          <dd>
            <TrackerLinks trackers={trackers} />
          </dd>
        </>
      )}
    </>
  );
}

/** Each tracker's short mark and brand color, for the badge on its link */
const TRACKER_BADGES: Record<string, { mark: string; color: string }> = {
  mal: { mark: 'MAL', color: '#2e51a2' },
  al: { mark: 'AL', color: '#02a9ff' },
  mu: { mark: 'MU', color: '#f28c28' },
  md: { mark: 'MD', color: '#ff6740' },
  mb: { mark: 'MB', color: '#8b5cf6' },
  kt: { mark: 'K', color: '#f75239' },
};

/** Compact links to the series' tracker pages, sized to sit in the details list */
function TrackerLinks({ trackers }: { trackers: TrackerLink[] }) {
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
      {trackers.map((t) => {
        const badge = TRACKER_BADGES[t.site] ?? { mark: t.label.slice(0, 2), color: '#64748b' };
        return (
          <Box
            key={t.site}
            component="a"
            href={t.url}
            target="_blank"
            rel="noopener noreferrer"
            title={`Open on ${t.label}`}
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.75,
              height: 26,
              pl: 0.5,
              pr: 0.75,
              borderRadius: 1,
              border: 1,
              borderColor: 'divider',
              color: 'text.primary',
              typography: 'body2',
              fontSize: '0.8125rem',
              lineHeight: 1,
              textDecoration: 'none',
              transition: 'background-color 0.15s, border-color 0.15s',
              '& .tracker-arrow': { opacity: 0.45, transition: 'opacity 0.15s' },
              '&:hover, &:focus-visible': {
                borderColor: alpha(badge.color, 0.6),
                bgcolor: alpha(badge.color, 0.1),
                '& .tracker-arrow': { opacity: 0.9 },
              },
              '&:focus-visible': { outline: 2, outlineColor: badge.color, outlineOffset: 1 },
            }}
          >
            <Box
              component="span"
              aria-hidden
              sx={{
                minWidth: 18,
                height: 18,
                px: 0.375,
                borderRadius: 0.75,
                bgcolor: badge.color,
                color: '#fff',
                fontSize: '0.5625rem',
                fontWeight: 800,
                letterSpacing: '0.02em',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              {badge.mark}
            </Box>
            {t.label}
            <NorthEastIcon className="tracker-arrow" sx={{ fontSize: 12 }} />
          </Box>
        );
      })}
    </Box>
  );
}
