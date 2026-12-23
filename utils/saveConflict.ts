/**
 * saveConflict.ts — what a refused patient save means, and what to say.
 *
 * A patient save is a conditional update: "change this record if it is
 * still at version N". When no record matches, upsertPatient throws
 * CONCURRENT_EDIT. That has four very different causes, and the app used to
 * call every one of them "modified by another user":
 *
 *  - gone        the record no longer exists (removed, erased, or deleted by
 *                an administrator). Seen 11 Dec 2026: a phone kept its old
 *                list after every patient was deleted, and each edit said
 *                "modified by another user".
 *  - unreachable the server could not be asked (offline, timeout).
 *  - retry       only the version moved (our own earlier save); nothing a
 *                person typed differs, so save again on the new version.
 *  - conflict    someone else really changed the record: let the user choose.
 */
import type { Patient } from '../types';
import { wouldLoseAllergy } from '../src/features/patient/allergyAnswer';

/** Fields where a difference means a real clash between two people's edits. */
export const MEANINGFUL_PATIENT_KEYS = [
  'bed', 'ward', 'diagnosis', 'patientStatus', 'pacStatus',
  'procedure', 'dos', 'dod', 'pod', 'management', 'unit',
] as const;

export type SaveConflictOutcome =
  | { kind: 'gone' }
  | { kind: 'unreachable' }
  | { kind: 'retry'; remote: Patient }
  | { kind: 'conflict'; remote: Patient };

/**
 * Decide what a CONCURRENT_EDIT means by reading the record as it is now.
 * `onlyColumns` is set for an orders-only save: it sends no other column, so
 * a change to the other columns elsewhere is not a clash for it.
 */
export async function resolveSaveConflict(
  local: Patient,
  fetchRemote: () => Promise<Patient | null>,
  onlyColumns?: readonly string[],
): Promise<SaveConflictOutcome> {
  let remote: Patient | null;
  try {
    remote = await fetchRemote();
  } catch {
    return { kind: 'unreachable' };
  }
  if (!remote) return { kind: 'gone' };
  // An allergy added elsewhere must never be erased silently. The other way
  // round (this save adds one) is not a clash: holding it back would hide it.
  const realDiff = !onlyColumns && (wouldLoseAllergy(local, remote) || MEANINGFUL_PATIENT_KEYS.some(
    k => String((local as unknown as Record<string, unknown>)[k] ?? '') !==
         String((remote as unknown as Record<string, unknown>)[k] ?? ''),
  ));
  return realDiff ? { kind: 'conflict', remote } : { kind: 'retry', remote };
}

/** The error a queued save throws when its patient no longer exists. */
export const PATIENT_GONE_PREFIX = 'PATIENT_GONE:';

export function patientGoneError(nameOrIpNo: string): Error {
  return new Error(`${PATIENT_GONE_PREFIX} ${nameOrIpNo} is no longer in MediWard`);
}

/**
 * True when a write failed because its patient no longer exists: our own
 * PATIENT_GONE error, or the database refusing a linked record (round,
 * vitals, …) whose patient is missing. Sending it again cannot succeed.
 */
export function isPatientGoneError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String((err as { message?: unknown } | null)?.message ?? err);
  return msg.startsWith(PATIENT_GONE_PREFIX)
    || (/violates foreign key constraint/i.test(msg) && /patient_ip_no/i.test(msg));
}

export function patientGoneMessage(name: string): string {
  return `${name} is no longer in MediWard (removed). Your list was out of date and has been refreshed.`;
}

export function saveUnreachableMessage(name: string): string {
  return `Could not reach MediWard to save ${name}. Your change is kept on this phone and will be sent when the connection is back.`;
}

/** How old the patient list may get before returning to the app reloads it. */
export const LIST_REFRESH_AFTER_MS = 2 * 60 * 1000;

/**
 * Reload the list when the app comes back to the front? When it was never
 * loaded from the server (e.g. opened offline, showing the saved copy) or is
 * older than LIST_REFRESH_AFTER_MS — but not while unsent changes are
 * waiting: those reload the list themselves once sent, and a reload before
 * then would hide them.
 */
export function shouldRefreshOnResume(
  lastLoadedAt: number | null, now: number, pendingChanges: number,
): boolean {
  if (pendingChanges > 0) return false;
  if (lastLoadedAt == null) return true;
  return now - lastLoadedAt >= LIST_REFRESH_AFTER_MS;
}
