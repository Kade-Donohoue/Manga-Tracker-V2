import React from 'react';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import { alpha } from '@mui/material/styles';

/** Anything shaped like `dropdownOption`; `color` adds a dot (categories). */
export interface SelectOption<V = unknown> {
  value: V;
  label: string;
  color?: string;
}

const ColorDot = ({ color }: { color?: string }) =>
  color ? (
    <Box
      component="span"
      sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: color, flexShrink: 0 }}
    />
  ) : null;

const OptionLabel = ({ option }: { option: SelectOption }) => (
  <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
    <ColorDot color={option.color} />
    <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
      {option.label}
    </Box>
  </Box>
);

interface BaseProps {
  label?: string;
  placeholder?: string;
  helperText?: React.ReactNode;
  disabled?: boolean;
  loading?: boolean;
  size?: 'small' | 'medium';
  id?: string;
}

/** Plain dropdown for short lists (categories, request types). */
export function OptionSelect<O extends SelectOption>({
  options,
  value,
  onChange,
  label,
  placeholder,
  helperText,
  disabled,
  loading,
  size,
  id,
}: BaseProps & {
  options: O[] | undefined;
  value: O | null;
  onChange: (value: O | null) => void;
}) {
  const list = options ?? [];
  const index = value ? list.findIndex((o) => o.value === value.value) : -1;

  return (
    <TextField
      select
      fullWidth
      id={id}
      size={size}
      label={label}
      helperText={helperText}
      disabled={disabled || (loading && list.length === 0)}
      value={index >= 0 ? String(index) : ''}
      onChange={(e) => onChange(list[Number(e.target.value)] ?? null)}
      slotProps={{
        select: {
          displayEmpty: Boolean(placeholder),
          renderValue: (v) => {
            const opt = list[Number(v)];
            if (!opt)
              return (
                <Box component="span" sx={{ color: 'text.secondary' }}>
                  {loading ? 'Loading…' : (placeholder ?? '')}
                </Box>
              );
            return <OptionLabel option={opt} />;
          },
          MenuProps: { slotProps: { paper: { sx: { maxHeight: 360 } } } },
        },
        inputLabel: placeholder ? { shrink: true } : undefined,
      }}
    >
      {list.map((opt, i) => (
        <MenuItem key={i} value={String(i)}>
          <ListItemText primary={<OptionLabel option={opt} />} />
        </MenuItem>
      ))}
    </TextField>
  );
}

/** Type-to-filter dropdown for long lists (chapters, friends). */
export function SearchSelect<O extends SelectOption>({
  options,
  value,
  onChange,
  label,
  placeholder,
  helperText,
  disabled,
  loading,
  size,
  id,
}: BaseProps & {
  options: O[] | undefined;
  value: O | null;
  onChange: (value: O | null) => void;
}) {
  return (
    <Autocomplete<O, false, false, false>
      id={id}
      options={options ?? []}
      value={value}
      onChange={(_, v) => onChange(v)}
      getOptionLabel={(o) => o.label}
      isOptionEqualToValue={(a, b) => a.value === b.value}
      loading={loading}
      disabled={disabled}
      size={size}
      fullWidth
      autoHighlight
      renderOption={(props, option) => {
        const { key, ...rest } = props as typeof props & { key: React.Key };
        return (
          <li key={key} {...rest}>
            <OptionLabel option={option} />
          </li>
        );
      }}
      renderInput={(params) => (
        <TextField {...params} label={label} placeholder={placeholder} helperText={helperText} />
      )}
    />
  );
}

/** Multi-select with colored chips (category filters). */
export function MultiOptionSelect<O extends SelectOption>({
  options,
  value,
  onChange,
  label,
  placeholder,
  disabled,
  loading,
  size,
  id,
}: BaseProps & {
  options: O[] | undefined;
  value: O[];
  onChange: (value: O[]) => void;
}) {
  return (
    <Autocomplete<O, true, false, false>
      id={id}
      multiple
      disableCloseOnSelect
      options={options ?? []}
      value={value}
      onChange={(_, v) => onChange(v)}
      getOptionLabel={(o) => o.label}
      isOptionEqualToValue={(a, b) => a.value === b.value}
      loading={loading}
      disabled={disabled}
      size={size}
      fullWidth
      limitTags={2}
      renderOption={(props, option) => {
        const { key, ...rest } = props as typeof props & { key: React.Key };
        return (
          <li key={key} {...rest}>
            <OptionLabel option={option} />
          </li>
        );
      }}
      renderValue={(selected, getItemProps) =>
        selected.map((option, index) => {
          const { key, ...itemProps } = getItemProps({ index });
          return (
            <Chip
              key={key}
              {...itemProps}
              size="small"
              label={option.label}
              icon={<ColorDot color={option.color} />}
              sx={{
                pl: option.color ? 0.75 : 0,
                bgcolor: option.color ? alpha(option.color, 0.18) : undefined,
              }}
            />
          );
        })
      }
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          placeholder={value.length === 0 ? placeholder : undefined}
        />
      )}
    />
  );
}
