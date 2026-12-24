/**
 * A refused patient save must say what really happened (11 Dec 2026: after
 * every patient was deleted, a phone with the old list said "modified by
 * another user" for each edit), and an open app must reload a list that has
 * gone stale.
 */
import { describe, it, expect } from 'vitest';
import {
  isPatientGoneError, patientGoneError,
  shouldRefreshOnResume, LIST_REFRESH_AFTER_MS, patientGoneMessage,
} from '../utils/saveConflict';

describe('patientGoneMessage', () => {
  it('never blames another user when the record is gone', () => {
    expect(patientGoneMessage('Ratheesh')).not.toMatch(/another user/i);
    expect(patientGoneMessage('Ratheesh')).toMatch(/no longer in MediWard/);
  });
});

describe('isPatientGoneError', () => {
  it('recognises our own error and a missing-patient refusal from the database', () => {
    expect(isPatientGoneError(patientGoneError('Fake Patient'))).toBe(true);
    expect(isPatientGoneError(new Error(
      'insert or update on table "rounds" violates foreign key constraint "rounds_patient_ip_no_fkey"',
    ))).toBe(true);
  });
  it('does not swallow other errors', () => {
    expect(isPatientGoneError(new Error('CONCURRENT_EDIT:TEST-1'))).toBe(false);
    expect(isPatientGoneError(new Error('violates foreign key constraint "ot_list_entries_ot_list_id_fkey"'))).toBe(false);
    expect(isPatientGoneError(new Error('Failed to fetch'))).toBe(false);
  });
});

describe('shouldRefreshOnResume', () => {
  const now = 1_800_000_000_000;
  it('reloads a list older than the limit', () => {
    expect(shouldRefreshOnResume(now - LIST_REFRESH_AFTER_MS, now, 0)).toBe(true);
  });
  it('leaves a fresh list alone', () => {
    expect(shouldRefreshOnResume(now - 30_000, now, 0)).toBe(false);
  });
  it('reloads a list that never came from the server (opened offline)', () => {
    expect(shouldRefreshOnResume(null, now, 0)).toBe(true);
  });
  it('waits while unsent changes are queued, so they are not hidden', () => {
    expect(shouldRefreshOnResume(now - 10 * LIST_REFRESH_AFTER_MS, now, 2)).toBe(false);
  });
});
