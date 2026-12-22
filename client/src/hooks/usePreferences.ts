import { useCallback, useState } from 'react';

const VIBRATION_KEY = 'krikbuzz_vibrate';

export function usePreferences() {
  const [vibrateEnabled, setVibrateEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(VIBRATION_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const toggleVibration = useCallback(() => {
    setVibrateEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(VIBRATION_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const triggerVibration = useCallback(
    (moment: 'four' | 'six' | 'wicket') => {
      if (!vibrateEnabled) return;
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(moment === 'wicket' ? [60, 40, 60] : 40);
      }
    },
    [vibrateEnabled],
  );

  return { vibrateEnabled, toggleVibration, triggerVibration };
}
