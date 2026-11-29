import React, { useRef, useState, useMemo, useEffect } from 'react';
import Fuse from 'fuse.js';
import { dropdownOption, mangaDetails } from '../../types';

import { useUserManga } from '../../hooks/useUserManga';
import { useScrollHandler } from '../../hooks/useScrollHandler';

import { checkFilter } from '../../utils';
import { fetchPath } from '../../vars';
import { siteNameForUrl } from '../../supportedSites';

import SkeletonCard from '../../components/viewTracked/skeletonCard';
import ModalManager from '../../components/viewTracked/modalManager';
import MangaControls, { sortOptions } from '../../components/viewTracked/mangaControls';
import SeriesCard from '../../components/viewTracked/SeriesCard';
import NextRefresh from '../../components/viewTracked/NextRefresh';
import MangaContextMenu from '../../components/viewTracked/MangaContextMenu';
import { useUserCategories } from '../../hooks/useUserCategories';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardActionArea from '@mui/material/CardActionArea';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import Slide from '@mui/material/Slide';
import SpeedDial from '@mui/material/SpeedDial';
import SpeedDialAction from '@mui/material/SpeedDialAction';
import SpeedDialIcon from '@mui/material/SpeedDialIcon';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';

import AddCircleOutlinedIcon from '@mui/icons-material/AddCircleOutlined';
import AddIcon from '@mui/icons-material/Add';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import CloseIcon from '@mui/icons-material/Close';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import LibraryBooksOutlinedIcon from '@mui/icons-material/LibraryBooksOutlined';
import MoveDownIcon from '@mui/icons-material/MoveDown';
import MoveUpIcon from '@mui/icons-material/MoveUp';
import SelectAllIcon from '@mui/icons-material/SelectAll';
import SendIcon from '@mui/icons-material/SendOutlined';
import { useUISetting } from '../../hooks/useUiSetting';
import GettingStartedCard from '../../components/extension/GettingStartedCard';
import { BOTTOM_NAV_HEIGHT } from '../../theme';

