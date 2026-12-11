/**
 * TurnOnAlerts — the one place MediWard asks to show alerts on this device.
 *
 * Shown in the notification panel only on a computer whose browser can still
 * ask (permission not yet given or refused). Asking only after a tap, with the
 * reason on screen, replaces the unexplained prompt that used to appear right
 * after sign-in (iPhone check, 11 Dec 2026). Phones never see it: these alerts
 * cannot show there (see canShowAlerts).
 */
import React, { useState } from 'react';
import { BellRing } from 'lucide-react';
import type { Patient } from '../../../types';
import { alertPermission, checkAndNotifyAlerts, requestNotificationPermission } from '../../../services/pushNotifications';

export const TurnOnAlerts: React.FC<{ patients: Patient[] }> = ({ patients }) => {
  const [permission, setPermission] = useState(alertPermission);
  if (permission !== 'default') return null;

  const turnOn = async () => {
    const granted = await requestNotificationPermission();
    setPermission(alertPermission());
    if (granted) checkAndNotifyAlerts(patients);
  };

  return (
    <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-3 bg-teal-50/50">
      <BellRing className="w-4 h-4 text-teal-600 shrink-0" aria-hidden="true" />
      <p className="flex-1 text-xs text-slate-600">Get an alert on this computer when a patient becomes critical.</p>
      <button
        type="button"
        onClick={() => { void turnOn(); }}
        className="min-h-11 px-3 text-xs font-bold text-teal-700 hover:text-teal-800 rounded-lg hover:bg-teal-100"
      >
        Turn on
      </button>
    </div>
  );
};
