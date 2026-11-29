import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import ScheduleIcon from '@mui/icons-material/Schedule';
import SyncIcon from '@mui/icons-material/Sync';
import { clockTime, formatCountdown, useNextRefresh, useNow } from '../../hooks/useNextRefresh';

/** "Next refresh in 42 min" / "Refreshing now · 45%": when new chapters are next checked for. */
export default function NextRefresh() {
  const schedule = useNextRefresh();
  const now = useNow(30_000);
  if (!schedule?.available) return null;

  let icon = <ScheduleIcon sx={{ fontSize: 16 }} />;
  let text: string;
  let tooltip: string;

  if (schedule.running) {
    const { done, total } = schedule.running;
    icon = <SyncIcon sx={{ fontSize: 16 }} />;
    text = schedule.running.saving
      ? 'Refreshing now · saving'
      : `Refreshing now${total ? ` · ${Math.floor((100 * done) / total)}%` : ''}`;
    tooltip = schedule.running.saving
      ? 'All manga checked; new chapters are being saved'
      : `Checking every tracked manga for new chapters (${done} of ${total} done)`;
  } else if (schedule.starting || (schedule.next != null && schedule.next <= now)) {
    icon = <SyncIcon sx={{ fontSize: 16 }} />;
    text = 'Refresh starting…';
    tooltip = 'Checking every tracked manga for new chapters';
  } else if (schedule.repeat && schedule.next != null) {
    text = `Next refresh ${formatCountdown(schedule.next - now)}`;
    const every = schedule.intervalMs ? `; runs every ${Math.round(schedule.intervalMs / 360_000) / 10} h` : '';
    tooltip = `New chapters are checked for at ${clockTime(schedule.next)}${every}`;
  } else {
    return null;
  }

  return (
    <Tooltip title={tooltip}>
      <Box
        sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, color: 'text.secondary' }}
        aria-live="polite"
      >
        {icon}
        <Typography variant="caption">{text}</Typography>
      </Box>
    </Tooltip>
  );
}
