/**
 * patientCache.ts
 * localStorage-based cache for patient data, scoped per hospital.
 *
 * Keys are prefixed with hospitalId so multiple hospitals on a shared
 * tablet can never read each other's cached patient data.
 *
 * Used for cache-first loading in PatientContext:
 *  1. On startup → serve cached patients instantly (no spinner)
 *  2. Background fetch from Supabase → overwrite cache on success
 *  3. On Supabase failure → keep serving cache with a staleness banner
 *
 * Storage estimate: ~60 patients × ~5 KB JSON ≈ 300 KB — well within
 * the 5–10 MB localStorage limit.
 */

import { LabResult, Patient } from '../types';
import { saveToStorage, loadFromStorage, removeFromStorage } from './persistence';

// v2: caches written before Nov 2026 hold patients that were loaded WITHOUT
// drug allergies, DAMA/death summaries and PAC steps (those columns were
// missing from the load). Editing such a patient offline would queue a save
// that erases those fields. The key name changed so an old cache is never
// read again; dropLegacyCache() deletes it so no patient data is left behind.
const activeKey = (hospitalId: string) => `patients_active_cache_v2_${hospitalId}`;
const allKey    = (hospitalId: string) => `patients_all_cache_v2_${hospitalId}`;
const legacyKeys = (hospitalId: string) => [
  `patients_active_cache_${hospitalId}`,
  `patients_all_cache_${hospitalId}`,
];

function dropLegacyCache(hospitalId: string): void {
  legacyKeys(hospitalId).forEach(removeFromStorage);
}

interface PatientCache {
  patients: Patient[];
  cachedAt: string; // ISO timestamp
}

// ─── Active patients cache (non-discharged, loaded at startup) ───

export function saveActiveCache(patients: Patient[], hospitalId: string): void {
  saveToStorage<PatientCache>(activeKey(hospitalId), {
    patients,
    cachedAt: new Date().toISOString(),
  });
}

/**
 * A cached list older than this is never shown and is deleted on sight.
 * A session lasts at most 8 hours, so a list older than 12 hours cannot
 * belong to a session that is still valid — it is only patient data left
 * behind on the phone.
 */
export const PATIENT_CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

function loadFresh<T extends { cachedAt: string }>(key: string): T | null {
  const cache = loadFromStorage<T>(key);
  if (!cache) return null;
  const age = Date.now() - new Date(cache.cachedAt).getTime();
  if (isNaN(age) || age > PATIENT_CACHE_MAX_AGE_MS) {
    removeFromStorage(key);
    return null;
  }
  return cache;
}

export function loadActiveCache(hospitalId: string): PatientCache | null {
  dropLegacyCache(hospitalId);
  return loadFresh(activeKey(hospitalId));
}

// ─── All patients cache (loaded on Master/Discharge views) ───

export function saveAllCache(patients: Patient[], hospitalId: string): void {
  saveToStorage<PatientCache>(allKey(hospitalId), {
    patients,
    cachedAt: new Date().toISOString(),
  });
}

export function loadAllCache(hospitalId: string): PatientCache | null {
  dropLegacyCache(hospitalId);
  return loadFresh(allKey(hospitalId));
}

// ─── Lab results, by IP number (kept apart from the list, see usePatientLabs) ───

const labsKey = (hospitalId: string) => `patients_labs_cache_${hospitalId}`;

export function saveLabsCache(labs: Record<string, LabResult[]>, hospitalId: string): void {
  saveToStorage(labsKey(hospitalId), { labs, cachedAt: new Date().toISOString() });
}

export function loadLabsCache(hospitalId: string): Record<string, LabResult[]> | null {
  return loadFresh<{ labs: Record<string, LabResult[]>; cachedAt: string }>(labsKey(hospitalId))?.labs ?? null;
}

/** Clear all patient caches for a specific hospital (call on logout). */
export function clearPatientCache(hospitalId: string): void {
  removeFromStorage(activeKey(hospitalId));
  removeFromStorage(allKey(hospitalId));
  removeFromStorage(labsKey(hospitalId));
  dropLegacyCache(hospitalId);
}

/**
 * Remove every cached patient list from this phone: every hospital, current
 * and old key formats. Called whenever a session really ends (sign-out,
 * 8-hour limit, token revoked, inactivity without fingerprint sign-in), so a
 * lost or shared phone does not keep the last ward list in readable storage.
 *
 * Deliberately not tied to one hospital id: a super-admin viewing another
 * hospital caches under THAT hospital's id, which the old per-hospital clear
 * on sign-out never touched.
 */
export function clearAllPatientCaches(): void {
  try {
    Object.keys(localStorage)
      .filter(k => /^mediward_patients_(active|all|labs)_cache_/.test(k))
      .forEach(k => localStorage.removeItem(k));
  } catch { /* storage unavailable — nothing cached either */ }
}

// ─── Helpers ───

/**
 * Returns a human-readable staleness string, e.g. "2 minutes ago".
 * Returns null if timestamp is invalid.
 */
export function formatCacheAge(cachedAt: string): string | null {
  const delta = Date.now() - new Date(cachedAt).getTime();
  if (isNaN(delta)) return null;
  // Tolerate up to 30 s of clock skew (device clock ahead of server)
  if (delta < 0 && delta > -30_000) return 'just now';
  if (delta < 0) return null;

  const seconds = Math.floor(delta / 1000);
  if (seconds < 60)  return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60)  return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24)    return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
