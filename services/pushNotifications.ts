/**
 * pushNotifications.ts
 * Browser Notification API — no server required.
 * Shows OS-level desktop alerts for critical patient alerts on app load.
 */

import { Patient } from '../types';
import { getSmartAlerts } from '../utils/smartAlerts';

const NOTIFIED_KEY = 'mediward_notified_alerts';

/** Register the service worker (required for Notification API in modern browsers). */
export async function registerServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('/sw.js');
  } catch (err) {
    console.warn('[Push] Service worker registration failed:', err);
  }
}

/**
 * Whether this device can show these alerts. They are shown with
 * `new Notification()`, which phone browsers do not support (Android Chrome
 * throws; iPhone shows nothing), so a phone is never asked for permission it
 * cannot use (iPhone check, 11 Dec 2026). iPads report a Mac user agent; they
 * are told apart by their touch screen.
 */
export function canShowAlerts(): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  const ua = navigator.userAgent;
  const isIpad = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  return !/Android|iPhone|iPad|iPod/i.test(ua) && !isIpad;
}

/** Where alerts stand on this device: not possible, not asked yet, allowed, or refused. */
export function alertPermission(): NotificationPermission | 'unsupported' {
  return canShowAlerts() ? Notification.permission : 'unsupported';
}

/**
 * Ask for notification permission. Only ever call this from a tap on a
 * "Turn on alerts" control, never on load: an unexplained prompt gets a
 * reflex "Don't Allow", and the browser does not ask again. Returns true if granted.
 */
export async function requestNotificationPermission(): Promise<boolean> {
  if (!canShowAlerts()) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  const result = await Notification.requestPermission();
  return result === 'granted';
}

/** Show a single OS-level notification. De-duped by tag. */
export function showCriticalAlert(title: string, body: string): void {
  if (alertPermission() !== 'granted') return;
  try {
    new Notification(title, {
      body,
      icon: '/favicon.ico',
      badge: '/favicon.ico',
      tag: `${title}:${body}`, // prevents duplicate toasts for same alert
      requireInteraction: false,
    });
  } catch (err) {
    console.warn('[Push] Notification failed:', err);
  }
}

/**
 * Check all active patients for critical smart alerts and fire notifications
 * for any that haven't already been shown today.
 */
export function checkAndNotifyAlerts(patients: Patient[]): void {
  if (alertPermission() !== 'granted') return;

  const today = new Date().toISOString().split('T')[0];
  const stored = localStorage.getItem(NOTIFIED_KEY);
  const alreadyNotified: string[] = stored ? JSON.parse(stored) : [];

  // Only keep keys from today to reset daily
  const todayKeys = alreadyNotified.filter(k => k.startsWith(today));
  const newKeys: string[] = [...todayKeys];

  for (const patient of patients) {
    const alerts = getSmartAlerts(patient);
    for (const alert of alerts) {
      if (alert.type !== 'critical') continue;
      const key = `${today}:${patient.ipNo}:${alert.message}`;
      if (todayKeys.includes(key)) continue;

      showCriticalAlert(`\u26A0\uFE0F ${patient.name} \u2014 Bed ${patient.bed}`, alert.message);
      newKeys.push(key);
    }
  }

  localStorage.setItem(NOTIFIED_KEY, JSON.stringify(newKeys));
}
