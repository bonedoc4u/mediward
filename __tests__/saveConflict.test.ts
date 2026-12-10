/**
 * A refused patient save must say what really happened (11 Dec 2026: after
 * every patient was deleted, a phone with the old list said "modified by
 * another user" for each edit), and an open app must reload a list that has
 * gone stale.
 */
import { describe, it, expect } from 'vitest';
import type { Patient } from '../types';
import {
  resolveSaveConflict, isPatientGoneError, patientGoneError,
  shouldRefreshOnResume, LIST_REFRESH_AFTER_MS, patientGoneMessage,
} from '../utils/saveConflict';

const p = (extra: Partial<Patient> = {}): Patient =>
  ({ ipNo: 'TEST-1', name: 'Fake Patient', bed: '4', diagnosis: 'Fracture', version: 3, ...extra }) as unknown as Patient;

describe('resolveSaveConflict', () => {
  it('says the record is gone when it no longer exists (the 11 Dec bug)', async () => {
    expect(await resolveSaveConflict(p(), async () => null)).toEqual({ kind: 'gone' });
  });

  it('says the server was unreachable when the check itself fails', async () => {
    const out = await resolveSaveConflict(p(), async () => { throw new Error('Failed to fetch'); });
    expect(out).toEqual({ kind: 'unreachable' });
  });

  it('saves again when only the version moved', async () => {
    const remote = p({ version: 4 });
    expect(await resolveSaveConflict(p(), async () => remote)).toEqual({ kind: 'retry', remote });
  });

  it('reports a real clash when someone else changed a clinical field', async () => {
    const remote = p({ version: 4, bed: '9' });
    expect(await resolveSaveConflict(p(), async () => remote)).toEqual({ kind: 'conflict', remote });
  });

  it('does not count other columns as a clash for an orders-only save', async () => {
    const remote = p({ version: 4, bed: '9' });
    expect(await resolveSaveConflict(p(), async () => remote, ['management'])).toEqual({ kind: 'retry', remote });
  });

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
