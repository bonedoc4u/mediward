/**
 * TurnOnAlerts — the one place MediWard asks to show alerts on this device.
 *
 * Shown in the notification panel while the browser can still ask (permission
 * not yet given or refused). Asking only after a tap, with the reason on
 * screen, replaces the unexplained prompt that used to appear right after
 * sign-in (iPhone check, 11 Dec 2026). Phones see it too now that alerts are
 * shown through the service worker. On an iPhone in a Safari tab, where alerts
 * cannot exist, it explains how to add MediWard to the Home Screen instead.
 * In the Android app from the store, the tap is the opt-in on every Android
 * version, including 12 and older, which never ask (15 Dec 2026).
 */
import React, { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import type { Patient } from '../../../types';
import {
  type AlertPermission, alertPermission, checkAndNotifyAlerts, needsHomeScreenForAlerts, requestNotificationPermission,
} from '../../../services/pushNotifications';

const ROW = 'px-4 py-3 border-b border-slate-100 flex items-center gap-3 bg-teal-50/50';

export const TurnOnAlerts: React.FC<{ patients: Patient[]; hospitalId: string }> = ({ patients, hospitalId }) => {
  // null until known: the Android app reads it from the native plugin.
  const [permission, setPermission] = useState<AlertPermission | null>(null);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    let live = true;
    void alertPermission().then(p => { if (live) setPermission(p); });
    return () => { live = false; };
  }, []);

  if (needsHomeScreenForAlerts()) {
    return (
      <div className={ROW}>
        <BellRing className="w-4 h-4 text-teal-600 shrink-0" aria-hidden="true" />
        <p className="flex-1 text-xs text-slate-600">
          To get an alert on this iPhone when a patient becomes critical, add MediWard to your Home Screen
          (Share, then <span className="font-bold">Add to Home Screen</span>) and open it from there.
        </p>
      </div>
    );
  }
  if (permission !== 'default') return null;

  const turnOn = async () => {
    setAsking(true);
    try {
      const granted = await requestNotificationPermission();
      setPermission(await alertPermission());
      if (granted) await checkAndNotifyAlerts(patients, hospitalId);
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className={ROW}>
      <BellRing className="w-4 h-4 text-teal-600 shrink-0" aria-hidden="true" />
      <p className="flex-1 text-xs text-slate-600">Get an alert on this device when a patient becomes critical.</p>
      <button
        type="button"
        disabled={asking}
        onClick={() => { void turnOn(); }}
        className="min-h-11 px-3 text-xs font-bold text-teal-700 hover:text-teal-800 rounded-lg hover:bg-teal-100 disabled:opacity-60"
      >
        Turn on
      </button>
    </div>
  );
};
