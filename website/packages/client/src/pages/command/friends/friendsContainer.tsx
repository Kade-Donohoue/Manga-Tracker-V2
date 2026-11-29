import React from 'react';

import FriendsPanel from './FriendsPanel';

import IncommingFriendsPanel from './IncommingFriendsPanel';
import OutgoingFriendsPanel from './OutgoingFriendsPanel';
import { useQuery } from '@tanstack/react-query';
import { fetchPath } from '../../../vars';

import Chip from '@mui/material/Chip';
import ArchiveIcon from '@mui/icons-material/Archive';
import UnarchiveIcon from '@mui/icons-material/Unarchive';
import GroupIcon from '@mui/icons-material/Group';
import Tabs from '@mui/material/Tabs';
import Tab from '@mui/material/Tab';
import Box from '@mui/material/Box';

function TabPanel({
  value,
  index,
  children,
}: {
  value: number;
  index: number;
  children: React.ReactNode;
}) {
  return (
    <div hidden={value !== index}>
      {value === index && <Box sx={{ p: { xs: 2, sm: 3 } }}>{children}</Box>}
    </div>
  );
}

async function fetchCount(): Promise<{
  message: string;
  data: { friendCount: number; incomingCount: number; outgoingCount: number };
}> {
  const resp = await fetch(`${fetchPath}/api/friends/getCount`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
  });
  if (!resp.ok) {
    // toast.error('Unable To fetch friends!');
    throw new Error('Unable to fetch friend Counts!');
  }
  return resp.json();
}

export default function friends() {
  const [value, setValue] = React.useState(0);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['friends', 'count'],
    queryFn: fetchCount,
    meta: {
      errorMessage: 'Failed to get Friend Counts!',
      disableToast: true,
    },
    staleTime: 10 * 1000,
  });

  const handleChange = (_event: React.SyntheticEvent, newValue: number) => {
    setValue(newValue);
  };

  // if (isLoading || isError) return (<div/>)
  const tabs = [
    { label: 'Friends', icon: <GroupIcon fontSize="small" />, count: 0 },
    {
      label: 'Incoming',
      icon: <ArchiveIcon fontSize="small" />,
      count: data?.data.incomingCount ?? 0,
    },
    {
      label: 'Outgoing',
      icon: <UnarchiveIcon fontSize="small" />,
      count: data?.data.outgoingCount ?? 0,
    },
  ];

  return (
    <Box>
      <Tabs
        value={value}
        onChange={handleChange}
        variant="fullWidth"
        sx={{ borderBottom: 1, borderColor: 'divider', px: { sm: 3 }, maxWidth: { sm: 560 } }}
      >
        {tabs.map((t) => (
          <Tab
            key={t.label}
            iconPosition="start"
            icon={t.icon}
            sx={{ minHeight: 52 }}
            label={
              <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
                {t.label}
                {t.count > 0 && (
                  <Chip
                    label={t.count}
                    size="small"
                    color="primary"
                    sx={{ height: 20, fontSize: '0.7rem' }}
                  />
                )}
              </Box>
            }
          />
        ))}
      </Tabs>

      <TabPanel value={value} index={0}>
        <FriendsPanel />
      </TabPanel>
      <TabPanel value={value} index={1}>
        <IncommingFriendsPanel />
      </TabPanel>
      <TabPanel value={value} index={2}>
        <OutgoingFriendsPanel />
      </TabPanel>
    </Box>
  );
}
