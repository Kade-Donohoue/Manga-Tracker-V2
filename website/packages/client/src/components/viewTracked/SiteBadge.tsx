import React from 'react';
import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { siteForUrl } from '../../supportedSites';
import { mangaDetails } from '../../types';

/**
 * A site's favicon in a small round avatar; its short colored mark (e.g. "MF") stands in when
 * there's no icon for the site or it fails to load.
 */
export function SiteMark({ urlBase, size = 16 }: { urlBase: string; size?: number }) {
  const site = siteForUrl(urlBase);
  return (
    <Avatar
      src={site.icon ? `${import.meta.env.BASE_URL}${site.icon}` : undefined}
      alt=""
      aria-hidden
      slotProps={{ img: { draggable: false } }}
      sx={{ width: size, height: size, bgcolor: 'transparent', flexShrink: 0 }}
    >
      <Box
        component="span"
        sx={{
          width: '100%',
          height: '100%',
          display: 'grid',
          placeItems: 'center',
          bgcolor: site.color,
          color: '#fff',
          // Three letters need a smaller size to fit the circle
          fontSize: size * (site.mark.length > 2 ? 0.36 : 0.46),
          fontWeight: 800,
          lineHeight: 1,
        }}
      >
        {site.mark}
      </Box>
    </Avatar>
  );
}

const formatChapter = (n: number) => String(Number.isInteger(n) ? n : Math.round(n * 10) / 10);

/**
 * The site a card's manga is read on, plus how many other sites have it ("+2"). Hovering lists
 * them with their latest chapter; a dot marks when one of them is further along than this site.
 */
export default function SiteBadge({
  manga,
  current,
  latest,
}: {
  manga: mangaDetails;
  /** Chapter label the reader is on, and the last one on this site */
  current: string | null;
  latest: string | null;
}) {
  const site = siteForUrl(manga.urlBase);
  const others = manga.otherSources ?? [];
  const mine = manga.latestChapter ?? parseFloat(latest ?? '');

  const rows = others
    .map((o) => {
      const ahead =
        o.latestChapter !== null && Number.isFinite(mine) ? o.latestChapter - mine : null;
      return {
        ...o,
        name: siteForUrl(o.urlBase).name,
        ahead: ahead !== null && ahead > 0 ? ahead : 0,
      };
    })
    .sort((a, b) => (b.latestChapter ?? -1) - (a.latestChapter ?? -1));
  const anyAhead = rows.some((r) => r.ahead > 0);

  const tooltip = (
    <Box sx={{ py: 0.25 }}>
      <Typography variant="caption" component="div" sx={{ fontWeight: 600 }}>
        Reading on {site.name}
        {current ? ` · Ch. ${current}` : ''}
        {latest ? ` of ${latest}` : ''}
      </Typography>
      {rows.length > 0 && (
        <>
          <Typography variant="caption" component="div" sx={{ opacity: 0.7, mt: 0.5 }}>
            Also on
          </Typography>
          {rows.map((r, i) => (
            <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 0.25 }}>
              <SiteMark urlBase={r.urlBase} size={14} />
              <Typography variant="caption" sx={{ flex: 1 }}>
                {r.name}
              </Typography>
              <Typography variant="caption" sx={{ opacity: 0.8 }}>
                {r.latestChapter !== null ? `latest ${formatChapter(r.latestChapter)}` : ''}
              </Typography>
              {r.ahead > 0 && (
                <Typography variant="caption" sx={{ color: 'success.light', fontWeight: 700 }}>
                  +{formatChapter(r.ahead)}
                </Typography>
              )}
            </Box>
          ))}
        </>
      )}
    </Box>
  );

  const label =
    `Read on ${site.name}` +
    (rows.length ? `, also on ${rows.map((r) => r.name).join(', ')}` : '') +
    (anyAhead ? '; another site has newer chapters' : '');

  return (
    <Tooltip title={tooltip} placement="top" arrow describeChild>
      <Box
        component="span"
        aria-label={label}
        sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.375, flexShrink: 0 }}
      >
        <SiteMark urlBase={manga.urlBase} />
        {rows.length > 0 && (
          <Box
            component="span"
            sx={{
              position: 'relative',
              fontSize: '0.65rem',
              fontWeight: 700,
              opacity: 0.85,
              pr: anyAhead ? 0.75 : 0,
            }}
          >
            +{rows.length}
            {anyAhead && (
              <Box
                component="span"
                sx={{
                  position: 'absolute',
                  top: -1,
                  right: 0,
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  bgcolor: 'success.light',
                  boxShadow: '0 0 0 1.5px rgba(0,0,0,0.6)',
                }}
              />
            )}
          </Box>
        )}
      </Box>
    </Tooltip>
  );
}
