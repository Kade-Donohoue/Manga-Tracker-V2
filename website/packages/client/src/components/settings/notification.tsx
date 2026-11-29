import { SettingRow } from './SettingsSection';
import Switch from '@mui/material/Switch';
import { useState, useEffect } from 'react';

// Hook to store the user's push notification preference in localStorage
export function usePushNotificationsSetting() {
  const [enabled, setEnabled] = useState(() => {
    const stored = localStorage.getItem('pushNotificationsEnabled');
    return stored === 'true';
  });

  useEffect(() => {
    localStorage.setItem('pushNotificationsEnabled', enabled ? 'true' : 'false');
  }, [enabled]);

  return [enabled, setEnabled] as const;
}

export default function NotificationsSettingsAccordion() {
  const [enabled, setEnabled] = usePushNotificationsSetting();

  const handleToggle = async (checked: boolean) => {
    setEnabled(checked);

    if (checked) {
      // Only request permission if the user enabled it
      if (Notification.permission === 'default') {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          // User denied notifications, turn off the switch
          setEnabled(false);
        }
      }
    }
  };

  return (
    <SettingRow
      label="Push notifications"
      description="Enable or disable push notifications on this device."
      control={<Switch checked={enabled} onChange={(e) => handleToggle(e.target.checked)} />}
    />
  );
}
