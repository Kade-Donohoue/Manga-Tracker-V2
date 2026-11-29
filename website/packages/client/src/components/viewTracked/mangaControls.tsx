import React, { useState } from 'react';
import { dropdownOption } from '../../types';
import { MultiOptionSelect } from '../inputs/OptionSelect';
import { useUISetting } from '../../hooks/useUiSetting';

import { alpha, useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Popover from '@mui/material/Popover';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';

import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';
import FilterListIcon from '@mui/icons-material/FilterList';
import SortIcon from '@mui/icons-material/Sort';
import CheckIcon from '@mui/icons-material/Check';
import DotIcon from '@mui/icons-material/FiberManualRecord';
import DoneAllIcon from '@mui/icons-material/DoneAll';

export const sortOptions: dropdownOption[] = [
  { value: 'mangaName_asc', label: 'Alphabetical (A → Z)' },
  { value: 'mangaName_desc', label: 'Alphabetical (Z → A)' },
  { value: 'interactTime_desc', label: 'Last Interacted (Newest)' },
  { value: 'interactTime_asc', label: 'Last Interacted (Oldest)' },
  { value: 'currentChap_desc', label: 'Chapters Read (Most)' },
  { value: 'currentChap_asc', label: 'Chapters Read (Least)' },
  { value: 'chapsUnread_desc', label: 'Chapters Remaining (Most)' },
  { value: 'chapsUnread_asc', label: 'Chapters Remaining (Least)' },
  { value: 'updateTime_desc', label: 'Last Updated (Recent)' },
  { value: 'updateTime_asc', label: 'Last Updated (Oldest)' },
  { value: 'search', label: 'Title Search' },
];

interface MangaControlsProps {
  currentSearch: string;
  setSearch: (val: string) => void;
  filterOptions: dropdownOption[];
  setFilterOptions: (opts: dropdownOption[]) => void;
  sortSelection: dropdownOption | null;
  setSortSelection: (opt: dropdownOption) => void;
  unreadChecked: boolean;
  setUnreadChecked: (val: boolean) => void;
  catOptions: dropdownOption[] | undefined;
  /** Sites present in the library, with manga counts */
  siteOptions?: { name: string; count: number }[];
  siteFilter?: string[];
  setSiteFilter?: (sites: string[]) => void;
  /** Number of manga shown after filtering; hidden while loading. */
  resultCount?: number;
  selectionMode?: boolean;
  onToggleSelectionMode?: () => void;
}

const MangaControls: React.FC<MangaControlsProps> = ({
  currentSearch,
  setSearch,
  filterOptions,
  setFilterOptions,
  sortSelection,
  setSortSelection,
  unreadChecked,
  setUnreadChecked,
  catOptions,
  siteOptions = [],
  siteFilter = [],
  setSiteFilter,
  resultCount,
  selectionMode,
  onToggleSelectionMode,
}) => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const [inlineFiltersEnabled] = useUISetting('inlineFiltersEnabled', false);

  const [filterAnchor, setFilterAnchor] = useState<HTMLElement | null>(null);
  const [sortAnchor, setSortAnchor] = useState<HTMLElement | null>(null);

  const isFiltered = (value: string) => filterOptions.some((f) => f.value === value);
  const toggleFilter = (cat: dropdownOption) =>
    setFilterOptions(
      isFiltered(cat.value)
        ? filterOptions.filter((f) => f.value !== cat.value)
        : [...filterOptions, cat]
    );

  const toggleSite = (name: string) =>
    setSiteFilter?.(
      siteFilter.includes(name) ? siteFilter.filter((n) => n !== name) : [...siteFilter, name]
    );
  // Categories count toward the badge only when they live in the popover
  const activeFilterCount = (inlineFiltersEnabled ? 0 : filterOptions.length) + siteFilter.length;

  const currentSort = sortOptions.find((o) => o.value === sortSelection?.value) ?? sortOptions[0];

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        flexWrap: 'wrap',
        px: { xs: 2, sm: 3 },
        py: 1.5,
        borderBottom: 1,
        borderColor: 'divider',
        bgcolor: 'background.default',
      }}
    >
      <TextField
        id="search"
        placeholder="Search your library"
        value={currentSearch}
        onChange={(e) => setSearch(e.target.value)}
        size="small"
        sx={{ flex: '1 1 240px', maxWidth: { sm: 420 } }}
        slotProps={{
          input: {
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} />
              </InputAdornment>
            ),
            endAdornment: currentSearch ? (
              <InputAdornment position="end">
                <IconButton size="small" aria-label="Clear search" onClick={() => setSearch('')}>
                  <ClearIcon fontSize="small" />
                </IconButton>
              </InputAdornment>
            ) : undefined,
          },
        }}
      />

      {inlineFiltersEnabled && (
        <Box sx={{ flex: '1 1 220px', maxWidth: { sm: 360 } }}>
          <MultiOptionSelect
            size="small"
            placeholder="Filter categories"
            value={filterOptions}
            onChange={setFilterOptions}
            options={catOptions}
          />
        </Box>
      )}

      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Chip
          icon={<DotIcon sx={{ fontSize: '0.7rem !important' }} />}
          label="Unread"
          color={unreadChecked ? 'primary' : 'default'}
          variant={unreadChecked ? 'filled' : 'outlined'}
          onClick={() => setUnreadChecked(!unreadChecked)}
          aria-pressed={unreadChecked}
        />

        <Button
          color={activeFilterCount ? 'primary' : 'inherit'}
          startIcon={<FilterListIcon />}
          onClick={(e) => setFilterAnchor(e.currentTarget)}
        >
          {activeFilterCount ? `Filter (${activeFilterCount})` : 'Filter'}
        </Button>

        {isMobile ? (
          <Tooltip title={`Sort: ${currentSort.label}`}>
            <IconButton onClick={(e) => setSortAnchor(e.currentTarget)} aria-label="Sort">
              <SortIcon />
            </IconButton>
          </Tooltip>
        ) : (
          <Button
            color="inherit"
            startIcon={<SortIcon />}
            onClick={(e) => setSortAnchor(e.currentTarget)}
          >
            {currentSort.label}
          </Button>
        )}

        {onToggleSelectionMode && (
          <Tooltip title={selectionMode ? 'Exit selection' : 'Select multiple'}>
            <IconButton
              onClick={onToggleSelectionMode}
              color={selectionMode ? 'primary' : 'default'}
              aria-pressed={selectionMode}
              aria-label="Select multiple"
            >
              <DoneAllIcon />
            </IconButton>
          </Tooltip>
        )}
      </Stack>

      {resultCount !== undefined && !isMobile && (
        <Typography variant="body2" color="text.secondary" sx={{ ml: 'auto' }}>
          {resultCount} manga
        </Typography>
      )}

      {/* Filter popover: categories (unless shown inline) and sites */}
      <Popover
        open={Boolean(filterAnchor)}
        anchorEl={filterAnchor}
        onClose={() => setFilterAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ paper: { sx: { p: 2, mt: 1, width: 360, maxWidth: '92vw' } } }}
      >
        {!inlineFiltersEnabled && (
          <Box sx={{ mb: 2.5 }}>
            <FilterSectionHeader
              title="Categories"
              onClear={filterOptions.length > 0 ? () => setFilterOptions([]) : undefined}
            />
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              {(catOptions ?? []).map((cat) => (
                <FilterChip
                  key={cat.value}
                  label={cat.label}
                  color={cat.color || theme.palette.primary.main}
                  on={isFiltered(cat.value)}
                  onClick={() => toggleFilter(cat)}
                />
              ))}
              {!catOptions?.length && (
                <Typography variant="body2" color="text.secondary">
                  No categories yet.
                </Typography>
              )}
            </Box>
          </Box>
        )}

        <FilterSectionHeader
          title="Sites"
          onClear={siteFilter.length > 0 ? () => setSiteFilter?.([]) : undefined}
        />
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {siteOptions.map((site) => (
            <FilterChip
              key={site.name}
              label={`${site.name} · ${site.count}`}
              color={theme.palette.primary.main}
              on={siteFilter.includes(site.name)}
              onClick={() => toggleSite(site.name)}
            />
          ))}
          {siteOptions.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              No manga yet.
            </Typography>
          )}
        </Box>
      </Popover>

      {/* Sort menu */}
      <Menu
        anchorEl={sortAnchor}
        open={Boolean(sortAnchor)}
        onClose={() => setSortAnchor(null)}
        slotProps={{ paper: { sx: { mt: 1 } } }}
      >
        {sortOptions.map((opt) => {
          const active = opt.value === currentSort.value;
          return (
            <MenuItem
              key={opt.value}
              selected={active}
              onClick={() => {
                setSortSelection(opt);
                setSortAnchor(null);
              }}
            >
              <ListItemIcon>{active && <CheckIcon fontSize="small" />}</ListItemIcon>
              <ListItemText>{opt.label}</ListItemText>
            </MenuItem>
          );
        })}
      </Menu>
    </Box>
  );
};

function FilterSectionHeader({ title, onClear }: { title: string; onClear?: () => void }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', mb: 1, minHeight: 30 }}>
      <Typography variant="subtitle2" sx={{ flex: 1 }}>
        {title}
      </Typography>
      {onClear && (
        <Button size="small" onClick={onClear}>
          Clear
        </Button>
      )}
    </Box>
  );
}

function FilterChip({
  label,
  color,
  on,
  onClick,
}: {
  label: string;
  color: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <Chip
      label={label}
      onClick={onClick}
      aria-pressed={on}
      icon={on ? <CheckIcon /> : undefined}
      variant="outlined"
      sx={{
        borderColor: on ? color : 'divider',
        bgcolor: on ? alpha(color, 0.18) : 'transparent',
        color: on ? 'text.primary' : 'text.secondary',
        '& .MuiChip-icon': { color },
        '&:hover': { bgcolor: alpha(color, on ? 0.26 : 0.1) },
      }}
    />
  );
}

export default MangaControls;
