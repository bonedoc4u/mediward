/**
 * nativeAlerts.ts
 * Critical-patient alerts in the Android app from the store (Capacitor).
 *
 * The app's web view has no Notification API and no service worker
 * notifications, so alerts there go through @capacitor/local-notifications.
 * services/pushNotifications.ts decides when to use this file; nothing else
 * should call it directly.
 *
 * Opt-in: Android 13+ asks for permission, but Android 12 and older never do
 * (the phone reports alerts as already allowed). So that no ward phone shows
 * alerts nobody turned on, alerts count as allowed only after the "Turn on"
 * tap has been made on this device, on every Android version (agreed 15 Dec 2026).
 *
 * Tenant safety: each alert is grouped by hospital, so a hospital switch can
 * remove the other hospitals' alerts; sign-out removes all of them.
 */

import { LocalNotifications } from '@capacitor/local-notifications';

/** Set by the "Turn on" tap; alerts never show on this device without it. */
const OPT_IN_KEY = 'mediward_native_alerts_on';
/** Android notification channel for critical alerts (high importance: heads-up). */
export const CHANNEL_ID = 'critical-alerts';
/** Status-bar icon: android/app/src/main/res/drawable/ic_stat_alert.xml */
export const SMALL_ICON = 'ic_stat_alert';
const GROUP_PREFIX = 'mediward:';
/** Android's NotificationManager.IMPORTANCE_HIGH and Notification.VISIBILITY_PRIVATE. */
const IMPORTANCE_HIGH = 4;
const VISIBILITY_PRIVATE = 0;

export type NativeAlertPermission = NotificationPermission | 'unsupported';

export const hospitalGroup = (hospitalId: string) => `${GROUP_PREFIX}${hospitalId}`;

/**
 * A stable Android notification id (a positive 32-bit int) for a tag, so the
 * same alert shown again replaces the earlier one instead of stacking.
 * FNV-1a; a clash would only make one alert replace another on screen.
 */
export function notificationId(tag: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < tag.length; i++) {
    h ^= tag.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h & 0x7fffffff) || 1;
}

const optedIn = () => {
  try { return localStorage.getItem(OPT_IN_KEY) === '1'; } catch { return false; }
};

/**
 * Allowed only when Android allows it AND the user tapped "Turn on" here.
 * Not yet turned on (or Android would still ask) is 'default'.
 */
export async function nativeAlertPermission(): Promise<NativeAlertPermission> {
  try {
    const { display } = await LocalNotifications.checkPermissions();
    if (display === 'denied') return 'denied';
    if (display === 'granted' && optedIn()) return 'granted';
    return 'default';
  } catch (err) {
    console.warn('[Alerts] Could not read notification permission:', err);
    return 'unsupported';
  }
}

let channelReady: Promise<void> | null = null;

/** Create the critical-alerts channel once per app run (Android 8+ needs one). */
function ensureChannel(): Promise<void> {
  channelReady ??= LocalNotifications.createChannel({
    id: CHANNEL_ID,
    name: 'Critical patient alerts',
    description: 'A patient in your hospital has become critical',
    importance: IMPORTANCE_HIGH,
    visibility: VISIBILITY_PRIVATE,
  }).catch(err => {
    channelReady = null;   // try again next time
    throw err;
  });
  return channelReady;
}

/** Only from the "Turn on" tap. Asks Android (13+) and records the opt-in. */
export async function requestNativeAlertPermission(): Promise<boolean> {
  try {
    const { display } = await LocalNotifications.requestPermissions();
    if (display !== 'granted') return false;
    localStorage.setItem(OPT_IN_KEY, '1');
    return true;
  } catch (err) {
    console.warn('[Alerts] Could not ask for notification permission:', err);
    return false;
  }
}

/** Show one alert now. The caller has checked the permission. Never throws. */
export async function showNativeAlert(title: string, body: string, hospitalId: string, tag: string): Promise<void> {
  try {
    await ensureChannel();
    await LocalNotifications.schedule({
      notifications: [{
        id: notificationId(tag),
        title,
        body,
        channelId: CHANNEL_ID,
        smallIcon: SMALL_ICON,
        group: hospitalGroup(hospitalId),
        extra: { hospitalId },
      }],
    });
  } catch (err) {
    console.warn('[Alerts] Notification failed:', err);
  }
}

/**
 * Remove alerts already shown: all of them (sign-out), or all but the given
 * hospital's (hospital switch). Never throws.
 */
export async function clearNativeAlerts(keepHospitalId?: string): Promise<void> {
  try {
    if (!keepHospitalId) {
      await LocalNotifications.removeAllDeliveredNotifications();
      return;
    }
    const { notifications } = await LocalNotifications.getDeliveredNotifications();
    const keep = hospitalGroup(keepHospitalId);
    const others = notifications.filter(n => n.group !== keep);
    if (others.length) await LocalNotifications.removeDeliveredNotifications({ notifications: others });
  } catch (err) {
    console.warn('[Alerts] Could not clear alerts:', err);
  }
}

/** For tests: forget the channel so each test starts fresh. */
export function _resetNativeAlertsForTests(): void {
  channelReady = null;
}
