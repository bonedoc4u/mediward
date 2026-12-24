import { describe, it, expect } from 'vitest';
import { describeHolder, isNumberTakenError, isSameAdmission, numberTakenMessage } from '../../../src/features/admission/admission';
import { Gender, PacStatus, PatientStatus, type Patient } from '../../../types';

const p = (over: Partial<Patient> = {}): Patient => ({
  ipNo: '10001', name: 'Fake One', mobile: '', age: 45, gender: Gender.Male, ward: 'Ortho A', bed: '3', unit: 'OR1',
  diagnosis: 'x', comorbidities: [], doa: '2026-12-23', pacStatus: PacStatus.Pending, patientStatus: PatientStatus.Review,
  dailyRounds: [], investigations: [], labResults: [], todos: [], consentGivenAt: '2026-12-23T08:00:00.123Z', ...over,
});

describe('isSameAdmission', () => {
  it('knows its own admission in the form the database returns it', () => {
    expect(isSameAdmission(p(), p({ consentGivenAt: '2026-12-23T08:00:00.123+00:00', name: 'fake  one ' }))).toBe(true);
  });
  it('is not fooled by the same name, another moment, or missing consent times', () => {
    expect(isSameAdmission(p(), p({ consentGivenAt: '2026-12-23T08:00:00.124Z' }))).toBe(false);
    expect(isSameAdmission(p(), p({ name: 'Other Person' }))).toBe(false);
    expect(isSameAdmission(p({ consentGivenAt: undefined }), p({ consentGivenAt: undefined }))).toBe(false);
  });
});

describe('what the user is told', () => {
  it('names a patient the user may see', () => {
    const holder = describeHolder(p(), 'OR1');
    expect(numberTakenMessage('10001', holder)).toContain('already used by Fake One, 45 M, Ortho A bed 3');
    expect(describeHolder(p({ patientStatus: PatientStatus.Discharged })).label).toContain('discharged');
  });
  it('gives no name for another unit, and nothing at all for a record it cannot see', () => {
    expect(numberTakenMessage('10001', describeHolder(p(), 'OR2'))).not.toContain('Fake One');
    const hidden = numberTakenMessage('10001');
    expect(hidden).toContain('already used in MediWard');
    expect(hidden).toContain('full IPD number');
  });
  it('recognises the database message', () => {
    expect(isNumberTakenError(new Error('upsertPatient (1): duplicate key value violates unique constraint "patients_pkey"'))).toBe(true);
    expect(isNumberTakenError(new Error('TypeError: Failed to fetch'))).toBe(false);
  });
});