export default function Tracked() {
  const [compactCardsEnabled] = useUISetting('compactCardsEnabled', false);

  const { data: mangaInfo, isLoading, error } = useUserManga();

  const { data: catOptions, isLoading: isLoadingCats, isError } = useUserCategories();

  const containerRef = useRef<HTMLDivElement>(null);
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));

  const [currentMangaId, setCurrentMangaId] = useState<string | null>(null);
  const [filterOptions, setFilterOptions] = useState<dropdownOption[]>(() => {
    const stored = localStorage.getItem('filterOptions');
    return stored ? JSON.parse(stored) : [];
  });
  const [sortSelection, setSortSelection] = useState<dropdownOption>(() => {
    const stored = localStorage.getItem('sortSelection');
    return stored ? JSON.parse(stored) : sortOptions[0];
  });
  const [currentSearch, setSearch] = useState<string>('');
  const [siteFilter, setSiteFilter] = useState<string[]>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('siteFilter') ?? '[]');
      return Array.isArray(stored) ? stored : [];
    } catch {
      return [];
    }
  });
  const [unreadChecked, setUnreadChecked] = useState<boolean>(() => {
    const stored = localStorage.getItem('unreadChecked');
    return stored ? JSON.parse(stored) : false;
  });

  const [selectionMode, setSelectionMode] = useState(false);

  const [selectedMangaIds, setSelectedMangaIds] = useState<Set<string>>(() => new Set());

  // Save to localStorage on change
  React.useEffect(() => {
    localStorage.setItem('filterOptions', JSON.stringify(filterOptions));
  }, [filterOptions]);
  React.useEffect(() => {
    localStorage.setItem('sortSelection', JSON.stringify(sortSelection));
  }, [sortSelection]);
  React.useEffect(() => {
    localStorage.setItem('unreadChecked', JSON.stringify(unreadChecked));
  }, [unreadChecked]);
  React.useEffect(() => {
    localStorage.setItem('siteFilter', JSON.stringify(siteFilter));
  }, [siteFilter]);

  // Sites present in the library, with how many manga come from each
  const siteOptions = useMemo(() => {
    const counts = new Map<string, number>();
    mangaInfo?.forEach((m) => {
      const name = siteNameForUrl(m.urlBase);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    });
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [mangaInfo]);

  // Ignore saved site filters for sites no longer in the library, so nothing is hidden by a
  // filter the user can't see or clear
  const activeSiteFilter = useMemo(
    () => siteFilter.filter((name) => siteOptions.some((o) => o.name === name)),
    [siteFilter, siteOptions]
  );

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [catOpen, setCatOpen] = useState(false);
  const [titleOpen, setTitleOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [chapterOpen, setChapterOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [recommendOpen, setRecommendOpen] = useState(false);
  const [coverSelectionOpen, setCoverSelectionOpen] = useState(false);
  const [userRequestOpen, setUserRequestOpen] = useState(false);

  const [speedDialOpen, setSpeedDialOpen] = useState(false);

  // Context menu state
  const [anchorPosition, setAnchorPosition] = useState<{ top: number; left: number } | null>(null);

  // Filter and sort manga list
  const mangaList = useMemo(() => {
    if (!mangaInfo) return [];

    let rawList = Array.from(mangaInfo.values()).filter(
      (manga) =>
        checkFilter(manga, filterOptions, unreadChecked) &&
        (activeSiteFilter.length === 0 || activeSiteFilter.includes(siteNameForUrl(manga.urlBase)))
    );

    // Filter by search using Fuse.js
    if (currentSearch.trim() !== '') {
      const fuse = new Fuse(rawList, {
        // Alternative titles count, but a match on the main/custom title ranks higher
        keys: [
          { name: 'userTitle', weight: 2 },
          { name: 'mangaName', weight: 2 },
          { name: 'altTitles', weight: 1 },
          { name: 'authors', weight: 0.5 },
        ],
        threshold: 0.4,
      });
      rawList = fuse.search(currentSearch).map((result) => result.item);
    }

    // If sorting by 'search', return rawList immediately
    if (sortSelection?.value === 'search' && currentSearch.trim() !== '') {
      return rawList;
    }

    // Sort the filtered list
    return [...rawList].sort((a, b) => {
      const [key, direction] = (sortSelection?.value || '').split('_');
      if (!key || !direction) return 0;

      const orderVal = direction === 'desc' ? -1 : 1;

      if (key === 'chapsUnread') {
        const unreadA = a.chapterTextList.length - a.currentIndex - 1;
        const unreadB = b.chapterTextList.length - b.currentIndex - 1;
        return (unreadA - unreadB) * orderVal;
      }

      const valA = a[key as keyof mangaDetails];
      const valB = b[key as keyof mangaDetails];

      if (typeof valA === 'number' && typeof valB === 'number') {
        return (valA - valB) * orderVal;
      }
      if (typeof valA === 'string' && typeof valB === 'string') {
        return valA.localeCompare(valB) * orderVal;
      }

      return 0;
    });
  }, [mangaInfo, sortSelection, currentSearch, filterOptions, unreadChecked, activeSiteFilter]);

  const { showScrollButton, atBottom } = useScrollHandler(containerRef, [mangaList]);

  // Scroll handler for context menu
  function handleContextMenu(event: React.MouseEvent, mangaId: string) {
    event.preventDefault();
    setCurrentMangaId(mangaId);
    setAnchorPosition({ top: event.clientY, left: event.clientX });
  }

  function toggleSelect(mangaId: string) {
    setSelectedMangaIds((prev) => {
      const next = new Set(prev);

      if (next.has(mangaId)) {
        next.delete(mangaId);
      } else {
        next.add(mangaId);
      }

      return next;
    });
  }

  function clearSelection() {
    setSelectedMangaIds(new Set());
    setSelectionMode(false);
  }

  useEffect(() => {
    if (selectedMangaIds.size === 0) {
      setSelectionMode(false);
    }
  }, [selectedMangaIds]);

  React.useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;

      if (selectionMode) {
        clearSelection();
      }
    }

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectionMode]);

  const controls = (
    <MangaControls
      currentSearch={currentSearch}
      setSearch={setSearch}
      filterOptions={filterOptions}
      setFilterOptions={setFilterOptions}
      sortSelection={sortSelection}
      setSortSelection={setSortSelection}
      unreadChecked={unreadChecked}
      setUnreadChecked={setUnreadChecked}
      catOptions={catOptions}
      siteOptions={siteOptions}
      siteFilter={activeSiteFilter}
      setSiteFilter={setSiteFilter}
      resultCount={mangaInfo ? mangaList.length : undefined}
      selectionMode={selectionMode}
      onToggleSelectionMode={() => (selectionMode ? clearSelection() : setSelectionMode(true))}
    />
  );

  if (isLoading || error || !mangaInfo) {
    return (
      <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        {controls}
        <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <Box sx={gridSx}>
            {Array.from({ length: 24 }).map((_, i) => (
              <SkeletonCard key={`skeleton-${i}`} />
            ))}
          </Box>
        </Box>
      </Box>
    );
  }

  const hasFilters =
    filterOptions.length > 0 ||
    activeSiteFilter.length > 0 ||
    unreadChecked ||
    currentSearch.trim() !== '';
  const libraryEmpty = mangaInfo.size === 0;
  const selectionBarOpen = selectionMode && selectedMangaIds.size > 0;
  const fabBottom = isMobile ? BOTTOM_NAV_HEIGHT + 16 : 24;

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <ModalManager
        modalOpen={modalOpen}
        setModalOpen={setModalOpen}
        catOpen={catOpen}
        setCatOpen={setCatOpen}
        titleOpen={titleOpen}
        setTitleOpen={setTitleOpen}
        addOpen={addOpen}
        setAddOpen={setAddOpen}
        chapterOpen={chapterOpen}
        setChapterOpen={setChapterOpen}
        removeOpen={removeOpen}
        setRemoveOpen={setRemoveOpen}
        recommendOpen={recommendOpen}
        setRecommendOpen={setRecommendOpen}
        coverSelectionOpen={coverSelectionOpen}
        setCoverSelectionOpen={setCoverSelectionOpen}
        userRequestOpen={userRequestOpen}
        setUserRequestOpen={setUserRequestOpen}
        currentMangaId={currentMangaId}
        mangaInfo={mangaInfo}
        handleRemoveOpen={() => setRemoveOpen(true)}
        handleCatOpen={() => setCatOpen(true)}
        handleChapterOpen={() => setChapterOpen(true)}
        handleModalClose={async () => {
          setModalOpen(false);
          if (!currentMangaId) return;
          setCurrentMangaId(null);

          await fetch(`${fetchPath}/api/data/update/updateInteractTime`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mangaId: currentMangaId,
              newTime: Date.now(),
            }),
          });
        }}
        clearSelection={clearSelection}
        selectedMangaIds={Array.from(selectedMangaIds)}
      />

      {controls}

      <Box ref={containerRef} sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {!selectionMode && (
          <Box sx={{ px: gridSx.p, pt: gridSx.p, '&:empty': { display: 'none' } }}>
            <GettingStartedCard mangaCount={mangaInfo.size} />
          </Box>
        )}
        {!selectionMode && !libraryEmpty && (
          <Box sx={{ px: gridSx.p, pt: 1, mb: -1, display: 'flex', justifyContent: 'flex-end' }}>
            <NextRefresh />
          </Box>
        )}
        {libraryEmpty ? (
          <EmptyState
            title="Your library is empty"
            body="Add a manga by pasting a chapter link, or import your bookmarks."
            action={
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAddOpen(true)}>
                Add manga
              </Button>
            }
          />
        ) : mangaList.length === 0 && hasFilters ? (
          <EmptyState
            title="Nothing matches"
            body="No manga in your library match the current search and filters."
            action={
              <Button
                variant="outlined"
                onClick={() => {
                  setSearch('');
                  setFilterOptions([]);
                  setSiteFilter([]);
                  setUnreadChecked(false);
                }}
              >
                Clear search and filters
              </Button>
            }
          />
        ) : (
          <Box sx={{ ...gridSx, pb: selectionBarOpen ? 12 : gridSx.p }}>
            {mangaList.map((data) => (
              <SeriesCard
                key={data.mangaId}
                data={data}
                handleContextMenu={handleContextMenu}
                openMangaOverview={() => {
                  setCurrentMangaId(data.mangaId);
                  setModalOpen(true);
                }}
                catOptions={catOptions}
                selected={selectedMangaIds.has(data.mangaId)}
                selectionMode={selectionMode}
                onToggleSelect={() => toggleSelect(data.mangaId)}
                enableSelectionMode={() => setSelectionMode(true)}
              />
            ))}
            {!selectionMode && (
              <Card
                sx={(t) => ({
                  borderStyle: 'dashed',
                  borderWidth: 2,
                  borderRadius: 1,
                  bgcolor: 'transparent',
                  color: 'text.secondary',
                  transition: t.transitions.create(['border-color', 'color']),
                  '&:hover': { borderColor: 'primary.main', color: 'primary.main' },
                })}
              >
                <CardActionArea
                  onClick={() => setAddOpen(true)}
                  sx={{
                    height: '100%',
                    minHeight: 180,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    alignItems: 'center',
                    gap: 1,
                  }}
                >
                  <AddCircleOutlinedIcon sx={{ fontSize: compactCardsEnabled ? 40 : 56 }} />
                  <Typography variant="subtitle2">Add manga</Typography>
                </CardActionArea>
              </Card>
            )}
          </Box>
        )}
      </Box>

      <SpeedDial
        ariaLabel="Library actions"
        sx={{ position: 'fixed', bottom: fabBottom, right: { xs: 16, sm: 24 } }}
        open={speedDialOpen}
        onOpen={() => setSpeedDialOpen(true)}
        onClose={() => setSpeedDialOpen(false)}
        icon={<SpeedDialIcon />}
        hidden={selectionMode}
      >
        <SpeedDialAction
          icon={<AddIcon />}
          slotProps={{ tooltip: { title: 'Add manga' } }}
          onClick={() => {
            setSpeedDialOpen(false);
            setAddOpen(true);
          }}
        />
        <SpeedDialAction
          icon={<DoneAllIcon />}
          slotProps={{ tooltip: { title: 'Select multiple' } }}
          onClick={() => {
            setSpeedDialOpen(false);
            setSelectionMode(true);
          }}
        />
        {showScrollButton && (
          <SpeedDialAction
            icon={atBottom ? <MoveUpIcon /> : <MoveDownIcon />}
            slotProps={{ tooltip: { title: atBottom ? 'Scroll to top' : 'Scroll to bottom' } }}
            onClick={() => {
              const el = containerRef.current;
              if (!el) return;
              el.scrollTo({ top: atBottom ? 0 : el.scrollHeight, behavior: 'smooth' });
            }}
          />
        )}
      </SpeedDial>

      <MangaContextMenu
        anchorPosition={anchorPosition}
        onClose={() => setAnchorPosition(null)}
        onOpen={() => {
          if (!mangaInfo || !currentMangaId) return;
          const manga = mangaInfo.get(currentMangaId);
          if (!manga) return;

          const nextSlug = manga.slugList[manga.currentIndex + 1] ?? manga.slugList.at(-1);
          const currentUrl = `${manga.urlBase}${nextSlug}`;
          window.open(currentUrl);
          setAnchorPosition(null);
        }}
        onChangeCategory={() => {
          setCatOpen(true);
          setAnchorPosition(null);
        }}
        onChangeTitle={() => {
          setTitleOpen(true);
          setAnchorPosition(null);
        }}
        onMarkRead={() => {
          setChapterOpen(true);
          setAnchorPosition(null);
        }}
        onRemove={() => {
          setRemoveOpen(true);
          setAnchorPosition(null);
        }}
        onRecommend={() => {
          setRecommendOpen(true);
          setAnchorPosition(null);
        }}
        onChangeCover={() => {
          setCoverSelectionOpen(true);
          setAnchorPosition(null);
        }}
        onUserRequest={() => {
          setUserRequestOpen(true);
          setAnchorPosition(null);
        }}
      />

      {/* Selection action bar */}
      <Slide direction="up" in={selectionMode} mountOnEnter unmountOnExit>
        <Box
          sx={{
            position: 'fixed',
            left: 0,
            right: 0,
            bottom: fabBottom - 8,
            zIndex: (t) => t.zIndex.speedDial,
            display: 'flex',
            justifyContent: 'center',
            px: 2,
            pointerEvents: 'none',
          }}
        >
          <Paper
            elevation={8}
            sx={{
              pointerEvents: 'auto',
              display: 'flex',
              alignItems: 'center',
              gap: { xs: 0.5, sm: 1 },
              pl: 2,
              pr: 1,
              py: 1,
              borderRadius: 1,
              border: 1,
              borderColor: 'divider',
              maxWidth: '100%',
            }}
          >
            <Typography variant="subtitle2" noWrap sx={{ mr: { xs: 0.5, sm: 1 } }}>
              {selectedMangaIds.size} selected
            </Typography>
            <SelectionAction
              label="Select all"
              icon={<SelectAllIcon />}
              compact={isMobile}
              onClick={() => setSelectedMangaIds(new Set(mangaList.map((m) => m.mangaId)))}
            />
            <SelectionAction
              label="Category"
              icon={<CategoryIcon />}
              compact={isMobile}
              disabled={!selectionBarOpen}
              onClick={() => setCatOpen(true)}
            />
            <SelectionAction
              label="Recommend"
              icon={<SendIcon />}
              compact={isMobile}
              disabled={!selectionBarOpen}
              onClick={() => setRecommendOpen(true)}
            />
            <SelectionAction
              label="Remove"
              icon={<DeleteOutlineIcon />}
              compact={isMobile}
              color="error"
              disabled={!selectionBarOpen}
              onClick={() => setRemoveOpen(true)}
            />
            <Tooltip title="Done (Esc)">
              <IconButton onClick={clearSelection} aria-label="Exit selection">
                <CloseIcon />
              </IconButton>
            </Tooltip>
          </Paper>
        </Box>
      </Slide>
    </Box>
  );
}

