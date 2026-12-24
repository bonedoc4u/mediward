/**
 * saveConflict.ts — words and checks for a patient save that did not go
 * through because the record is gone or the server could not be asked. How two
 * people's changes are kept apart is in src/features/patient/saving.
 *
 * Seen 11 Dec 2026: a phone kept its old list after every patient was deleted,
 * and each edit said "modified by another user".
 */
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
