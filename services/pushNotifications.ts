/**
 * pushNotifications.ts
 * Critical-patient alerts shown by the device itself, no server required.
 * They fire when the ward list loads or a patient on it changes, so only while
 * MediWard is open.
 *
 * Alerts are shown through the app's service worker
 * (`registration.showNotification()`). That is the only way phones can show
 * one: `new Notification()` throws "Illegal constructor" on Android Chrome and
 * does nothing on iPhone. iPhone allows it only in the app added to the Home
 * Screen (iOS 16.4+). A computer without a service worker falls back to
 * `new Notification()`.
 *
 * Tenant safety: every alert is tagged with its hospital. checkAndNotifyAlerts
 * skips any patient not in the hospital being viewed, and clearShownAlerts
 * removes alerts from the device on sign-out or a hospital switch.
 */

import { Capacitor } from '@capacitor/core';
import { Patient, PatientStatus } from '../types';
import { getSmartAlerts } from '../utils/smartAlerts';
import { todayYmd } from '../utils/dates';

const NOTIFIED_KEY = 'mediward_notified_alerts';
const ICON = '/icon-192.png';
/** How long to wait for a just-registered service worker to become active. */
const READY_TIMEOUT_MS = 5000;

/** Register the service worker (alerts on phones are shown through it). */
export async function registerServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('/sw.js');
  } catch (err) {
    console.warn('[Push] Service worker registration failed:', err);
  }
}

// ─── Device detection ────────────────────────────────────────────────────────

function isPhoneOrTablet(): boolean {
  const ua = navigator.userAgent;
  // iPads report a Mac user agent; they are told apart by their touch screen.
  const isIpad = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  return /Android|iPhone|iPad|iPod/i.test(ua) || isIpad;
}

function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function isHomeScreenApp(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches === true
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

const hasNotifications = () => typeof window !== 'undefined' && 'Notification' in window;
const hasServiceWorker = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

/**
 * Whether this device can show alerts. Phones need a service worker (they
 * cannot use `new Notification()`); a computer can use either. The Android
 * app from the store (Capacitor) is excluded: its web view has no
 * notifications and needs a native plugin instead.
 */
export function canShowAlerts(): boolean {
  if (!hasNotifications()) return false;
  if (Capacitor.isNativePlatform()) return false;
  return hasServiceWorker() || !isPhoneOrTablet();
}

/**
 * True on an iPhone or iPad in a Safari tab: alerts exist there only once
 * MediWard is added to the Home Screen and opened from there.
 */
export function needsHomeScreenForAlerts(): boolean {
  if (typeof window === 'undefined' || canShowAlerts()) return false;
  if (Capacitor.isNativePlatform()) return false;
  return isIos() && !isHomeScreenApp() && hasServiceWorker();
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

// ─── Showing and clearing ────────────────────────────────────────────────────

/** The active service worker registration, or null if there is none. */
async function activeRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!hasServiceWorker()) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return null;
    if (reg.active) return reg;
    // Just registered and still installing: wait for it, but not forever.
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>(resolve => setTimeout(() => resolve(null), READY_TIMEOUT_MS)),
    ]);
  } catch {
    return null;
  }
}

export interface AlertOptions {
  /** The hospital this alert belongs to; used to clear it on a switch or sign-out. */
  hospitalId: string;
  /** Same tag replaces the earlier alert instead of stacking a duplicate. */
  tag?: string;
}

/** Show one alert on this device, if alerts are allowed. Never throws. */
export async function showCriticalAlert(title: string, body: string, opts: AlertOptions): Promise<void> {
  if (alertPermission() !== 'granted') return;
  const options: NotificationOptions = {
    body,
    icon: ICON,
    badge: ICON,
    tag: opts.tag ?? `${opts.hospitalId}:${title}:${body}`,
    data: { hospitalId: opts.hospitalId },
  };
  try {
    const reg = await activeRegistration();
    if (reg) {
      await reg.showNotification(title, options);
    } else if (!isPhoneOrTablet()) {
      new Notification(title, options);
    }
  } catch (err) {
    console.warn('[Push] Notification failed:', err);
  }
}

/**
 * Close alerts already shown on this device: all of them (sign-out), or all
 * except the given hospital's (hospital switch). Alerts stay on a phone's lock
 * screen otherwise, where the next user of a shared ward phone would see them.
 */
export async function clearShownAlerts(keepHospitalId?: string): Promise<void> {
  try {
    const reg = await (hasServiceWorker() ? navigator.serviceWorker.getRegistration() : undefined);
    if (!reg || typeof reg.getNotifications !== 'function') return;
    const shown = await reg.getNotifications();
    for (const n of shown) {
      const hospitalId = (n.data as { hospitalId?: string } | null)?.hospitalId;
      if (keepHospitalId && hospitalId === keepHospitalId) continue;
      n.close();
    }
  } catch (err) {
    console.warn('[Push] Could not clear alerts:', err);
  }
}

/**
 * Alert for each critical smart alert in the given hospital not already shown
 * today. Patients from any other hospital (or with no hospital) are skipped:
 * an alert must never show another hospital's patient. So are discharged ones:
 * their old surgery date can still be today's.
 *
 * Lock-screen wording: ward, bed and the alert, never the patient's name
 * (agreed 11 Dec 2026).
 */
export async function checkAndNotifyAlerts(patients: Patient[], hospitalId: string): Promise<void> {
  if (alertPermission() !== 'granted') return;
  if (!hospitalId) return;

  const today = todayYmd();
  let alreadyNotified: string[] = [];
  try {
    const stored = JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? '[]');
    if (Array.isArray(stored)) alreadyNotified = stored.filter((k): k is string => typeof k === 'string');
  } catch { /* corrupt entry: start fresh */ }

  // Only keep keys from today so alerts can show again tomorrow.
  const todayKeys = alreadyNotified.filter(k => k.startsWith(`${today}:`));
  const newKeys: string[] = [...todayKeys];
  const shows: Promise<void>[] = [];

  for (const patient of patients) {
    if (patient.hospitalId !== hospitalId) continue;
    if (patient.patientStatus === PatientStatus.Discharged) continue;
    for (const alert of getSmartAlerts(patient)) {
      if (alert.type !== 'critical') continue;
      const key = `${today}:${hospitalId}:${patient.ipNo}:${alert.message}`;
      if (newKeys.includes(key)) continue;
      shows.push(showCriticalAlert(
        `⚠️ ${patient.ward} · Bed ${patient.bed}`,
        alert.message,
        { hospitalId, tag: `${hospitalId}:${patient.ipNo}:${alert.message}` },
      ));
      newKeys.push(key);
    }
  }

  localStorage.setItem(NOTIFIED_KEY, JSON.stringify(newKeys));
  await Promise.all(shows);
}