const gridSx = {
  display: 'grid',
  gridTemplateColumns: {
    xs: 'repeat(auto-fill, minmax(140px, 1fr))',
    sm: 'repeat(auto-fill, minmax(170px, 1fr))',
    lg: 'repeat(auto-fill, minmax(190px, 1fr))',
  },
  gap: { xs: 1.5, sm: 2 },
  p: { xs: 2, sm: 3 },
  alignContent: 'start',
} as const;

function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
        gap: 1.5,
        px: 3,
        py: 10,
        maxWidth: 420,
        mx: 'auto',
      }}
    >
      <LibraryBooksOutlinedIcon sx={{ fontSize: 56, color: 'text.secondary', opacity: 0.6 }} />
      <Typography variant="h6">{title}</Typography>
      <Typography variant="body2" color="text.secondary">
        {body}
      </Typography>
      {action && <Box sx={{ mt: 1 }}>{action}</Box>}
    </Box>
  );
}

function SelectionAction({
  label,
  icon,
  onClick,
  compact,
  disabled,
  color = 'inherit',
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  compact: boolean;
  disabled?: boolean;
  color?: 'inherit' | 'error';
}) {
  if (compact) {
    return (
      <Tooltip title={label}>
        <span>
          <IconButton onClick={onClick} disabled={disabled} color={color} aria-label={label}>
            {icon}
          </IconButton>
        </span>
      </Tooltip>
    );
  }
  return (
    <Button onClick={onClick} disabled={disabled} color={color} startIcon={icon}>
      {label}
    </Button>
  );
}
